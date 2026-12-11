import test from "node:test";
import assert from "node:assert/strict";
import {planCoachNewClientDrafts as plan} from "./coach-email-draft-plan.mjs";
const c={id:"qa-client",name:"QA Client",email:"client@example.invalid",status:"active",locale:"en",created_at:"2026-12-12T00:00:00Z"};
const fixture={now:"2026-12-13T00:00:00Z",start:"2026-12-11T17:00:00Z",coach:{verified:true,activeMembership:true,email:"coach@example.invalid",brand:"QA Coach"},preferences:{new_client_followups:true},workspace:{clients:[c]},existingKeys:[],logs:[]};
test("generates one review-only follow-up at 24 hours with stable legacy key",()=>{
 const rows=plan(fixture);assert.equal(rows.length,1);
 assert.equal(rows[0].event_key,"new_client:qa-client");assert.equal(rows[0].status,"needs_review");assert.equal(rows[0].scheduled_at,"2026-12-13T00:00:00.000Z");assert.equal(rows[0].subject,"A little check-in from QA Coach");assert.match(rows[0].body,/QA Client/);assert.equal(Object.hasOwn(rows[0],"approved_at"),false);
});
test("requires verified active membership and explicit enabled preference",()=>{
 for(const patch of [{coach:{...fixture.coach,verified:false}},{coach:{...fixture.coach,activeMembership:false}},{preferences:{}},{start:null},{now:"2026-12-12T23:59:59Z"}])assert.deepEqual(plan({...fixture,...patch}),[]);
});
test("excludes historical, paused, self, malformed and ambiguous identities",()=>{
 for(const client of [{...c,created_at:"2026-12-10T00:00:00Z"},{...c,status:"paused"},{...c,email:fixture.coach.email},{...c,email:"invalid"},{...c,created_at:"bad"}])assert.deepEqual(plan({...fixture,workspace:{clients:[client]}}),[]);
 assert.deepEqual(plan({...fixture,workspace:{clients:[c,c]}}),[]);
});
test("deduplicates queue and delivery history and excludes prior conversation",()=>{
 for(const patch of [{existingKeys:["new_client:qa-client"]},{logs:[{event_key:"new_client:qa-client",recipient:c.email}]},{logs:[{event_key:"manual",recipient:c.email,sent_at:"2026-12-12T12:00:00Z"}]}])assert.deepEqual(plan({...fixture,...patch}),[]);
});
test("preserves Spanish and custom templates without enabling delivery",()=>{
 const rows=plan({...fixture,workspace:{clients:[{...c,locale:"es"}],emailTemplates:{new_client:{es:{subject:"Hola {{client_name}}",body:"Con cariño, {{coach_name}}"}}}}});
 assert.equal(rows[0].locale,"es");assert.equal(rows[0].subject,"Hola QA Client");assert.equal(rows[0].body,"Con cariño, QA Coach");assert.equal(rows[0].status,"needs_review");
});

test("actual Coach Desk statuses and server timestamps match the planner",()=>{
 for(const status of ["Paused"," PAUSED ","Inactive","Cancelled","Archived"])assert.deepEqual(plan({...fixture,workspace:{clients:[{...c,status}]}}),[]);
 assert.equal(plan({...fixture,workspace:{clients:[{...c,status:"Active"}]}}).length,1);
 const legacy={...c,status:"Active"};delete legacy.created_at;
 assert.deepEqual(plan({...fixture,workspace:{clients:[legacy]}}),[]);
});
