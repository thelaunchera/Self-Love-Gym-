import test from "node:test";
import assert from "node:assert/strict";
import {runCoachDraftAudit,coachAuditOwnersSql} from "./coach-email-draft-cron.mjs";
import {coachDraftSnapshotSql,coachDraftPersistSql} from "./coach-email-draft-persistence.mjs";
const now=Date.parse("2026-12-13T00:00:00Z"),start="2026-12-11T17:00:00Z";
const env={ENABLE_COACH_EMAIL_DRAFT_CRON:"audit",COACH_EMAIL_DRAFT_START_AT:start};
const owner="11111111-1111-4111-8111-111111111111";
const row={coach_id:owner,email:"coach@example.invalid",metadata_snapshot:JSON.stringify({coach_business_profile:{name:"QA Coach"}}),workspace_snapshot:JSON.stringify({clients:[{id:"test-client",name:"Client",email:"client@example.invalid",status:"active",created_at:"2026-12-12T00:00:00Z"}]}),observed_at:"2026-12-13T00:00:00Z",existing_keys:[],logs:[]};
const never=()=>{throw Error("No DB access allowed")};
test("default disabled, explicit audit only, staging or invalid boundary blocked",async()=>{
 assert.deepEqual(await runCoachDraftAudit({},never,now),{mode:"disabled"});
 for(const mode of ["send","enabled"])assert.deepEqual(await runCoachDraftAudit({...env,ENABLE_COACH_EMAIL_DRAFT_CRON:mode},never,now),{mode:"disabled"});
 for(const patch of [{STAGING_DATABASE_URL:"mock"},{SLG_APP_AUTH_RUNTIME:"staging"},{COACH_EMAIL_DRAFT_START_AT:"bad"},{COACH_EMAIL_DRAFT_START_AT:"2099-01-01T00:00:00Z"}])assert.deepEqual(await runCoachDraftAudit({...env,...patch},never,now),{mode:"blocked"});
});
test("audit queries only eligible owner IDs and snapshots, reports counts only",async()=>{
 const queries=[];
 const result=await runCoachDraftAudit(env,async(q,args)=>{queries.push(q);assert.doesNotMatch(q,/\b(INSERT|UPDATE|DELETE)\b/i);if(q===coachAuditOwnersSql){assert.deepEqual(args,[]);return [{coach_id:owner}]};assert.equal(q,coachDraftSnapshotSql);assert.deepEqual(args,[owner]);return [row]},now);
 assert.deepEqual(result,{mode:"audit",owners:1,planned:1,inserted:0,reviewErrors:0});assert.equal(queries.length,2);assert.ok(!JSON.stringify(result).includes("@"));
});
test("empty owners and excessive/ambiguous owner batches fail closed",async()=>{
 assert.deepEqual(await runCoachDraftAudit(env,async()=>[],now),{mode:"audit",owners:0,planned:0,inserted:0,reviewErrors:0});
 for(const rows of [[{coach_id:"bad"}],[{coach_id:owner},{coach_id:owner}],Array.from({length:51},()=>({coach_id:owner}))]){
 let calls=0;assert.equal((await runCoachDraftAudit(env,async()=>{calls++;return rows},now)).mode,"blocked");assert.equal(calls,1);
 }
});
test("per-owner query failure exposes no customer or error data",async()=>{
 const result=await runCoachDraftAudit(env,async(q)=>{if(q===coachAuditOwnersSql)return [{coach_id:owner}];throw Error("private data");},now);
 assert.deepEqual(result,{mode:"audit",owners:1,planned:0,inserted:0,reviewErrors:1});
});

const draftEnv={...env,ENABLE_COACH_EMAIL_DRAFT_CRON:"drafts",COACH_EMAIL_DRAFT_RUNTIME_VERIFIED:"true",COACH_EMAIL_LEGACY_NEW_CLIENT_FROZEN:"true",COACH_EMAIL_DRAFT_WRITE_START_AT:start};
test("draft generation is blocked until legacy producer freeze and runtime certification",async()=>{
 for(const patch of [{COACH_EMAIL_LEGACY_NEW_CLIENT_FROZEN:undefined},{COACH_EMAIL_DRAFT_RUNTIME_VERIFIED:"false"},{COACH_EMAIL_DRAFT_WRITE_START_AT:"2026-12-10T00:00:00Z"},{COACH_EMAIL_DRAFT_START_AT:undefined}]){
  assert.deepEqual(await runCoachDraftAudit({...draftEnv,...patch},never,now),{mode:"blocked",reason:"cutover_not_verified"});
 }
 for(const patch of [{COACH_EMAIL_DRAFT_WRITE_START_AT:undefined},{COACH_EMAIL_DRAFT_WRITE_START_AT:"2099-01-01T00:00:00Z"},{STAGING_DATABASE_URL:"mock"}])assert.deepEqual(await runCoachDraftAudit({...draftEnv,...patch},never,now),{mode:"blocked"});
});
test("certified drafts mode performs only review-only persistence",async()=>{
 const calls=[];
 const result=await runCoachDraftAudit(draftEnv,async(q,args)=>{
  calls.push(q);
  if(q===coachAuditOwnersSql)return [{coach_id:owner}];
  if(q===coachDraftSnapshotSql)return [row];
  assert.equal(q,coachDraftPersistSql);assert.equal(args[0],owner);assert.equal(args[4],start);
  const drafts=JSON.parse(args[3]);assert.equal(drafts.length,1);assert.equal(drafts[0].status,"needs_review");assert.equal(Object.hasOwn(drafts[0],"approved_at"),false);
  return [{inserted:1}];
 },now);
 assert.deepEqual(result,{mode:"drafts",owners:1,planned:1,inserted:1,reviewErrors:0});assert.equal(calls.length,3);
});
test("clients preceding the write cutover are not replayed",async()=>{
 const result=await runCoachDraftAudit({...draftEnv,COACH_EMAIL_DRAFT_WRITE_START_AT:"2026-12-12T00:00:01Z"},async(q)=>{
  if(q===coachAuditOwnersSql)return [{coach_id:owner}];
  assert.equal(q,coachDraftSnapshotSql);return [row];
 },now);
 assert.deepEqual(result,{mode:"drafts",owners:1,planned:0,inserted:0,reviewErrors:0});
});


import {planCheckinDrafts,runCheckinDrafts,checkinSnapshotSql,checkinPersistSql} from "./coach-email-checkin-drafts.mjs";
const checkinInput={now:"2027-01-04T12:00:00Z",owner:{email:"coach@example.invalid",brand:"QA Coach"},workspace:{clients:[{id:"c1",name:"Client",email:"client@example.invalid",status:"Active",joined:"2026-12-20",locale:"es"}],checkins:[{clientId:"c1",date:"2026-12-28"}]},existingKeys:[],logs:[]};
test("weekly check-ins understand native joined/clientId and title-case status without historical replay",()=>{
 const drafts=planCheckinDrafts(checkinInput);assert.equal(drafts.length,1);assert.equal(drafts[0].event_key,"checkin_reminder:c1:2027-01");assert.equal(drafts[0].locale,"es");
 assert.deepEqual(planCheckinDrafts({...checkinInput,existingKeys:[drafts[0].event_key]}),[]);
 assert.deepEqual(planCheckinDrafts({...checkinInput,now:"2026-12-17T12:00:00Z"}),[]);
 assert.deepEqual(planCheckinDrafts({...checkinInput,workspace:{...checkinInput.workspace,clients:[{...checkinInput.workspace.clients[0],status:"Paused"}]}}),[]);
});
test("check-in audit is read-only, and separately gated writes are review-only",async()=>{
 const row={coach_id:owner,email:checkinInput.owner.email,metadata_snapshot:JSON.stringify({coach_business_profile:{name:"QA Coach"}}),workspace_snapshot:JSON.stringify(checkinInput.workspace),observed_at:checkinInput.now,existing_keys:[],logs:[]};
 const e={SLG_APP_AUTH_RUNTIME:"production",ENABLE_COACH_EMAIL_DRAFT_CRON:"drafts",COACH_EMAIL_DRAFT_RUNTIME_VERIFIED:"true"};
 let calls=0;assert.deepEqual(await runCheckinDrafts(e,async(q)=>{calls++;assert.equal(q,checkinSnapshotSql);return [row]}),{mode:"audit",owners:1,planned:1,inserted:0,reviewErrors:0});assert.equal(calls,1);
 assert.deepEqual(await runCheckinDrafts({...e,ENABLE_COACH_CHECKIN_DRAFTS:"true"},async(q,p)=>{if(q===checkinSnapshotSql)return [row];assert.equal(q,checkinPersistSql);assert.match(q,/'needs_review',0,NULL,NULL/);assert.equal(p[0],owner);assert.equal(JSON.parse(p[3])[0].event_type,"checkin_reminder");return [{inserted:1}]}),{mode:"drafts",owners:1,planned:1,inserted:1,reviewErrors:0});
 assert.deepEqual(await runCheckinDrafts({...e,STAGING_DATABASE_URL:"fixture"},never),{mode:"disabled"});
});


import {sessionStart,planSessionDrafts,runSessionDrafts,sessionSnapshotSql,sessionPersistSql} from "./coach-email-session-drafts.mjs";
const sessionInput={now:"2026-12-31T16:00:00Z",owner:{email:"coach@example.invalid",brand:"QA Coach"},timezone:"America/New_York",workspace:{sessions:[{id:"s1",clientId:"c1",attendance:"Scheduled",date:"2027-01-01",startTime:"09:00"}],clients:[{id:"c1",name:"Fixture",email:"client@example.invalid",status:"Active",locale:"es"}]},existingKeys:[],logs:[],rsvpSessionIds:[]};
test("session reminder uses New York wall time, rejects invalid and ambiguous DST times",()=>{
 assert.equal(sessionStart("2027-01-01","09:00"),Date.parse("2027-01-01T14:00:00Z"));
 assert.equal(sessionStart("2027-07-01","09:00"),Date.parse("2027-07-01T13:00:00Z"));
 assert.ok(Number.isNaN(sessionStart("2027-03-14","02:30")));
 assert.ok(Number.isNaN(sessionStart("2027-11-07","01:30")));
 assert.ok(Number.isNaN(sessionStart("2027-02-30","09:00")));
 const drafts=planSessionDrafts(sessionInput);
 assert.equal(drafts.length,1);assert.equal(drafts[0].event_key,"session_reminder:s1");assert.equal(drafts[0].locale,"es");assert.match(drafts[0].body,/\{\{rsvp_url\}\}/);
 for(const patch of [{timezone:"America/Chicago"},{rsvpSessionIds:["s1"]},{existingKeys:["session_reminder:s1"]},{now:"2026-12-30T00:00:00Z"},{now:"2027-01-01T15:00:00Z"}])assert.deepEqual(planSessionDrafts({...sessionInput,...patch}),[]);
 assert.deepEqual(planSessionDrafts({...sessionInput,workspace:{...sessionInput.workspace,clients:[{...sessionInput.workspace.clients[0],emailConsent:false}]}}),[]);
});
test("session reminder audit does not issue links; gated draft generation persists hashed RSVP and review-only draft",async()=>{
 const row={coach_id:owner,email:sessionInput.owner.email,timezone:sessionInput.timezone,metadata_snapshot:JSON.stringify({coach_business_profile:{name:"QA Coach"}}),workspace_snapshot:JSON.stringify(sessionInput.workspace),observed_at:sessionInput.now,existing_keys:[],logs:[],rsvp_session_ids:[]};
 const e={SLG_APP_AUTH_RUNTIME:"production",ENABLE_COACH_EMAIL_DRAFT_CRON:"drafts",COACH_EMAIL_DRAFT_RUNTIME_VERIFIED:"true"};
 let calls=0;assert.deepEqual(await runSessionDrafts(e,async(q)=>{calls++;assert.equal(q,sessionSnapshotSql);return [row]}),{mode:"audit",owners:1,planned:1,inserted:0,reviewErrors:0});assert.equal(calls,1);
 assert.deepEqual(await runSessionDrafts({...e,ENABLE_COACH_SESSION_DRAFTS:"true"},async(q,p)=>{
  if(q===sessionSnapshotSql)return [row];assert.equal(q,sessionPersistSql);assert.match(q,/ON CONFLICT\(coach_id,session_id\) DO NOTHING/);assert.match(q,/'needs_review',0,NULL,NULL/);
  const d=JSON.parse(p[3])[0],token=d.body.match(/\?visit=([a-f0-9]{64})/)[1],hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token))),b=>b.toString(16).padStart(2,"0")).join("");
  assert.equal(d.token_hash,hash);assert.equal(d.session_id,"s1");assert.equal(d.client_id,"c1");assert.equal(p[0],owner);
  return [{inserted:1}];
 }),{mode:"drafts",owners:1,planned:1,inserted:1,reviewErrors:0});
 assert.deepEqual(await runSessionDrafts({...e,STAGING_DATABASE_URL:"fixture"},never),{mode:"disabled"});
});


import {runInquiryAudit,inquiryAuditSql} from "./coach-email-inquiry-audit.mjs";
test("inquiry followups remain read-only even in drafts mode without inbound verification",async()=>{
 const e={SLG_APP_AUTH_RUNTIME:"production",ENABLE_COACH_EMAIL_DRAFT_CRON:"drafts"};
 assert.deepEqual(await runInquiryAudit(e,async(q,p)=>{assert.equal(q,inquiryAuditSql);assert.deepEqual(p,[]);assert.doesNotMatch(q,/\b(INSERT|UPDATE|DELETE)\b/i);assert.match(q,/last_response_at IS NULL/);return [{candidates:2}]}),{mode:"audit",candidates:2,inserted:0,deliveryBlocked:"inbound_reply_verification_required"});
 assert.deepEqual(await runInquiryAudit({...e,STAGING_DATABASE_URL:"fixture"},never),{mode:"disabled"});
 assert.deepEqual(await runInquiryAudit(e,async()=>[{candidates:null}]),{mode:"blocked"});
});
