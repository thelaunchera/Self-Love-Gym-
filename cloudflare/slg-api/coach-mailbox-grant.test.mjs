import test from "node:test";
import assert from "node:assert/strict";
import {createCoachGrantResolver,coachGrantClaimSql,coachGrantFinishSql} from "./coach-mailbox-grant.mjs";
import {createCoachInboundVerifier,coachInboundAccountSql} from "./coach-inbound-reply.mjs";
const now=()=>Date.parse("2026-12-14T18:00:00Z");
const coachId="11111111-1111-4111-8111-111111111111",email="coach@example.invalid",updatedAt="2026-12-14T17:55:00Z",claimedAt="2026-12-14T17:59:59Z",finishedAt="2026-12-14T18:00:00Z";
const secret="synthetic-key-for-local-tests-only-123456";
const env={ENABLE_COACH_MAILBOX_REFRESH:"true",COACH_MAILBOX_WRITERS_ISOLATED:"true",SLG_APP_AUTH_RUNTIME:"production",SLG_EMAIL_TOKEN_ENCRYPTION_KEY:secret,GOOGLE_CLIENT_ID:"synthetic-id",GOOGLE_CLIENT_SECRET:"synthetic-secret",MICROSOFT_CLIENT_ID:"synthetic-ms-id",MICROSOFT_CLIENT_SECRET:"synthetic-ms-secret"};
const key=await crypto.subtle.importKey("raw",await crypto.subtle.digest("SHA-256",new TextEncoder().encode(secret)),{name:"AES-GCM"},false,["encrypt","decrypt"]);
async function encrypt(value){const iv=crypto.getRandomValues(new Uint8Array(12));const data=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(value)));return btoa(String.fromCharCode(...iv,...data))}
async function decrypt(value){const b=Uint8Array.from(atob(value),x=>x.charCodeAt(0));return new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:b.slice(0,12)},key,b.slice(12)))}
const encrypted=await encrypt("synthetic-refresh");
const input={coachId,email,provider:"google",updatedAt};
const response=(provider,patch={})=>Response.json({access_token:"synthetic-access",refresh_token:"synthetic-rotated",token_type:"Bearer",expires_in:3600,scope:provider==="google"?"https://www.googleapis.com/auth/gmail.readonly":"User.Read Mail.Read",...patch});
const no=async()=>assert.fail("unexpected provider access");
function fixture(provider="google"){
 let status="valid",version=updatedAt,stored=encrypted,claims=0,finishes=0;
 const query=async(sql,args)=>{
  if(sql===coachInboundAccountSql)return [{coach_id:coachId,email,provider,grant_status:status,updated_at:version}];
  if(sql===coachGrantClaimSql){
   assert.deepEqual(args,[coachId,email,provider,updatedAt]);
   if(status!=="valid")return [];
   status="invalid";version=claimedAt;claims++;
   return [{coach_id:coachId,email,provider,updated_at:version,refresh_token_encrypted:stored}];
  }
  assert.equal(sql,coachGrantFinishSql);assert.deepEqual(args.slice(0,6),[coachId,email,provider,claimedAt,encrypted,updatedAt]);
  stored=args[6];status="valid";version=finishedAt;finishes++;
  return [{coach_id:coachId,email,provider,updated_at:version}];
 };
 return {query,state:()=>({status,version,stored,claims,finishes})};
}
test("disabled, unisolated, wrong runtime and missing config never touch storage or network",async()=>{
 for(const patch of [{ENABLE_COACH_MAILBOX_REFRESH:"false"},{COACH_MAILBOX_WRITERS_ISOLATED:"false"},{SLG_APP_AUTH_RUNTIME:"staging"},{STAGING_DATABASE_URL:"mock"},{GOOGLE_CLIENT_SECRET:""},{SLG_EMAIL_TOKEN_ENCRYPTION_KEY:"short"}]){
  const f=createCoachGrantResolver({env:{...env,...patch},query:no,request:no,now});
  assert.equal(await f(input),null);
 }
});
for(const provider of ["google","microsoft"]){
 test(provider+" refreshes exclusively, persists rotation encrypted and returns exact version",async()=>{
  const db=fixture(provider);let calls=0;
  const resolver=createCoachGrantResolver({env,query:db.query,now,request:async(url,init)=>{
   calls++;assert.equal(init.method,"POST");assert.equal(init.redirect,"error");assert.equal(init.body.get("grant_type"),"refresh_token");assert.equal(init.body.get("refresh_token"),"synthetic-refresh");
   assert.equal(new URL(url).hostname,provider==="google"?"oauth2.googleapis.com":"login.microsoftonline.com");
   if(provider==="microsoft")assert.equal(init.body.get("scope"),"https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read offline_access");
   assert.equal(db.state().status,"invalid");
   return response(provider);
  }});
  const result=await resolver({...input,provider});
  assert.equal(result.previousUpdatedAt,updatedAt);assert.equal(result.updatedAt,finishedAt);assert.equal(result.accessToken,"synthetic-access");assert.equal(result.delegated,true);
  assert.equal(db.state().status,"valid");assert.equal(await decrypt(db.state().stored),"synthetic-rotated");assert.equal(calls,1);
 });
}
test("concurrent refresh cannot reuse a claimed grant and uncertain result requires reconnect",async()=>{
 const db=fixture();let calls=0;
 const resolver=createCoachGrantResolver({env,query:db.query,now,request:async()=>{calls++;throw Error("uncertain synthetic outcome")}});
 const result=await Promise.all([resolver(input),resolver(input)]);
 assert.deepEqual(result,[null,null]);assert.equal(calls,1);assert.equal(db.state().status,"invalid");assert.equal(db.state().finishes,0);
});
test("invalid scope, missing receipt or lost version fence never releases access token",async()=>{
 for(const patch of [{scope:"openid"},{access_token:""},{expires_in:0},{token_type:"Other"}]){
  const db=fixture(),resolver=createCoachGrantResolver({env,query:db.query,now,request:async()=>response("google",patch)});
  assert.equal(await resolver(input),null);assert.equal(db.state().status,"invalid");
 }
 const db=fixture(),resolver=createCoachGrantResolver({env,query:(sql,args)=>sql===coachGrantFinishSql?[]:db.query(sql,args),now,request:async()=>response("google")});
 assert.equal(await resolver(input),null);assert.equal(db.state().status,"invalid");
});
test("inbound verifier accepts only committed grant version after successful refresh",async()=>{
 const db=fixture(),resolver=createCoachGrantResolver({env,query:db.query,now,request:async()=>response("google")});
 let calls=0;
 const verify=createCoachInboundVerifier({query:db.query,resolveGrant:resolver,now,request:async()=>Response.json(++calls===1?{emailAddress:email}:{resultSizeEstimate:0})});
 const result=await verify({coachId,recipient:"client@example.invalid",since:"2026-12-12T18:00:00Z"});
 assert.equal(result.complete,true);assert.equal(result.hasReply,false);assert.equal(calls,2);assert.equal(db.state().version,finishedAt);
});
