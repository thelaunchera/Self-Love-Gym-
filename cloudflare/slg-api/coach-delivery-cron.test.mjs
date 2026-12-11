import test from "node:test";
import assert from "node:assert/strict";
import {runCoachDelivery,coachDeliveryAuditSql} from "./coach-delivery-cron.mjs";
import {coachDeliveryExpiredSql,coachDeliveryClaimSql,coachDeliveryReadSql,coachDeliveryFinishSql} from "./coach-delivery-store.mjs";
const now=()=>Date.parse("2026-12-14T18:00:00Z"),start="2026-12-11T17:54:45Z";
const env={ENABLE_COACH_EMAIL_DELIVERY:"audit",SLG_APP_AUTH_RUNTIME:"production",COACH_EMAIL_DELIVERY_START_AT:start,COACH_EMAIL_DRAFT_WRITE_START_AT:start};
const live={...env,ENABLE_COACH_EMAIL_DELIVERY:"native-send",COACH_EMAIL_DELIVERY_VERIFIED:"true",COACH_EMAIL_LEGACY_NEW_CLIENT_FROZEN:"true",COACH_EMAIL_LEGACY_CLAIM_ISOLATED:"true",COACH_MAILBOX_WRITERS_ISOLATED:"true",ENABLE_COACH_MAILBOX_REFRESH:"true",COACH_MAILBOX_LIVE_LOOKUP_VERIFIED:"true",RESEND_API_KEY:"synthetic-only",SLG_EMAIL_TOKEN_ENCRYPTION_KEY:"synthetic-key-for-local-tests-only"};
const no=async()=>assert.fail("No access permitted");
test("default disabled and missing runtime, cutoff or release guard never query",async()=>{
 assert.deepEqual(await runCoachDelivery({},no,{now,request:no}),{mode:"disabled"});
 for(const patch of [{SLG_APP_AUTH_RUNTIME:"staging"},{STAGING_DATABASE_URL:"mock"},{COACH_EMAIL_DELIVERY_START_AT:"bad"},{COACH_EMAIL_DELIVERY_START_AT:"2026-12-10T00:00:00Z"}])assert.equal((await runCoachDelivery({...env,...patch},no,{now,request:no})).mode,"blocked");
 for(const k of ["COACH_EMAIL_DELIVERY_VERIFIED","COACH_EMAIL_LEGACY_NEW_CLIENT_FROZEN","COACH_EMAIL_LEGACY_CLAIM_ISOLATED","COACH_MAILBOX_WRITERS_ISOLATED","ENABLE_COACH_MAILBOX_REFRESH","COACH_MAILBOX_LIVE_LOOKUP_VERIFIED","RESEND_API_KEY","SLG_EMAIL_TOKEN_ENCRYPTION_KEY"]){
  assert.equal((await runCoachDelivery({...live,[k]:undefined},no,{now,request:no})).reason,"release_not_verified");
 }
});
test("audit counts only, never claims or requests provider",async()=>{
 const result=await runCoachDelivery(env,async(q,args)=>{assert.equal(q,coachDeliveryAuditSql);assert.deepEqual(args,[start]);assert.doesNotMatch(q,/\b(UPDATE|INSERT|DELETE)\b/i);return [{approved:3,with_mailbox:1}]},{now,request:no});
 assert.deepEqual(result,{mode:"audit",approved:3,withMailbox:1,claimed:0,accepted:0,held:0});
});
test("incomplete coverage blocks without claims; empty queue only reconciles expired native claims",async()=>{
 assert.equal((await runCoachDelivery(live,async(q)=>{assert.equal(q,coachDeliveryAuditSql);return [{approved:1,with_mailbox:0}]},{now,request:no})).reason,"mailbox_coverage_incomplete");
 let calls=0;
 const result=await runCoachDelivery(live,async(q)=>{calls++;if(q===coachDeliveryAuditSql)return [{approved:0,with_mailbox:0}];assert.equal(q,coachDeliveryExpiredSql);return []},{now,request:no});
 assert.equal(calls,2);assert.equal(result.claimed,0);assert.equal(result.accepted,0);
});
test("lost eligibility after claim becomes review hold, never send",async()=>{
 const claim={id:"11111111-1111-4111-8111-111111111111",locked_at:"2026-12-14T17:59:50Z"};
 const calls=[];
 const result=await runCoachDelivery(live,async(q,args)=>{
  calls.push(q);
  if(q===coachDeliveryAuditSql)return [{approved:1,with_mailbox:1}];
  if(q===coachDeliveryExpiredSql)return [];
  if(q===coachDeliveryClaimSql)return [claim];
  if(q===coachDeliveryReadSql)return [];
  assert.equal(q,coachDeliveryFinishSql);assert.deepEqual(args,[start,claim.id,claim.locked_at,"needs_review",null,"claim_no_longer_eligible"]);return [{finished:1,receipts:0}];
 },{now,request:no});
 assert.deepEqual(result,{mode:"native-send",approved:1,withMailbox:1,expired:0,claimed:1,accepted:0,held:1});
 assert.equal(calls.length,5);
});
test("claim failure never falls back to a second sender",async()=>{
 let calls=0;
 await assert.rejects(runCoachDelivery(live,async(q)=>{calls++;if(q===coachDeliveryAuditSql)return [{approved:1,with_mailbox:1}];if(q===coachDeliveryExpiredSql)return [];assert.equal(q,coachDeliveryClaimSql);throw Error("synthetic failure")},{now,request:no}),/synthetic failure/);
 assert.equal(calls,3);
});

const manual={...env,ENABLE_COACH_EMAIL_DELIVERY:"manual-send",COACH_EMAIL_DELIVERY_VERIFIED:"true",COACH_EMAIL_MANUAL_DELIVERY_VERIFIED:"true",COACH_EMAIL_LEGACY_NEW_CLIENT_FROZEN:"true",COACH_EMAIL_LEGACY_CLAIM_ISOLATED:"true",RESEND_API_KEY:"synthetic-only"};
const row={id:"11111111-1111-4111-8111-111111111111",coach_id:"22222222-2222-4222-8222-222222222222",approved_by:"22222222-2222-4222-8222-222222222222",event_type:"new_client",status:"sending",attempt_count:1,approved_at:"2026-12-14T17:59:00Z",locked_at:"2026-12-14T17:59:50Z",sent_at:null,provider_message_id:null,recipient:"client@example.invalid",reply_to:"trainer@independent.example",brand:"QA Coach",subject:"Reviewed follow-up",body:"Reviewed message",locale:"en",client_created_at:"2026-12-12T18:00:00Z"};
test("manual mode requires separate release, verified delivery, legacy isolation and Resend",async()=>{
 for(const k of ["COACH_EMAIL_MANUAL_DELIVERY_VERIFIED","COACH_EMAIL_DELIVERY_VERIFIED","COACH_EMAIL_LEGACY_NEW_CLIENT_FROZEN","COACH_EMAIL_LEGACY_CLAIM_ISOLATED","RESEND_API_KEY"])assert.equal((await runCoachDelivery({...manual,[k]:undefined},no,{now,request:no})).reason,"manual_release_not_verified");
});
test("explicitly approved delivery with independent email and zero mailboxes makes only one Resend call and commits receipt",async()=>{
 let requests=0,reads=0,finishes=0;
 const result=await runCoachDelivery(manual,async(q,args)=>{
  if(q===coachDeliveryAuditSql)return [{approved:1,with_mailbox:0}];
  if(q===coachDeliveryExpiredSql)return [];
  if(q===coachDeliveryClaimSql)return [{id:row.id,locked_at:row.locked_at}];
  if(q===coachDeliveryReadSql){reads++;return [row];}
  assert.equal(q,coachDeliveryFinishSql);finishes++;
  assert.deepEqual(args,[start,row.id,row.locked_at,"accepted","synthetic-manual-receipt","delivery_outcome_unconfirmed"]);
  return [{finished:1,receipts:1}];
 },{now,request:async(url,opts)=>{
  requests++;assert.equal(url,"https://api.resend.com/emails");assert.equal(opts.headers["Idempotency-Key"],"slg-followup-"+row.id);
  const p=JSON.parse(opts.body);assert.equal(p.reply_to,row.reply_to);assert.deepEqual(p.to,[row.recipient]);assert.equal(p.subject,row.subject);assert.equal(p.text,row.body);
  return Response.json({id:"synthetic-manual-receipt"});
 }});
 assert.deepEqual(result,{mode:"manual-send",approved:1,withMailbox:0,expired:0,claimed:1,accepted:1,held:0});assert.equal(requests,1);assert.equal(reads,2);assert.equal(finishes,1);
});
test("manual delivery never sends after missing explicit owner approval or changed content",async()=>{
 for(const patch of [{approved_by:row.id},{approved_at:null},{attempt_count:2},{}]){
  let reads=0;
  const result=await runCoachDelivery(manual,async(q)=>{
   if(q===coachDeliveryAuditSql)return [{approved:1,with_mailbox:0}];
   if(q===coachDeliveryExpiredSql)return [];
   if(q===coachDeliveryClaimSql)return [{id:row.id,locked_at:row.locked_at}];
   if(q===coachDeliveryReadSql)return [{...row,...patch,...(++reads>1?{body:"Changed after approval"}:{})}];
   assert.equal(q,coachDeliveryFinishSql);return [{finished:1,receipts:0}];
  },{now,request:no});
  assert.equal(result.held,1);assert.equal(result.accepted,0);
 }
});
