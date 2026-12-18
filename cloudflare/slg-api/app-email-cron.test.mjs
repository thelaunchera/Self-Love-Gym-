import test from "node:test";
import assert from "node:assert/strict";
import { runAppEmailCron } from "./app-email-cron.mjs";
const never=async()=>{throw Error("Unexpected database/provider call");};
const ready={ENABLE_APP_EMAIL_CRON:"send",APP_EMAIL_LEGACY_RETIRED:"true",APP_EMAIL_NEON_UNSUBSCRIBE_VERIFIED:"true",RESEND_API_KEY:"synthetic-only"};
const id="11111111-1111-4111-8111-111111111111";
const candidate={id,app_id:"better-eating",event_type:"followup_day_2",recipient_email:"qa@example.invalid",idempotency_key:"synthetic-legacy-key",locale:"en",unsubscribe_token:"22222222-2222-4222-8222-222222222222",name:"Better Eating"};
test("disabled, cutover blocked and audit are no-send",async()=>{
 assert.deepEqual(await runAppEmailCron({},never,never),{mode:"disabled"});
 for(const key of ["APP_EMAIL_LEGACY_RETIRED","APP_EMAIL_NEON_UNSUBSCRIBE_VERIFIED","RESEND_API_KEY"])assert.equal((await runAppEmailCron({...ready,[key]:""},never,never)).mode,"blocked");
 assert.equal((await runAppEmailCron({ENABLE_APP_EMAIL_CRON:"audit"},async(q)=>{assert.match(q,/SELECT count/);assert.match(q,/np.marketing_consent/);assert.match(q,/mapping_status='verified'/);assert.match(q,/recipient_email/);assert.match(q,/provider_message_id IS NULL/);assert.doesNotMatch(q,/UPDATE|INSERT|DELETE/);return [{eligible:1}]},never)).sent,0);
 await assert.rejects(runAppEmailCron({...ready,STAGING_DATABASE_URL:"synthetic"},never,never),/isolation/);
});
function fixture(row=candidate,providerStatus=202){
 let claimed=false,records=[],calls=0;
 const query=async(q,p)=>{
  if(q.includes("WITH eligible AS")){
   assert.match(q,/r.state='approved'/);assert.match(q,/attempt_count=0/);assert.match(q,/SKIP LOCKED/);assert.match(q,/np.unsubscribed_at IS NULL/);
   if(claimed)return [];claimed=true;return [{id}];
  }
  if(q.startsWith("SELECT e.id,e.app_id")){assert.deepEqual(p,[id]);assert.match(q,/r.state='claimed'/);return row?[row]:[];}
  if(q.startsWith("WITH finished")){records.push(p);return [{id}];}
  throw Error("Unexpected query");
 };
 const send=async(url,opt)=>{calls++;assert.equal(url,"https://api.resend.com/emails");assert.equal(opt.redirect,"manual");assert.equal(opt.headers["Idempotency-Key"],candidate.idempotency_key);const m=JSON.parse(opt.body);assert.deepEqual(m.to,[candidate.recipient_email]);assert.match(m.html,/gym.thelaunchera.com\/eating\//);assert.match(m.headers["List-Unsubscribe"],/email-preferences/);return Response.json(providerStatus===202?{id:"synthetic-receipt"}:{error:"provider failure"},{status:providerStatus});};
 return {query,send,records,calls:()=>calls};
}
test("only released pristine events, verified consent, receipt recorded once",async()=>{const f=fixture();const result=await runAppEmailCron(ready,f.query,f.send);assert.equal(result.accepted,1);assert.deepEqual(f.records,[[id,"accepted","synthetic-receipt"]]);assert.equal((await runAppEmailCron(ready,f.query,f.send)).claimed,0);assert.equal(f.calls(),1)});
test("saved Studio-wide design brands app email without changing recipient or unsubscribe",async()=>{
 const f=fixture();
 const design={background:"#101820",card:"#ffffff",accent:"#f2d85b",text:"#191919",button:"#f2d85b",
  logo_asset_id:"11111111-1111-4111-8111-111111111111",
  hero_asset_id:"22222222-2222-4222-8222-222222222222",logo_visible:true,hero_visible:true};
 const query=async(q,p)=>q.startsWith("SELECT settings FROM slg_private.studio_email_branding")?[{settings:design}]:f.query(q,p);
 const send=async(url,options)=>{
  const mail=JSON.parse(options.body);
  assert.match(mail.html,/#101820/);
  assert.match(mail.html,/studio\/email\/asset\/11111111-1111-4111-8111-111111111111/);
  assert.match(mail.html,/studio\/email\/asset\/22222222-2222-4222-8222-222222222222/);
  assert.match(mail.html,/email-preferences\//);
  return f.send(url,options);
 };
 assert.equal((await runAppEmailCron(ready,query,send)).accepted,1);
 assert.equal(f.calls(),1);
});
test("revoked consent after claim cancels without outbound call",async()=>{const f=fixture(null);assert.equal((await runAppEmailCron(ready,f.query,never)).cancelled,1);assert.deepEqual(f.records,[[id,"cancelled",null]])});
test("ambiguous provider response requires review, never retried",async()=>{const f=fixture(candidate,502);assert.equal((await runAppEmailCron(ready,f.query,f.send)).needsReview,1);assert.equal((await runAppEmailCron(ready,f.query,f.send)).claimed,0);assert.deepEqual(f.records,[[id,"needs_review",null]]);assert.equal(f.calls(),1)});


import {nativeStart,nativeRegisterSql,nativeAuditSql,nativeClaimSql,nativeReadSql,nativeFinishSql} from "./native-app-email.mjs";
import {handleFreeAppPreferences} from "./free-app-preferences.mjs";
const start="2020-01-01T00:00:00Z";
const nativeEnv={...ready,ENABLE_APP_EMAIL_UNSUBSCRIBE:"true",APP_EMAIL_NATIVE_START_AT:start};
const nativeId="33333333-3333-4333-8333-333333333333";
test("native generation requires explicit verified production cutover",()=>{
 assert.equal(nativeStart(nativeEnv),start);
 for(const key of ["APP_EMAIL_LEGACY_RETIRED","APP_EMAIL_NEON_UNSUBSCRIBE_VERIFIED","ENABLE_APP_EMAIL_UNSUBSCRIBE","APP_EMAIL_NATIVE_START_AT"])assert.equal(nativeStart({...nativeEnv,[key]:""}),null);
 assert.equal(nativeStart({...nativeEnv,APP_EMAIL_NATIVE_START_AT:"2999-01-01T00:00:00Z"}),null);
 assert.equal(nativeStart({...nativeEnv,STAGING_DATABASE_URL:"mock"}),null);
 assert.equal(nativeStart({...nativeEnv,SLG_APP_AUTH_RUNTIME:"staging"}),null);
});
test("new verified registration invokes a single atomic preference and outbox statement",async()=>{
 for(const app of ["better-eating","self-love-gym-free"])for(const consent of [false,true]){
  const calls=[];
  const req=new Request("https://gym.thelaunchera.com/apps/preferences",{method:"POST",body:JSON.stringify({appId:app,action:"register",locale:"es",marketingConsent:consent})});
  const query=async(q,p)=>{
   calls.push(q);
   if(q.startsWith("SELECT id FROM public.slg_product_settings"))return [{}];
   if(q.startsWith("SELECT m.legacy_user_id"))return [];
   assert.equal(q,nativeRegisterSql);
   assert.deepEqual(p,[nativeId,app,consent,"es","register",start,"2026-12-09"]);
   return [{marketing_consent:consent,followups_enabled:consent,locale:"es"}];
  };
  const result=await handleFreeAppPreferences(req,nativeId,query,{nativeStart:start,pairedCutover:true});
  assert.equal(result.status,200);assert.equal(result.body.marketingConsent,consent);assert.equal(calls.length,3);
 }
 assert.match(nativeRegisterSql,/u\."createdAt">=\$6::timestamptz/);
 assert.match(nativeRegisterSql,/NOT EXISTS\(SELECT 1 FROM auth.users/);
 assert.match(nativeRegisterSql,/NOT EXISTS\(SELECT 1 FROM slg_private.auth_identity_map/);
 assert.match(nativeRegisterSql,/interval '2 days'/);
 assert.match(nativeRegisterSql,/interval '7 days'/);
 assert.match(nativeRegisterSql,/ON CONFLICT \(neon_user_id,app_id,event_type\) DO NOTHING/);
 assert.match(nativeRegisterSql,/WHEN \$5='preferences' THEN \$3 ELSE p.marketing_consent/);
 assert.match(nativeRegisterSql,/p.unsubscribed_at IS NULL/);
 assert.match(nativeRegisterSql,/status='cancelled'/);
 assert.doesNotMatch(nativeRegisterSql,/INSERT INTO slg_private.app_email_release/);
});
function nativeFixture(row,providerStatus=202){
 let claimed=false,records=[],calls=0;
 const query=async(q,p)=>{
  if(q===nativeClaimSql){assert.deepEqual(p,[start]);if(claimed)return [];claimed=true;return [{id:nativeId}];}
  if(q===nativeReadSql){assert.deepEqual(p,[start,nativeId]);return row?[row]:[];}
  if(q===nativeFinishSql){records.push(p);return [{id:nativeId}];}
  if(q.includes("WITH eligible AS"))return [];
  throw Error("Unexpected query");
 };
 const send=async(url,opt)=>{
  calls++;assert.equal(url,"https://api.resend.com/emails");assert.equal(opt.headers["Idempotency-Key"],row.idempotency_key);
  const mail=JSON.parse(opt.body);
  assert.deepEqual(mail.to,[row.recipient_email]);
  assert.match(mail.html,/email-preferences/);
  assert.match(mail.html,/src="https:\/\/gym\.thelaunchera\.com\/self-love-gym\/photos\/0A23A1F3-5229-43C2-AECF-26A5D28A9E3F\.png" alt="Self Love Gym" width="72" height="72"/);
  assert.doesNotMatch(mail.html,/self-love-gym-logo\.png/);
  assert.match(mail.html,/<table role="presentation"/);
  assert.ok(mail.subject.length>0);
  return Response.json(providerStatus===202?{id:"native-synthetic-receipt"}:{error:"provider failure"},{status:providerStatus});
 };
 return {query,send,records,calls:()=>calls};
}
test("native welcome and followup delivery share existing sender, preserve receipt and never duplicate",async()=>{
 for(const app of ["better-eating","self-love-gym-free"])for(const type of ["welcome","followup_day_2","followup_day_7"])for(const locale of ["en","es"]){
  const f=nativeFixture({...candidate,id:nativeId,app_id:app,event_type:type,locale,idempotency_key:"native-test-"+app+"-"+type+"-"+locale});
  assert.equal((await runAppEmailCron(nativeEnv,f.query,f.send)).native.accepted,1);
  assert.equal((await runAppEmailCron(nativeEnv,f.query,f.send)).native.claimed,0);
  assert.equal(f.calls(),1);assert.deepEqual(f.records,[[nativeId,"accepted","native-synthetic-receipt"]]);
 }
 assert.match(nativeClaimSql,/SKIP LOCKED/);
 assert.match(nativeReadSql,/w.status='sent'/);
 assert.match(nativeReadSql,/p.unsubscribed_at IS NULL/);
});
test("native revoked eligibility or uncertain provider never causes automatic re-send",async()=>{
 const revoked=nativeFixture(null);
 assert.equal((await runAppEmailCron(nativeEnv,revoked.query,never)).native.cancelled,1);
 assert.equal(revoked.calls(),0);
 const uncertain=nativeFixture({...candidate,id:nativeId,idempotency_key:"native-test"},502);
 assert.equal((await runAppEmailCron(nativeEnv,uncertain.query,uncertain.send)).native.needsReview,1);
 assert.equal((await runAppEmailCron(nativeEnv,uncertain.query,uncertain.send)).native.claimed,0);
 assert.deepEqual(uncertain.records,[[nativeId,"needs_review",null]]);
 assert.equal(uncertain.calls(),1);
});
test("native audit is read only",async()=>{
 const x=await runAppEmailCron({...nativeEnv,ENABLE_APP_EMAIL_CRON:"audit"},async(q)=>{
  assert.doesNotMatch(q,/UPDATE|INSERT|DELETE/);return [{eligible:q===nativeAuditSql?2:1}];
 },never);
 assert.equal(x.nativeEligible,2);assert.equal(x.sent,0);
});


const isolatedEnv={ENABLE_APP_EMAIL_CRON:"native-send",APP_EMAIL_NATIVE_ISOLATION_VERIFIED:"true",APP_EMAIL_NATIVE_UNSUBSCRIBE_VERIFIED:"true",ENABLE_APP_EMAIL_NATIVE_UNSUBSCRIBE:"true",APP_EMAIL_NATIVE_START_AT:start,RESEND_API_KEY:"synthetic-only"};
test("native-only send requires independent certification and never touches historical queue",async()=>{
 for(const key of Object.keys(isolatedEnv).filter(k=>k!=="ENABLE_APP_EMAIL_CRON"))assert.equal((await runAppEmailCron({...isolatedEnv,[key]:""},never,never)).mode,"blocked");
 assert.equal(nativeStart(isolatedEnv),start);
 const f=nativeFixture({...candidate,id:nativeId,idempotency_key:"native-isolated-test",event_type:"welcome"});
 const query=async(q,p)=>{assert.ok([nativeClaimSql,nativeReadSql,nativeFinishSql].includes(q),"Historical queue must not be queried");return f.query(q,p)};
 const send=async(url,options)=>{const body=JSON.parse(options.body);assert.match(body.html,/email-preferences\/native\/\?token=/);assert.match(body.headers["List-Unsubscribe"],/email-preferences\/native\/\?token=/);return f.send(url,options)};
 const result=await runAppEmailCron(isolatedEnv,query,send);
 assert.equal(result.mode,"native-send");assert.equal(result.native.accepted,1);
 assert.equal((await runAppEmailCron(isolatedEnv,query,send)).native.claimed,0);
});


import {runCheckoutArchive} from "./checkout-archive-cron.mjs";
test("checkout archive uses New York local day in winter and summer with an idempotent verified-only insert",async()=>{
 for(const [stamp,expected] of [["2026-12-18T05:06:00Z","2026-12-18"],["2026-07-18T04:06:00Z","2026-07-18"]]){
  let calls=0;
  const result=await runCheckoutArchive({cron:"*/2 * * * *",scheduledTime:Date.parse(stamp)},{},async(q,p)=>{
   calls++;assert.deepEqual(p,[expected]);assert.match(q,/checkout_verified=true/);
   assert.match(q,/ON CONFLICT \(stripe_subscription_id\) DO NOTHING/);
   assert.match(q,/\$1::date-1/);return [{archived_count:0}];
  });assert.equal(calls,1);assert.deepEqual(result,{mode:"completed",archived_count:0});
 }
});
test("checkout archive skips staging, invalid clocks and unrelated schedules without writes",async()=>{
 const stamp=Date.parse("2026-12-18T05:06:00Z"),controller={cron:"*/2 * * * *",scheduledTime:stamp};
 const never=async()=>{throw Error("unexpected query")};
 for(const [c,e] of [[controller,{STAGING_DATABASE_URL:"fixture"}],[controller,{SLG_APP_AUTH_RUNTIME:"staging"}],[{...controller,scheduledTime:NaN},{}],[{...controller,scheduledTime:Date.parse("2026-12-18T05:20:00Z")},{}],[{...controller,cron:"0 0 * * *"},{}]]){
  assert.deepEqual(await runCheckoutArchive(c,e,never),{mode:"skipped"});
 }
});
