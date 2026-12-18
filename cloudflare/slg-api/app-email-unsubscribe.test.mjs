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


import {handleFreeAppPreferences,pairedReadSql,pairedWriteSql} from "./free-app-preferences.mjs";
const pairedId="22222222-2222-4222-8222-222222222222";
const legacyId="33333333-3333-4333-8333-333333333333";
const paired={pairedCutover:true};
const optout={marketing_consent:false,followups_enabled:false,locale:"en",consent_at:null,unsubscribed_at:"2026-12-11T00:00:00Z"};
function pairedQuery(expected,rows,mapped=true){
 const calls=[];
 const query=async(q,p)=>{
  calls.push({q,p});
  if(q.startsWith("SELECT id FROM public.slg_product_settings"))return [{id:"better-eating"}];
  if(q.startsWith("SELECT m.legacy_user_id"))return mapped?[{legacy_user_id:legacyId}]:[];
  assert.equal(q,expected);return rows;
 };
 return {query,calls};
}
function pref(action,consent){return req({appId:"better-eating",action,marketingConsent:consent,locale:"es"});}
test("mapped registration restoration is read-only even with stale affirmative checkbox",async()=>{
 for(const action of ["register","read"]){
  const m=pairedQuery(pairedReadSql,[optout]);
  const r=await handleFreeAppPreferences(pref(action,true),pairedId,m.query,paired);
  assert.equal(r.status,200);assert.equal(r.body.marketingConsent,false);assert.equal(r.body.locale,"en");assert.equal(r.body.unsubscribed,true);
  assert.deepEqual(m.calls.at(-1).p,[pairedId,"better-eating"]);
 }
 assert.match(pairedReadSql,/l.unsubscribe_token=n.unsubscribe_token/);
 assert.match(pairedReadSql,/l.updated_at>n.updated_at/);
});
test("explicit preferences save both stores and cancel unsent followups on opt-out",async()=>{
 for(const consent of [true,false]){
  const m=pairedQuery(pairedWriteSql,[{...optout,marketing_consent:consent,followups_enabled:consent,token_matches:true}]);
  const r=await handleFreeAppPreferences(pref("preferences",consent),pairedId,m.query,paired);
  assert.equal(r.status,200);assert.equal(r.body.marketingConsent,consent);
  assert.deepEqual(m.calls.at(-1).p,[pairedId,"better-eating",consent,"es","2026-12-09"]);
 }
 assert.match(pairedWriteSql,/INSERT INTO public.slg_app_email_preferences/);
 assert.match(pairedWriteSql,/INSERT INTO public.slg_neon_app_email_preferences/);
 assert.match(pairedWriteSql,/e.provider_message_id IS NULL/);
 assert.match(pairedWriteSql,/NOT \$3::boolean/);
 assert.doesNotMatch(pairedWriteSql,/INSERT INTO public.slg_app_email_events/);
 assert.doesNotMatch(pairedWriteSql,/INSERT INTO slg_private.app_email_release/);
});
test("ambiguous or conflicting paired consent never reports successful opt-in",async()=>{
 for(const rows of [[],[{...optout,marketing_consent:true,token_matches:false}]]){
  const m=pairedQuery(pairedWriteSql,rows);
  assert.equal((await handleFreeAppPreferences(pref("preferences",true),pairedId,m.query,paired)).status,409);
 }
});
test("disabled cutover preserves legacy read and unmapped read stays Neon-only",async()=>{
 for(const [mapped,options,table] of [[true,{},"public.slg_app_email_preferences"],[false,paired,"public.slg_neon_app_email_preferences"]]){
  const calls=[];
  const query=async(q,p)=>{
   calls.push(q);
   if(q.startsWith("SELECT id FROM public.slg_product_settings"))return [{}];
   if(q.startsWith("SELECT m.legacy_user_id"))return mapped?[{legacy_user_id:legacyId}]:[];
   assert.ok(q.includes(table));return [optout];
  };
  assert.equal((await handleFreeAppPreferences(pref("read",false),pairedId,query,options)).status,200);
  assert.equal(calls.length,3);
 }
});


test("pre-cutover and unmapped session restore preserves existing opt-out regardless of stale signup consent",async()=>{
 for(const mapped of [true,false]){
  for(const options of [{},{pairedCutover:true,nativeStart:"2026-12-11T00:00:00Z"}]){
   if(mapped&&options.pairedCutover)continue;
   let inspected=false;
   const query=async(q,p)=>{
    if(q.startsWith("SELECT id FROM public.slg_product_settings"))return [{}];
    if(q.startsWith("SELECT m.legacy_user_id"))return mapped?[{legacy_user_id:legacyId}]:[];
    if(options.nativeStart&&q.includes("WITH candidate AS MATERIALIZED"))return [];
    assert.match(q,mapped?/INSERT INTO public.slg_app_email_preferences AS p/:/INSERT INTO public.slg_neon_app_email_preferences AS p/);
    assert.match(q,/marketing_consent=CASE WHEN \$5='preferences' THEN \$3 ELSE p.marketing_consent END/);
    assert.match(q,/followups_enabled=CASE WHEN \$5='preferences' THEN \$3 ELSE p.followups_enabled END/);
    assert.match(q,/unsubscribed_at=CASE WHEN \$5='preferences' THEN CASE WHEN \$3 THEN NULL ELSE COALESCE\(p.unsubscribed_at,now\(\)\) END ELSE p.unsubscribed_at END/);
    assert.match(q,/updated_at=CASE WHEN \$5='preferences' THEN now\(\) ELSE p.updated_at END/);
    assert.deepEqual(p,[mapped?legacyId:pairedId,"better-eating",true,"es","register","2026-12-09"]);
    inspected=true;return [optout];
   };
   const result=await handleFreeAppPreferences(pref("register",true),pairedId,query,options);
   assert.equal(result.status,200);assert.equal(result.body.marketingConsent,false);assert.equal(result.body.unsubscribed,true);assert.equal(inspected,true);
  }
 }
});
test("fallback explicit preference changes keep first revocation time and record new opt-in evidence",async()=>{
 for(const consent of [false,true]){
  const query=async(q,p)=>{
   if(q.startsWith("SELECT id FROM public.slg_product_settings"))return [{}];
   if(q.startsWith("SELECT m.legacy_user_id"))return [];
   if(q.startsWith("UPDATE public.slg_app_email_preferences"))return [];
   assert.match(q,/CASE WHEN \$5='preferences' AND NOT \$3 THEN now\(\) ELSE NULL END/);
   assert.match(q,/consent_source=CASE WHEN \$5='preferences' AND \$3 AND \(NOT p.marketing_consent OR NOT p.followups_enabled OR p.unsubscribed_at IS NOT NULL\) THEN 'account_preferences'/);
   assert.equal(p[4],"preferences");
   return [{...optout,marketing_consent:consent,followups_enabled:consent,unsubscribed_at:consent?null:optout.unsubscribed_at}];
  };
  const result=await handleFreeAppPreferences(pref("preferences",consent),pairedId,query);
  assert.equal(result.body.marketingConsent,consent);assert.equal(result.body.unsubscribed,!consent);
 }
});


import {nativeUnsubscribeSql} from "./app-email-unsubscribe.mjs";
test("native bearer endpoint is separately gated and never changes historical rows",async()=>{
 const native={ENABLE_APP_EMAIL_NATIVE_UNSUBSCRIBE:"true"};
 const opts={nativeOnly:true};
 assert.equal((await handleAppEmailUnsubscribe(req(),{},never,opts)).status,503);
 assert.equal((await handleAppEmailUnsubscribe(req(),native,never)).status,503);
 assert.equal((await handleAppEmailUnsubscribe(req(),{...native,STAGING_DATABASE_URL:"test"},never,opts)).status,503);
 assert.equal((await handleAppEmailUnsubscribe(req({token:"bad"}),native,never,opts)).status,422);
 const query=async(q,p)=>{assert.equal(q,nativeUnsubscribeSql);assert.deepEqual(p,[token]);assert.doesNotMatch(q,/UPDATE public\.slg_app_email_/);assert.match(q,/NOT EXISTS\(SELECT 1 FROM public.slg_app_email_preferences/);assert.match(q,/event_type='welcome'/);return [{revoked:true,cancelled:2}]};
 assert.equal((await handleAppEmailUnsubscribe(req(),native,query,opts)).status,200);
 assert.equal((await handleAppEmailUnsubscribe(req(),native,async()=>[{revoked:false,cancelled:0}],opts)).status,404);
});


import {handlePublicCoachVisit,visitReadSql,visitRespondSql} from "./coach-public-visit.mjs";
const visitCapability="a".repeat(64),visitEnv={SLG_APP_AUTH_RUNTIME:"production"};
const visitReq=(body,patch={})=>new Request("https://slg-api.thelaunchera.workers.dev/coach/visit"+(patch.suffix||""),{method:patch.method||"POST",headers:{Origin:patch.origin||"https://gym.thelaunchera.com","Content-Type":"application/json",...patch.headers},...((patch.method||"POST")==="POST"?{body:JSON.stringify(body)}:{})});
test("public RSVP rejects invalid capability, origin, credentials and staging before querying",async()=>{
 const body={action:"get",token:visitCapability};
 for(const [r,e,status] of [[visitReq({...body,token:"bad"}),visitEnv,400],[visitReq({...body,coachId:"other"}),visitEnv,400],[visitReq(body,{origin:"https://other.invalid"}),visitEnv,403],[visitReq(body,{headers:{Cookie:"fixture=1"}}),visitEnv,400],[visitReq(body,{method:"GET"}),visitEnv,405],[visitReq(body,{suffix:"?token=bad"}),visitEnv,400],[visitReq(body),{SLG_APP_AUTH_RUNTIME:"staging"},503]]){
  assert.equal((await handlePublicCoachVisit(r,e,never)).status,status);
 }
});
test("public RSVP exposes only the permitted visit fields, not private SQL data",async()=>{
 const visit={firstName:"Fixture",type:"Training",date:"2027-01-01",startTime:"09:00",minutes:45,status:"Pending"};
 const r=await handlePublicCoachVisit(visitReq({action:"get",token:visitCapability}),visitEnv,async(q,p)=>{assert.equal(q,visitReadSql);assert.deepEqual(p,[visitCapability]);return [{visit:{...visit,coach_id:"private",email:"private@example.invalid"}}]});
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true,visit});assert.equal(r.headers.get("cache-control"),"no-store");
 assert.equal((await handlePublicCoachVisit(visitReq({action:"get",token:visitCapability}),visitEnv,async()=>[{visit:null}])).status,404);
});
test("public RSVP response is restricted to the exact capability and allowed choice",async()=>{
 const r=await handlePublicCoachVisit(visitReq({action:"respond",token:visitCapability,choice:"Confirmed"}),visitEnv,async(q,p)=>{assert.equal(q,visitRespondSql);assert.deepEqual(p,[visitCapability,"Confirmed"]);return [{status:"Confirmed"}]});
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true,status:"Confirmed"});
 assert.equal((await handlePublicCoachVisit(visitReq({action:"respond",token:visitCapability,choice:"anything"}),visitEnv,never)).status,400);
 assert.equal((await handlePublicCoachVisit(visitReq({action:"respond",token:visitCapability,choice:"CannotAttend"}),visitEnv,async()=>{throw Error("private data")})).status,503);
});


import {handleCoachVisitIssue,visitIssueSql} from "./coach-visit-issue.mjs";
import {workoutOwnerSql} from "./coach-workout-route.mjs";
const issueOwner="11111111-1111-4111-8111-111111111111",issueSubject="22222222-2222-4222-8222-222222222222",issueEnv={SLG_APP_AUTH_RUNTIME:"production"};
const issueWorkspace={sessions:[{id:"s1",clientId:"c1",attendance:"Scheduled",date:"2027-01-01",startTime:"09:00"}],clients:[{id:"c1",status:"Active"}]};
const issueReq=(body,origin="https://gym.thelaunchera.com")=>new Request("https://slg-api.thelaunchera.workers.dev/coach/visit/issue",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)});
test("invitation issuance rejects unauthenticated, wrong-owner and ambiguous session requests",async()=>{
 const body={expectedOwnerId:issueOwner,sessionId:"s1"};
 assert.equal((await handleCoachVisitIssue(issueReq(body),issueEnv,{authenticate:async()=>null,query:never})).status,401);
 assert.equal((await handleCoachVisitIssue(issueReq({...body,clientId:"c1"}),issueEnv,{authenticate:async()=>issueSubject,query:never})).status,400);
 assert.equal((await handleCoachVisitIssue(issueReq(body),issueEnv,{authenticate:async()=>issueSubject,query:async()=>[{ownerId:issueSubject,workspace:issueWorkspace}]})).status,403);
 assert.equal((await handleCoachVisitIssue(issueReq(body),issueEnv,{authenticate:async()=>issueSubject,query:async()=>[{ownerId:issueOwner,workspace:{...issueWorkspace,sessions:[...issueWorkspace.sessions,...issueWorkspace.sessions]}}]})).status,404);
});
test("invitation issuance stores only the token hash, revalidates the saved workspace and protects answered invitations",async()=>{
 const calls=[];
 const query=async(q,p)=>{calls.push({q,p});if(q===workoutOwnerSql)return [{ownerId:issueOwner,workspace:issueWorkspace}];assert.equal(q,visitIssueSql);assert.match(q,/status='Pending'/);assert.match(q,/e.workspace=\$3::jsonb/);assert.match(q,/AT TIME ZONE 'America\/New_York' > now\(\)/);return [{saved:1}];};
 const r=await handleCoachVisitIssue(issueReq({expectedOwnerId:issueOwner,sessionId:"s1"}),issueEnv,{authenticate:async()=>issueSubject,query});
 assert.equal(r.status,200);const v=await r.json();assert.equal(v.ownerId,issueOwner);const token=new URL(v.url).searchParams.get("visit");assert.match(token,/^[a-f0-9]{64}$/);
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token))),x=>x.toString(16).padStart(2,"0")).join("");
 assert.deepEqual(calls[1].p,[issueSubject,issueOwner,JSON.stringify(issueWorkspace),"s1","c1","2027-01-01","09:00",hash]);assert.notEqual(hash,token);
});
