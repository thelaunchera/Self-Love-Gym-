import test from "node:test";import assert from "node:assert/strict";
import {handleCoachPrivateMedia} from "./coach-private-media-route.mjs";
const subject="11111111-1111-4111-8111-111111111111",owner="22222222-2222-4222-8222-222222222222",id="33333333-3333-4333-8333-333333333333",foreign="44444444-4444-4444-8444-444444444444";
const bytes=new TextEncoder().encode("%PDF-1.7\nQA fixture\n");const digest=await crypto.subtle.digest("SHA-256",bytes);const sha=Buffer.from(digest).toString("hex");
test("existing production connection: reserve, stream, confirm, download, owner isolation",async()=>{
 let row=null,object=null,calls=0;
 const env={SLG_APP_AUTH_RUNTIME:"production",ENABLE_COACH_PRIVATE_MEDIA:"true",COACH_MEDIA:{head:async()=>object,put:async(key,stream,opts)=>{assert.equal(key,"coaches/"+owner+"/media/"+id+"/"+sha);const data=await new Response(stream).arrayBuffer();assert.equal(Buffer.from(await crypto.subtle.digest("SHA-256",data)).toString("hex"),sha);object={size:data.byteLength,httpMetadata:opts.httpMetadata,checksums:{sha256:digest}};return object;},get:async()=>({...object,body:new Response(bytes).body})}};
 const deps={authenticate:async req=>req.headers.get("authorization")==="Bearer own.fixture.sig"?subject:req.headers.get("authorization")==="Bearer foreign.fixture.sig"?foreign:null,query:async(q,p)=>{calls++;if(q.includes("resolve_coach"))return [{historical_coach_id:p[0]===subject?owner:foreign}];if(p[0]!==subject)return [];if(q.includes("reserve_media")){row={id,coach_id:owner,kind:p[1],file_name:p[2],mime_type:p[3],size_bytes:p[4],sha256:p[5],status:"pending",storage_provider:"r2",storage_verified_at:null};return [row];}if(q.includes("find_media"))return p[1]===id&&row?[row]:[];if(q.includes("complete_media")){assert.equal(p[2],"coaches/"+owner+"/media/"+id+"/"+sha);row={...row,status:"completed",storage_verified_at:"now"};return [row];}throw Error("Unexpected SQL");}};
 const call=(method,path,body,token="own.fixture.sig",headers={})=>handleCoachPrivateMedia(new Request("https://test.invalid"+path,{method,headers:{origin:"https://gym.thelaunchera.com",authorization:"Bearer "+token,...headers},body}),env,deps);
 const root="/api/private-media";
 assert.equal((await call("POST",root,"{}","bad")).status,401);assert.equal(calls,0);
 let r=await call("POST",root,JSON.stringify({action:"r2_prepare",kind:"document",file_name:"qa.pdf",mime_type:"application/pdf",size_bytes:bytes.length,sha256:sha}));assert.equal(r.status,200);assert.equal((await r.json()).request_id,id);
 assert.equal((await call("POST",root,JSON.stringify({action:"r2_status",request_id:id}),"foreign.fixture.sig")).status,404);
 r=await call("PUT",root+"/"+id,bytes,"own.fixture.sig",{"content-type":"application/pdf","content-length":String(bytes.length)});assert.equal(r.status,200);assert.equal((await r.json()).verified,true);
 r=await call("POST",root,JSON.stringify({action:"r2_download",request_id:id}));assert.equal(r.status,200);assert.deepEqual(new Uint8Array(await r.arrayBuffer()),bytes);
 env.SLG_APP_AUTH_RUNTIME="staging";assert.equal((await call("POST",root,"{}")).status,503);
});