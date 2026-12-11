import test from "node:test";
import assert from "node:assert/strict";
import {deliverCoachClaim,coachResendPayload} from "./coach-resend-delivery.mjs";
const at=Date.parse("2026-12-14T18:00:00Z"),now=()=>at;
const row={id:"11111111-1111-4111-8111-111111111111",coach_id:"22222222-2222-4222-8222-222222222222",approved_by:"22222222-2222-4222-8222-222222222222",event_type:"new_client",status:"sending",attempt_count:1,approved_at:"2026-12-14T17:59:00Z",locked_at:"2026-12-14T17:59:50Z",sent_at:null,provider_message_id:null,recipient:"client@example.invalid",reply_to:"coach@example.invalid",brand:"QA Coach",subject:"Your check-in",body:"Hello <client> & welcome",locale:"en",client_created_at:"2026-12-12T18:00:00Z"};
const env={ENABLE_COACH_EMAIL_DELIVERY:"native-send",COACH_EMAIL_DELIVERY_VERIFIED:"true",COACH_EMAIL_LEGACY_NEW_CLIENT_FROZEN:"true",COACH_EMAIL_DELIVERY_START_AT:"2026-12-11T17:54:45Z",RESEND_API_KEY:"synthetic-only"};
const evidence={complete:true,hasReply:false,coachId:row.coach_id,recipient:row.recipient,since:row.client_created_at,checkedAt:"2026-12-14T17:59:55Z"};
const never=async()=>{assert.fail("No provider call permitted")};
const deps={now,verifyInbound:async()=>evidence,revalidate:async()=>true,send:never};
test("default disabled and production release guards prevent provider access",async()=>{
 for(const patch of [{ENABLE_COACH_EMAIL_DELIVERY:undefined},{COACH_EMAIL_DELIVERY_VERIFIED:"false"},{COACH_EMAIL_LEGACY_NEW_CLIENT_FROZEN:"false"},{STAGING_DATABASE_URL:"mock"},{SLG_APP_AUTH_RUNTIME:"staging"}])assert.deepEqual(await deliverCoachClaim({...env,...patch},row,deps),{state:"blocked"});
});
test("claim must be new, approved, owner-bound, fresh, and unattempted beyond current claim",async()=>{
 for(const patch of [{event_type:"inquiry"},{status:"pending"},{approved_by:row.id},{attempt_count:2},{provider_message_id:"prior"},{recipient:row.reply_to},{subject:"bad\nheader"},{brand:"bad <sender>"},{client_created_at:"2026-12-10T18:00:00Z"},{locked_at:"2026-12-14T17:57:00Z"}])assert.equal((await deliverCoachClaim(env,{...row,...patch},deps)).state,"needs_review");
});
test("absent, stale, partial, mismatched or positive inbound evidence never sends",async()=>{
 for(const patch of [{complete:false},{hasReply:true},{hasReply:undefined},{coachId:row.id},{recipient:"other@example.invalid"},{since:"2026-12-12T19:00:00Z"},{checkedAt:"2026-12-14T17:58:00Z"},{checkedAt:"2026-12-14T18:01:00Z"}])assert.equal((await deliverCoachClaim(env,row,{...deps,verifyInbound:async()=>({...evidence,...patch})})).reason,"inbound_reply_not_cleared");
 assert.equal((await deliverCoachClaim(env,row,{...deps,verifyInbound:undefined})).reason,"delivery_preflight_unavailable");
 assert.equal((await deliverCoachClaim(env,row,{...deps,revalidate:async()=>false})).reason,"claim_no_longer_eligible");
});
test("verified synthetic claim makes exactly one provider request with stable idempotency and coach reply address",async()=>{
 let calls=0;
 const result=await deliverCoachClaim(env,row,{...deps,send:async(url,request)=>{
  calls++;assert.equal(url,"https://api.resend.com/emails");assert.equal(request.redirect,"manual");assert.equal(request.headers["Idempotency-Key"],"slg-followup-"+row.id);
  const p=JSON.parse(request.body);assert.equal(p.from,"QA Coach <hello@thelaunchera.com>");assert.deepEqual(p.to,[row.recipient]);assert.equal(p.reply_to,row.reply_to);assert.equal(p.subject,row.subject);assert.equal(p.text,row.body);assert.ok(p.html.includes("Hello &lt;client&gt; &amp; welcome"));return Response.json({id:"synthetic-receipt"});
 }});
 assert.equal(calls,1);assert.deepEqual(result,{state:"accepted",providerMessageId:"synthetic-receipt"});
 assert.throws(()=>coachResendPayload({...row,brand:"bad\nname"}));
});
test("provider rejection, ambiguous acceptance or exceptions are held without retry",async()=>{
 for(const response of [()=>Response.json({error:"sensitive upstream detail"},{status:429}),()=>Response.json({}),()=>{throw Error("network failure")}]){
  let calls=0;const result=await deliverCoachClaim(env,row,{...deps,send:async()=>{calls++;return response()}});
  assert.equal(calls,1);assert.equal(result.state,"needs_review");assert.ok(!JSON.stringify(result).includes("sensitive"));
 }
});
