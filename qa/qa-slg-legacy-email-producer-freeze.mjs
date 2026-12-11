import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {stripTypeScriptTypes} from "node:module";

const apps=["self-love-gym-free","better-eating"];
const user={id:"81111111-1111-4111-8111-111111111111",email:"qa@example.invalid",email_confirmed_at:"2026-12-01T00:00:00Z"};
const revoked="2026-12-02T00:00:00Z";
function fixture(slug,app){
 let handler;
 const writes=[];
 const calls=[];
 const fetch=async(url,init={})=>{
  assert.equal(new URL(url).origin,"https://legacy.example.invalid","No real provider calls allowed");
  const path=new URL(url).pathname,method=init.method||"GET";
  calls.push({path,method});
  if(path==="/auth/v1/user")return Response.json(user);
  if(path.endsWith("/slg_product_settings"))return Response.json([{id:app,name:"QA",access_mode:"free",public_status:"published",access_requires_auth:true}]);
  if(path.endsWith("/slg_app_email_preferences")&&method==="GET")return Response.json([{locale:"en",marketing_consent:false,followups_enabled:false,unsubscribed_at:revoked}]);
  if(method==="PATCH"&&/slg_app_email_(preferences|events)$/.test(path)){
   writes.push({url:String(url),body:JSON.parse(init.body)});
   return new Response(null,{status:204});
  }
  throw Error("Unexpected legacy call: "+method+" "+path);
 };
 const code=readFileSync("supabase/functions/"+slug+"/index.ts","utf8").replace(/^import "jsr:[^"]+";\s*/,"");
 runInNewContext(stripTypeScriptTypes(code),{Deno:{env:{get:k=>k==="SUPABASE_URL"?"https://legacy.example.invalid":k==="SUPABASE_SERVICE_ROLE_KEY"?"synthetic-only":""},serve:f=>handler=f},fetch,Request,Response,URL,URLSearchParams,console});
 assert.equal(typeof handler,"function");
 const request=(body,authenticated=true)=>handler(new Request("https://legacy.example.invalid/functions/v1/"+slug,{method:"POST",headers:{Origin:"https://gym.thelaunchera.com","Content-Type":"application/json",...(authenticated?{Authorization:"Bearer synthetic"}:{})},body:JSON.stringify({appId:app,...body})}));
 return {request,writes,calls};
}
for(const app of apps){
 for(const [slug,register,prefs] of [["slg-app-email","register","preferences"],["slg-app-billing","first_login","set_email_preferences"]]){
  const f=fixture(slug,app);
  assert.equal((await f.request({action:register},false)).status,401);
  for(const body of [{action:register,marketingConsent:true},{action:register,marketingConsent:false},{action:prefs,marketingConsent:true},{action:prefs}]){
   const r=await f.request(body);
   assert.equal(r.status,409);
   assert.equal((await r.json()).code,"free_app_email_migrated");
  }
  assert.equal(f.writes.length,0);
  const optout=await f.request({action:prefs,marketingConsent:false});
  assert.equal(optout.status,200);
  assert.equal(f.writes.length,2);
  assert.equal(f.writes[0].body.unsubscribed_at,revoked);
  assert.equal(f.writes[0].body.marketing_consent,false);
  assert.equal(f.writes[1].body.status,"cancelled");
  assert.match(f.writes[1].url,/sent_at=is.null&provider_message_id=is.null/);
  assert.ok(f.calls.every(c=>["GET","PATCH"].includes(c.method)));
 }
 const billing=fixture("slg-app-billing",app);
 assert.equal((await billing.request({action:"access"})).status,200);
 assert.equal(billing.writes.length,0);
}
console.log("Legacy producers frozen for both free apps; authenticated opt-out and billing access preserved. No real sends.");
