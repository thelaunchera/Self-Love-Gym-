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
test("revoked consent after claim cancels without outbound call",async()=>{const f=fixture(null);assert.equal((await runAppEmailCron(ready,f.query,never)).cancelled,1);assert.deepEqual(f.records,[[id,"cancelled",null]])});
test("ambiguous provider response requires review, never retried",async()=>{const f=fixture(candidate,502);assert.equal((await runAppEmailCron(ready,f.query,f.send)).needsReview,1);assert.equal((await runAppEmailCron(ready,f.query,f.send)).claimed,0);assert.deepEqual(f.records,[[id,"needs_review",null]]);assert.equal(f.calls(),1)});
