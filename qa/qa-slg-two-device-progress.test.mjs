import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {Script} from "node:vm";
import {createHash} from "node:crypto";

const source=readFileSync("public/shared/slg-progress-sync.js","utf8");
const metaKey=app=>"slg-private-progress-sync-v1:"+app;
const copy=x=>JSON.parse(JSON.stringify(x));
const turn=()=>new Promise(resolve=>setImmediate(resolve));

function server(){
 const records=new Map(),calls=[];
 let beforeSave=null,holdRead=null;
 return {
  calls,records,
  interceptSave(fn){beforeSave=fn},
  interceptRead(fn){holdRead=fn},
  client(owner){return {async callWorker(path,payload,expectedOwner){
   assert.equal(path,"/apps/progress");assert.equal(expectedOwner,owner);
   const p=copy(payload),key=owner+":"+p.appId;
   calls.push({owner,...p});
   if(p.action==="read"){
    if(holdRead){const fn=holdRead;holdRead=null;await fn()}
    const row=records.get(key);
    return row?{revision:row.revision,snapshot:p.knownRevision===row.revision?null:copy(row.snapshot)}:{revision:0,snapshot:null};
   }
   assert.equal(p.action,"save");
   if(beforeSave){const fn=beforeSave;beforeSave=null;await fn(records,key)}
   const row=records.get(key),revision=row?.revision??0;
   if(p.expectedRevision!==revision)throw Object.assign(Error("Conflict"),{status:409});
   records.set(key,{revision:revision+1,snapshot:copy(p.snapshot)});
   return {revision:revision+1};
  }}}
 };
}
function device(server,app,initial,owner="owner-a"){
 const storage=new Map(),timers=new Map(),events={},docEvents={};
 let value=copy(initial),count=0,canApply=true,applied=0;
 class Element{
  constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.style={};this.listeners={};this.isConnected=true;this.hidden=false;this.disabled=false}
  append(...nodes){this.children.push(...nodes)}
  setAttribute(){}
  addEventListener(name,fn){this.listeners[name]=fn}
  querySelector(s){return s==="[data-sync-status]"?this.children.find(n=>"syncStatus" in n.dataset):null}
  querySelectorAll(s){return s==="button[data-sync-action]"?this.children.filter(n=>n.tag==="button"&&"syncAction" in n.dataset):[]}
 }
 const document={documentElement:{lang:"en"},hidden:false,createElement:t=>new Element(t),addEventListener:(k,v)=>{docEvents[k]=v}};
 const window={addEventListener:(k,v)=>{events[k]=v},SLGProgressAdapter:{appId:app,read:()=>copy(value),empty:x=>app==="better-eating"?Object.values(x.data).every(v=>Object.keys(v).length===0):!x.logs.length&&!x.favorites.length,canApply:()=>canApply,apply:x=>{value=copy(x);applied++}}};
 const localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v))};
 const crypto={subtle:{digest:async(_algorithm,bytes)=>Uint8Array.from(createHash("sha256").update(bytes).digest()).buffer}};
 new Script(source).runInNewContext({window,document,localStorage,crypto,TextEncoder,confirm:()=>true,setTimeout(fn){timers.set(++count,fn);return count},clearTimeout:id=>timers.delete(id)});
 const sync=window.SLGProgressSync;
 let panel;
 function mount(){panel=new Element("panel");sync.mount(panel)}
 sync.connect(app,owner,server.client(owner));mount();
 return {
  storage,sync,events,docEvents,
  value:()=>copy(value),applied:()=>applied,
  meta:()=>JSON.parse(storage.get(metaKey(app))),
  setValue(x){value=copy(x);sync.changed()},
  setCanApply(x){canApply=x},
  status:()=>panel.children[0].querySelector("[data-sync-status]").textContent,
  button(action){return panel.children[0].querySelectorAll("button[data-sync-action]").find(b=>b.dataset.syncAction===action)},
  async click(action){const b=this.button(action);assert.ok(b&&!b.hidden&&!b.disabled,"Available button "+action);b.listeners.click();await turn()},
  async flush(){const pending=[...timers.values()];timers.clear();for(const fn of pending)fn();await turn()},
  changeOwner(next){sync.disconnect();sync.connect(app,next,server.client(next));mount()}
 };
}
const workout=(...favorites)=>({format:"slg-progress-v1",logs:[],favorites});
const eating=notes=>({format:"slg-eating-backup-v1",data:{plans:{},portions:{},fridge:[],favorites:[],checked:{},custom:{},reset:{},notes}});
test("two devices: opt-in, first pull, local edits, conflicts and private rollback",async()=>{
 const app="self-love-gym-free",s=server(),a=device(s,app,workout("foundation")),b=device(s,app,workout());
 assert.equal(s.calls.length,0);
 await a.click("on");assert.equal(a.meta().revision,1);assert.equal(a.status(),"Progress synchronized.");
 await b.click("on");assert.deepEqual(b.value(),a.value());assert.equal(b.meta().revision,1);
 const before=s.calls.length;b.sync.changed();await b.flush();assert.equal(s.calls.length,before,"unchanged local progress must not generate requests");
 a.setValue(workout("foundation","mobility"));await a.flush();assert.equal(a.meta().revision,2);
 await b.click("now");assert.deepEqual(b.value(),a.value());assert.equal(b.meta().revision,2);
 a.setValue(workout("foundation","mobility","energy"));b.setValue(workout("foundation","strength"));
 await a.flush();await b.flush();
 assert.match(b.status(),/Both copies differ/);assert.equal(b.meta().revision,2);assert.deepEqual(b.value(),workout("foundation","strength"));
 assert.equal(s.records.get("owner-a:"+app).revision,3);
 await b.click("cloud");assert.deepEqual(b.value(),a.value());assert.equal(b.meta().revision,3);
 assert.deepEqual(JSON.parse(b.storage.get(metaKey(app)+":rollback")),workout("foundation","strength"));
 await b.click("off");const stopped=s.calls.length;b.setValue(workout("energy"));await b.flush();assert.equal(s.calls.length,stopped);
 b.changeOwner("owner-b");assert.match(b.status(),/another account/);assert.equal(b.button("on").hidden,true);await b.flush();assert.equal(s.calls.length,stopped);
});
test("meal planner: active editing defers remote apply; no silent overwrite after concurrent save",async()=>{
 const app="better-eating",s=server(),a=device(s,app,eating({"2026-12-18":"initial"})),b=device(s,app,eating({}));
 await a.click("on");b.setCanApply(false);await b.click("on");assert.match(b.status(),/Finish the current activity/);assert.equal(b.applied(),0);
 b.setCanApply(true);await b.click("now");assert.deepEqual(b.value(),a.value());
 b.setValue(eating({"2026-12-18":"device edit"}));
 s.interceptSave((rows,key)=>{rows.set(key,{revision:2,snapshot:eating({"2026-12-18":"concurrent edit"})})});
 await b.flush();assert.match(b.status(),/Both copies differ/);assert.equal(b.meta().revision,1);
 assert.deepEqual(b.value(),eating({"2026-12-18":"device edit"}));
 assert.equal(s.records.get("owner-a:"+app).revision,2);
 await b.click("now");assert.match(b.status(),/Both copies differ/);
 await b.click("cloud");assert.deepEqual(b.value(),eating({"2026-12-18":"concurrent edit"}));
 assert.equal(b.meta().revision,2);assert.equal(s.records.get("owner-a:"+app).revision,2);
});
test("sign-out during an in-flight read prevents local application and subsequent writes",async()=>{
 const app="self-love-gym-free",s=server(),a=device(s,app,workout("foundation")),b=device(s,app,workout());
 await a.click("on");
 let release;const pending=new Promise(resolve=>{release=resolve});s.interceptRead(()=>pending);
 await b.click("on");assert.match(b.status(),/Checking progress/);
 b.sync.disconnect();release();await turn();
 assert.deepEqual(b.value(),workout());assert.equal(b.applied(),0);assert.equal(s.records.get("owner-a:"+app).revision,1);
 assert.equal(s.calls.filter(x=>x.action==="save").length,1);
});
