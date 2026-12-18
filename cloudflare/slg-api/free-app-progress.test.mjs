import {test} from "node:test";
import assert from "node:assert/strict";
import {handleFreeAppProgress,validSnapshot,readSql,insertSql,updateSql} from "./free-app-progress.mjs";
import {readFileSync} from "node:fs";
const owner="00000000-0000-4000-8000-000000000001",appId="self-love-gym-free";
const snapshot={format:"slg-progress-v1",logs:[{date:"2026-12-18",program:"foundation",at:1}],favorites:["foundation"]};
const request=x=>new Request("https://gym.thelaunchera.com/apps/progress",{method:"POST",body:JSON.stringify(x)});
test("snapshot allows only app data",()=>{
 assert.equal(validSnapshot(appId,snapshot),true);
 assert.equal(validSnapshot(appId,{...snapshot,token:"forbidden"}),false);
 const data={plans:{},portions:{},fridge:[],favorites:[],checked:{},custom:{},reset:{},notes:{}};
 assert.equal(validSnapshot("better-eating",{format:"slg-eating-backup-v1",data}),true);
 assert.equal(validSnapshot("better-eating",{format:"slg-eating-backup-v1",data:{...data,notes:{"2026-02-30":"bad date"}}}),false);
 assert.equal(validSnapshot("better-eating",{format:"slg-eating-backup-v1",data:{...data,checked:{"2026-12-18":JSON.parse('{"__proto__":true}')}}}),false);
});
test("conditional read and conflict-safe writes scoped to verified owner",async()=>{
 let stored=null;
 const query=async(sql,p)=>{
  if(sql.startsWith("SELECT id FROM public.slg_product_settings")){assert.deepEqual(p,[appId]);return [{id:appId}]}
  assert.equal(p[0],owner);assert.equal(p[1],appId);
  if(sql===readSql)return stored?[{...stored,snapshot:p[2]===stored.revision?null:stored.snapshot}]:[];
  if(sql===insertSql){if(stored)return [];stored={revision:1,snapshot:JSON.parse(p[2]),updated_at:"fixture"};return [stored]}
  if(sql===updateSql){if(stored.revision!==p[3])return [];stored={revision:p[3]+1,snapshot:JSON.parse(p[2]),updated_at:"fixture"};return [stored]}
  throw Error("Unexpected query");
 };
 const call=x=>handleFreeAppProgress(request({appId,...x}),owner,query);
 assert.equal((await call({action:"read",knownRevision:0})).body.revision,0);
 assert.equal((await call({action:"save",expectedRevision:0,snapshot})).body.revision,1);
 assert.equal((await call({action:"save",expectedRevision:0,snapshot})).status,409);
 const same=await call({action:"read",knownRevision:1});assert.equal(same.body.unchanged,true);assert.equal(same.body.snapshot,null);
 assert.deepEqual((await call({action:"read",knownRevision:0})).body.snapshot,snapshot);
 assert.equal((await call({action:"save",expectedRevision:1,snapshot})).body.revision,2);
 assert.equal((await call({action:"save",expectedRevision:1,snapshot})).status,409);
});
test("reject invalid and oversized requests before database work",async()=>{
 const noQuery=()=>{throw Error("Unexpected database call")};
 for(const body of [{appId,action:"read",knownRevision:0,ownerId:"other"},{appId,action:"save",expectedRevision:-1,snapshot},{appId,action:"save",expectedRevision:0,snapshot:{...snapshot,token:"private"}},{appId:"coach",action:"read",knownRevision:0}])
 assert.equal((await handleFreeAppProgress(request(body),owner,noQuery)).status,400);
 assert.equal((await handleFreeAppProgress(request({appId,action:"read",extra:"x".repeat(263000)}),owner,noQuery)).status,413);
});
test("route stays disabled by default and authenticates before database handler",()=>{
 const source=readFileSync(new URL("./worker.js",import.meta.url),"utf8");
 const route=source.slice(source.indexOf(' if(path==="/apps/progress"){'),source.indexOf(' if(path==="/apps/preferences"){'));
 assert.match(route,/ENABLE_FREE_APP_PROGRESS_SYNC!=="true"/);
 assert.match(route,/if\(!production\|\|/);
 assert.ok(route.indexOf("await validateJwt")<route.indexOf("await handleFreeAppProgress"));
 assert.match(readSql,/WHERE owner_id=\$1::uuid AND app_id=\$2/);
 assert.match(updateSql,/AND revision=\$4::integer/);
 assert.match(insertSql,/ON CONFLICT\(owner_id,app_id\) DO NOTHING/);
});
