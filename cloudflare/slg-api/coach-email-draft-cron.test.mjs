import test from "node:test";
import assert from "node:assert/strict";
import {runCoachDraftAudit,coachAuditOwnersSql} from "./coach-email-draft-cron.mjs";
import {coachDraftSnapshotSql} from "./coach-email-draft-persistence.mjs";
const now=Date.parse("2026-12-13T00:00:00Z"),start="2026-12-11T17:00:00Z";
const env={ENABLE_COACH_EMAIL_DRAFT_CRON:"audit",COACH_EMAIL_DRAFT_START_AT:start};
const owner="11111111-1111-4111-8111-111111111111";
const row={coach_id:owner,email:"coach@example.invalid",metadata_snapshot:JSON.stringify({coach_business_profile:{name:"QA Coach"}}),workspace_snapshot:JSON.stringify({clients:[{id:"test-client",name:"Client",email:"client@example.invalid",status:"active",created_at:"2026-12-12T00:00:00Z"}]}),observed_at:"2026-12-13T00:00:00Z",existing_keys:[],logs:[]};
const never=()=>{throw Error("No DB access allowed")};
test("default disabled, explicit audit only, staging or invalid boundary blocked",async()=>{
 assert.deepEqual(await runCoachDraftAudit({},never,now),{mode:"disabled"});
 for(const mode of ["drafts","send"])assert.deepEqual(await runCoachDraftAudit({...env,ENABLE_COACH_EMAIL_DRAFT_CRON:mode},never,now),{mode:"disabled"});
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
