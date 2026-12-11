import test from "node:test";
import assert from "node:assert/strict";
import {handleAppEmailUnsubscribe,unsubscribeSql} from "./app-email-unsubscribe.mjs";
const env={ENABLE_APP_EMAIL_UNSUBSCRIBE:"true",APP_EMAIL_LEGACY_RETIRED:"true"};
const token="11111111-1111-4111-8111-111111111111";
const url="https://slg-api.thelaunchera.workers.dev/apps/email/unsubscribe";
function req(body={token},method="POST",origin="https://gym.thelaunchera.com",suffix=""){
 return new Request(url+suffix,{method,headers:{Origin:origin,"Content-Type":"application/json"},...(method==="POST"?{body:JSON.stringify(body)}:{})});
}
const never=async()=>{throw Error("Unexpected database call")};
test("cutover flags and production isolation fail closed",async()=>{
 for(const e of [{},{...env,APP_EMAIL_LEGACY_RETIRED:"false"},{...env,STAGING_DATABASE_URL:"test"},{...env,SLG_APP_AUTH_RUNTIME:"staging"}]){
  assert.equal((await handleAppEmailUnsubscribe(req(),e,never)).status,503);
 }
});
test("no mutation on GET, untrusted origin, malformed tokens or query string",async()=>{
 assert.equal((await handleAppEmailUnsubscribe(req({}, "GET"),env,never)).status,405);
 assert.equal((await handleAppEmailUnsubscribe(req({token},"POST","https://invalid.example"),env,never)).status,403);
 for(const body of [{token:"bad"},{token,appId:"better-eating"},null,[]])assert.equal((await handleAppEmailUnsubscribe(req(body),env,never)).status,422);
 assert.equal((await handleAppEmailUnsubscribe(req({token},"POST","https://gym.thelaunchera.com","?token=bad"),env,never)).status,400);
 const preflight=await handleAppEmailUnsubscribe(req({},"OPTIONS"),env,never);
 assert.equal(preflight.status,204);assert.equal(preflight.headers.get("Access-Control-Allow-Origin"),"https://gym.thelaunchera.com");
});
test("original token revokes both verified preference stores atomically; response contains no identity",async()=>{
 let calls=0;
 const query=async(q,p)=>{
  calls++;assert.equal(q,unsubscribeSql);assert.deepEqual(p,[token]);
  assert.match(q,/unsubscribe_token=\$1::uuid/);
  assert.match(q,/mapping_status='verified'/);assert.match(q,/n.app_id=l.app_id/);
  assert.match(q,/count\(\*\) FROM legacy_match\)<=1/);
  assert.match(q,/UPDATE public.slg_app_email_preferences/);
  assert.match(q,/UPDATE public.slg_neon_app_email_preferences/);
  assert.match(q,/e.status IN \('queued','failed'\)/);
  assert.match(q,/e.provider_message_id IS NULL/);
  return [{revoked:true,cancelled:1}];
 };
 for(let i=0;i<2;i++){
  const r=await handleAppEmailUnsubscribe(req(),env,query);
  assert.equal(r.status,200);assert.equal(r.headers.get("Cache-Control"),"no-store");
  assert.deepEqual(await r.json(),{ok:true,message:"You are unsubscribed from follow-up emails for this app."});
 }
 assert.equal(calls,2);
});
test("unknown or ambiguous token and database failure never report success",async()=>{
 assert.equal((await handleAppEmailUnsubscribe(req(),env,async()=>[{revoked:false,cancelled:0}])).status,404);
 assert.equal((await handleAppEmailUnsubscribe(req(),env,never)).status,503);
 assert.equal((await handleAppEmailUnsubscribe(req(),env,async()=>[])).status,503);
});
