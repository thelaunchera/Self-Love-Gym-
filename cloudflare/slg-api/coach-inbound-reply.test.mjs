import test from "node:test";
import assert from "node:assert/strict";
import {createCoachInboundVerifier,coachInboundAccountSql} from "./coach-inbound-reply.mjs";
const at=Date.parse("2026-12-14T18:00:00Z"),now=()=>at;
const coachId="11111111-1111-4111-8111-111111111111",recipient="client@example.invalid",since="2026-12-12T18:00:00Z";
const input={coachId,recipient,since};
const account={coach_id:coachId,email:"coach@example.invalid",provider:"google",grant_status:"valid",updated_at:"2026-12-14T17:55:00Z"};
const grant=a=>({delegated:true,coachId:a.coach_id,email:a.email,provider:a.provider,updatedAt:a.updated_at,accessToken:"synthetic-token",expiresAt:"2026-12-14T19:00:00Z"});
const blocked=async()=>assert.fail("Provider must not be contacted");
const deps={now,query:async(sql,args)=>{assert.equal(sql,coachInboundAccountSql);assert.deepEqual(args,[coachId]);return [account]},resolveGrant:async()=>grant(account),request:blocked};
test("unknown, disconnected, revoked, ambiguous or wrong-owner mailbox never authorizes a lookup",async()=>{
 for(const rows of [[],[account,account],[{...account,coach_id:"other"}],[{...account,grant_status:"revoked"}],[{...account,grant_status:"invalid"}],[{...account,provider:"other"}]])assert.deepEqual(await createCoachInboundVerifier({...deps,query:async()=>rows})(input),{complete:false,hasReply:null});
 for(const patch of [{delegated:false},{coachId:"other"},{email:"other@example.invalid"},{updatedAt:"old"},{expiresAt:"2026-12-14T18:00:01Z"}])assert.equal((await createCoachInboundVerifier({...deps,resolveGrant:async()=>({...grant(account),...patch})})(input)).complete,false);
 assert.equal((await createCoachInboundVerifier({...deps,resolveGrant:undefined})(input)).complete,false);
 assert.equal((await createCoachInboundVerifier(deps)({...input,recipient:'bad@example.invalid OR after:0'})).complete,false);
});
for(const provider of ["google","microsoft"]){
 test(provider+" checks actual mailbox identity and reads only message IDs across mailbox",async()=>{
  const a={...account,provider};
  for(const hasReply of [false,true]){
   let calls=0;
   const verify=createCoachInboundVerifier({...deps,query:async()=>[a],resolveGrant:async()=>grant(a),request:async(raw,init)=>{
    const url=new URL(raw);calls++;assert.equal(init.method,"GET");assert.equal(init.redirect,"error");assert.equal(init.headers.Authorization,"Bearer synthetic-token");
    if(calls===1)return Response.json(provider==="google"?{emailAddress:a.email}:{mail:a.email});
    if(provider==="google"){
     assert.equal(url.origin,"https://gmail.googleapis.com");assert.equal(url.searchParams.get("includeSpamTrash"),"true");assert.match(url.searchParams.get("q"),/^from:client@example.invalid after:/);
     assert.equal(url.searchParams.get("fields"),"messages(id),nextPageToken,resultSizeEstimate");
     return Response.json(hasReply?{messages:[{id:"synthetic-message"}],resultSizeEstimate:1}:{resultSizeEstimate:0});
    }
    assert.equal(url.origin,"https://graph.microsoft.com");assert.equal(url.pathname,"/v1.0/me/messages");assert.equal(url.searchParams.get("$select"),"id");assert.ok(url.searchParams.get("$filter").includes(recipient));
    return Response.json({value:hasReply?[{id:"synthetic-message"}]:[]});
   }});
   assert.deepEqual(await verify(input),{complete:true,hasReply,...input,checkedAt:new Date(at).toISOString()});assert.equal(calls,2);
  }
 });
 test(provider+" blocks mismatched identity, incomplete paging, provider errors and grant changes",async()=>{
  const a={...account,provider},profile=provider==="google"?{emailAddress:a.email}:{mail:a.email};
  const partial=provider==="google"?{resultSizeEstimate:1,nextPageToken:"next"}:{value:[],"@odata.nextLink":"next"};
  for(const response of [partial,{},null]){
   let i=0;const result=await createCoachInboundVerifier({...deps,query:async()=>[a],resolveGrant:async()=>grant(a),request:async()=>Response.json(++i===1?profile:response)})(input);
   assert.equal(result.complete,false);
  }
  let i=0;assert.equal((await createCoachInboundVerifier({...deps,query:async()=>[a],resolveGrant:async()=>grant(a),request:async()=>{i++;return Response.json(provider==="google"?{emailAddress:"wrong@example.invalid"}:{mail:"wrong@example.invalid"})}})(input)).complete,false);assert.equal(i,1);
  assert.equal((await createCoachInboundVerifier({...deps,query:async()=>[a],resolveGrant:async()=>grant(a),request:async()=>new Response("",{status:403})})(input)).complete,false);
  let reads=0,calls=0;
  assert.equal((await createCoachInboundVerifier({...deps,query:async()=>[++reads===1?a:{...a,grant_status:"revoked"}],resolveGrant:async()=>grant(a),request:async()=>Response.json(++calls===1?profile:provider==="google"?{resultSizeEstimate:0}:{value:[]})})(input)).complete,false);
 });
}
