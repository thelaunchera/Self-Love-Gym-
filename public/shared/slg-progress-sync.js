/* Optional private sync. Local storage stays authoritative until an explicit opt-in.
 * Only one account is allowed to bind a device's existing local progress.
 * No token persistence, polling, blind retry, or automatic conflict overwrite.
 */
(() => {
 "use strict";
 const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
 const hash=async x=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(canonical(x))))),b=>b.toString(16).padStart(2,"0")).join("");
 const decide=({localHash,cloudHash,baseHash,revision,remoteRevision,empty})=>{
  if(remoteRevision===0)return revision===0?"push":"conflict";
  if(localHash===cloudHash)return "ack";
  if(baseHash===null)return empty?"pull":"conflict";
  if(localHash===baseHash)return "pull";
  if(remoteRevision===revision)return "push";
  return "conflict";
 };
 const readMeta=key=>{const raw=localStorage.getItem(key);return raw?JSON.parse(raw):null};
 const validMeta=m=>m&&typeof m.owner==="string"&&typeof m.enabled==="boolean"&&Number.isSafeInteger(m.revision)&&m.revision>=0&&(m.hash===null||/^[a-f0-9]{64}$/.test(m.hash));
 let ctx=null,timer=null,busy=false,conflict=null,status="off",mounted=null,lastRun=0,epoch=0;
 const lang=()=>document.documentElement.lang==="es";
 const words={
 off:["Local only. Sync is optional.","Solo local. La sincronización es opcional."],
 ready:["Sync enabled.","Sincronización activada."],
 working:["Checking progress…","Comprobando progreso…"],
 synced:["Progress synchronized.","Progreso sincronizado."],
 dirty:["Changes saved on this device.","Cambios guardados en este dispositivo."],
 conflict:["Both copies differ. Choose which copy to keep. Export a private backup first.","Las copias son diferentes. Elige cuál conservar. Exporta primero una copia privada."],
 blocked:["This device contains another account's progress. Sync is blocked; private file transfer remains available.","Este dispositivo contiene progreso de otra cuenta. Sincronización bloqueada; puedes transferir archivos privados."],
 unavailable:["Sync unavailable. Local progress is safe.","Sincronización no disponible. Tu progreso local está seguro."],
 deferred:["Finish the current activity, then sync again.","Termina la actividad actual y vuelve a sincronizar."],
 otherTab:["Progress changed in another tab. Reload this page before syncing.","El progreso cambió en otra pestaña. Recarga esta página antes de sincronizar."]
 };
 const say=k=>words[k]?.[lang()?1:0]||"";
 function paint(){
  if(!mounted||!mounted.isConnected)return;
  const el=mounted.querySelector("[data-sync-status]");if(el)el.textContent=say(status);
  for(const b of mounted.querySelectorAll("button[data-sync-action]")){
   const action=b.dataset.syncAction,enabled=ctx?.meta?.enabled===true,blocked=!ctx||ctx.blocked;
   if(action==="rollback"){let exists=false;try{exists=!!ctx&&!blocked&&!!localStorage.getItem(ctx.key+":rollback")}catch{}b.hidden=!exists;b.disabled=busy;continue}
   b.hidden=action==="on"?enabled||blocked:action==="off"?!enabled||blocked:action==="now"?!enabled||blocked:!enabled||!conflict||blocked;
   b.disabled=busy;
  }
 }
 const setStatus=x=>{status=x;paint()};
 const store=(c,next)=>{localStorage.setItem(c.key,JSON.stringify(next));c.meta=next};
 const sameMeta=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const active=(c,e)=>ctx===c&&epoch===e&&!c.blocked&&c.meta.enabled;
 const clear=()=>{if(timer!==null){clearTimeout(timer);timer=null}};
 function schedule(delay=30000,mode="auto"){clear();if(!ctx?.meta.enabled||ctx.blocked||conflict||document.hidden)return;timer=setTimeout(()=>{timer=null;void run(mode)},delay)}
 function disconnect(){clear();epoch++;ctx=null;conflict=null;busy=false;mounted=null;status="off"}
 function connect(appId,owner,client){
  if(!owner||!["self-love-gym-free","better-eating"].includes(appId))return;
  if(ctx?.owner===owner&&ctx.appId===appId)return;
  disconnect();const key="slg-private-progress-sync-v1:"+appId;
  const c={appId,owner,client,key,blocked:false,meta:{owner,enabled:false,revision:0,hash:null}};ctx=c;
  try{
   const saved=readMeta(key);
   if(saved&&(!validMeta(saved)||saved.owner!==owner||saved.blocked===true)){
    c.blocked=true;if(validMeta(saved))store(c,{...saved,enabled:false,blocked:true});setStatus("blocked");return;
   }
   if(saved)c.meta=saved;else store(c,c.meta);
   setStatus(c.meta.enabled?"ready":"off");if(c.meta.enabled)schedule(0);
  }catch{c.blocked=true;setStatus("unavailable")}
 }
 const adapter=c=>{const a=window.SLGProgressAdapter;if(!a||a.appId!==c.appId)throw Error("Progress adapter unavailable");return a};
 async function run(mode="auto"){
  const c=ctx,e=epoch;if(!c||c.blocked||!c.meta.enabled||busy||document.hidden)return;
  clear();busy=true;setStatus("working");lastRun=Date.now();
  try{
   if(!sameMeta(readMeta(c.key),c.meta)){c.blocked=true;setStatus("otherTab");return}
   const a=adapter(c),local=a.read(),localHash=await hash(local);
   if(!active(c,e))return;
   // Read the full snapshot only when its revision differs or resolving a conflict.
   const resolving=mode==="cloud"||mode==="local";
   if(mode==="dirty"&&c.meta.hash===localHash){setStatus("synced");return}
   const known=resolving?0:c.meta.revision;
   const remote=await c.client.callWorker("/apps/progress",{appId:c.appId,action:"read",knownRevision:known},c.owner);
   if(!active(c,e))return;
   if(!Number.isSafeInteger(remote.revision)||remote.revision<0||remote.revision>2147483646)throw Error("Invalid revision");
   if(!sameMeta(readMeta(c.key),c.meta)){c.blocked=true;setStatus("otherTab");return}
   if(await hash(a.read())!==localHash){setStatus("dirty");schedule();return}
   let cloudHash=remote.snapshot?await hash(remote.snapshot):remote.revision===c.meta.revision?c.meta.hash:null;
   if(!active(c,e))return;
   if(remote.revision>0&&!remote.snapshot&&remote.revision!==c.meta.revision)throw Error("Missing snapshot");
   let action=decide({localHash,cloudHash,baseHash:c.meta.hash,revision:c.meta.revision,remoteRevision:remote.revision,empty:a.empty(local)});
   if(resolving&&conflict&&remote.revision===conflict.revision)action=mode==="cloud"&&remote.snapshot?"pull":mode==="local"?"push":action;
   if(resolving&&(!conflict||remote.revision!==conflict.revision)){conflict={revision:remote.revision};setStatus("conflict");return}
   if(action==="conflict"){conflict={revision:remote.revision};setStatus("conflict");return}
   if(action==="pull"){
    if(!remote.snapshot){setStatus("unavailable");return}
    if(!a.canApply()){setStatus("deferred");return}
    if(!active(c,e)||await hash(a.read())!==localHash||!active(c,e)){setStatus("dirty");schedule();return}
    // Keep a rollback copy on this device before replacing any progress.
    localStorage.setItem(c.key+":rollback",JSON.stringify(local));
    a.apply(remote.snapshot);
    const appliedHash=await hash(a.read());if(!active(c,e))return;
    store(c,{...c.meta,revision:remote.revision,hash:appliedHash});
   }else if(action==="push"){
    if(!active(c,e)||await hash(a.read())!==localHash||!active(c,e)){setStatus("dirty");schedule();return}
    const saved=await c.client.callWorker("/apps/progress",{appId:c.appId,action:"save",expectedRevision:remote.revision,snapshot:local},c.owner);
    if(!active(c,e))return;
    if(saved.revision!==remote.revision+1)throw Error("Invalid saved revision");
    if(!sameMeta(readMeta(c.key),c.meta)){c.blocked=true;setStatus("otherTab");return}
    store(c,{...c.meta,revision:saved.revision,hash:localHash});
   }else store(c,{...c.meta,revision:remote.revision,hash:localHash});
   conflict=null;
   if(await hash(a.read())!==c.meta.hash){setStatus("dirty");schedule()}else setStatus("synced");
  }catch(err){
   if(!active(c,e))return;
   // A 409 is never blindly retried. Require another read and explicit conflict resolution.
   if(err?.status===409){conflict={revision:null};setStatus("conflict")}else setStatus("unavailable");
  }finally{if(ctx===c&&epoch===e){busy=false;paint()}}
 }
 function enable(){
  const c=ctx;if(!c||c.blocked||busy||c.meta.enabled)return;
  if(!confirm(lang()?"Activar la sincronización privada del progreso de este dispositivo con tu cuenta. Las notas y listas también se guardan en la nube.":"Enable private progress sync from this device to your account. Notes and lists will also be stored in the cloud."))return;
  try{if(!sameMeta(readMeta(c.key),c.meta))throw Error();store(c,{...c.meta,enabled:true});setStatus("ready");void run()}catch{setStatus("unavailable")}
 }
 function disable(){
  const c=ctx;if(!c||busy||c.blocked)return;
  try{if(!sameMeta(readMeta(c.key),c.meta))throw Error();store(c,{...c.meta,enabled:false});clear();conflict=null;setStatus("off")}catch{setStatus("unavailable")}
 }
 function mount(panel){
  if(!ctx)return;
  const section=document.createElement("section");section.style.cssText="margin-top:12px;padding-top:12px;border-top:1px solid #ddd;display:grid;gap:6px";
  const heading=document.createElement("strong");heading.textContent=lang()?"Sincronización privada":"Private sync";section.append(heading);
  const p=document.createElement("p");p.dataset.syncStatus="";p.setAttribute("role","status");section.append(p);
  for(const [action,en,es,fn] of [
   ["on","Enable sync","Activar sincronización",enable],
   ["off","Pause sync","Pausar sincronización",disable],
   ["now","Sync now","Sincronizar ahora",()=>void run()],
   ["cloud","Use cloud copy","Usar copia de la nube",()=>{if(confirm(lang()?"¿Usar la copia de la nube? La copia local anterior se guardará en este dispositivo.":"Use the cloud copy? The previous local copy will be saved on this device."))void run("cloud")}],
   ["local","Keep device copy","Conservar copia del dispositivo",()=>{if(confirm(lang()?"¿Reemplazar la copia en la nube con este dispositivo?":"Replace the cloud copy with this device?"))void run("local")}],
   ["rollback","Download previous device copy","Descargar copia local anterior",()=>{const c=ctx;if(!c||c.blocked)return;try{const raw=localStorage.getItem(c.key+":rollback");if(!raw)return;const url=URL.createObjectURL(new Blob([raw],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download=c.appId+"-previous-progress.json";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000)}catch{setStatus("unavailable")}}]
  ]){const b=document.createElement("button");b.type="button";b.dataset.syncAction=action;b.textContent=lang()?es:en;b.addEventListener("click",fn);section.append(b)}
  panel.append(section);mounted=section;paint();
 }
 function changed(){if(!ctx?.meta.enabled||ctx.blocked)return;setStatus(conflict?"conflict":"dirty");schedule(30000,"dirty")}
 document.addEventListener("visibilitychange",()=>{if(document.hidden)clear();else if(ctx?.meta.enabled&&!ctx.blocked&&!conflict){if(Date.now()-lastRun>=120000)schedule(0);else schedule(30000,"dirty")}});
 window.addEventListener("online",()=>{if(ctx?.meta.enabled&&!conflict)schedule(0)});
 window.addEventListener("storage",event=>{if(!ctx)return;const progressKey=ctx.appId==="better-eating"?"better-eating-planner-v1":"self-love-gym-v1";if(event.key===null||event.key===ctx.key||event.key===progressKey){ctx.blocked=true;clear();setStatus("otherTab")}});
 Object.defineProperty(window,"SLGProgressSync",{value:Object.freeze({connect,disconnect,mount,changed,decide}),configurable:false});
})();
