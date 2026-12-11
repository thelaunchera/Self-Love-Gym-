import test from "node:test";
import assert from "node:assert/strict";
import {prepareCoachNewClientDrafts,coachDraftSnapshotSql,coachDraftPersistSql} from "./coach-email-draft-persistence.mjs";
const ownerId="11111111-1111-4111-8111-111111111111",start="2026-12-11T17:00:00Z";
const row={coach_id:ownerId,email:"coach@example.invalid",metadata_snapshot:JSON.stringify({coach_business_profile:{name:"QA Coach"}}),workspace_snapshot:JSON.stringify({clients:[{id:"test-client",name:"Client",email:"client@example.invalid",status:"active",created_at:"2026-12-12T00:00:00Z"}]}),observed_at:"2026-12-13T00:00:00Z",existing_keys:[],logs:[]};
test("audit reads only and reports counts, never private draft data",async()=>{
 const result=await prepareCoachNewClientDrafts(async(sql,args)=>{assert.equal(sql,coachDraftSnapshotSql);assert.deepEqual(args,[ownerId]);return [row]},{ownerId,start});
 assert.deepEqual(result,{planned:1,inserted:0});
});
test("explicit draft mode uses a single guarded insert with exact snapshots",async()=>{
 let calls=0;
 const result=await prepareCoachNewClientDrafts(async(sql,args)=>{
 if(++calls===1)return [row];
 assert.equal(sql,coachDraftPersistSql);assert.equal(args[0],ownerId);assert.equal(args[1],row.workspace_snapshot);assert.equal(args[2],row.metadata_snapshot);assert.equal(args[4],start);
 const drafts=JSON.parse(args[3]);assert.equal(drafts.length,1);assert.equal(drafts[0].status,"needs_review");assert.equal(drafts[0].event_key,"new_client:test-client");return [{inserted:1}];
 },{ownerId,start,mode:"drafts"});
 assert.equal(calls,2);assert.deepEqual(result,{planned:1,inserted:1});
});
test("ineligible, ambiguous or duplicate snapshots cannot insert",async()=>{
 for(const rows of [[],[{...row,existing_keys:["new_client:test-client"]}]]){
  let calls=0;assert.deepEqual(await prepareCoachNewClientDrafts(async()=>{calls++;return rows},{ownerId,start,mode:"drafts"}),{planned:0,inserted:0});assert.equal(calls,1);
 }
 await assert.rejects(prepareCoachNewClientDrafts(async()=>[row,row],{ownerId,start,mode:"drafts"}),/Ambiguous/);
 await assert.rejects(prepareCoachNewClientDrafts(async()=>{throw Error("must not query")},{ownerId,start,mode:"send"}),/Invalid/);
});
test("a concurrent change returning zero inserts is not reported as saved",async()=>{
 let calls=0;assert.deepEqual(await prepareCoachNewClientDrafts(async()=>++calls===1?[row]:[{inserted:0}],{ownerId,start,mode:"drafts"}),{planned:1,inserted:0});
});
