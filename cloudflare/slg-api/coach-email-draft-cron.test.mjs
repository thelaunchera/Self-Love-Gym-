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
