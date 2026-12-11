import assert from 'node:assert/strict';
import {cleanProfile,cleanTemplates,coachDataAction} from './coach-data.js';
const A='11111111-1111-4111-8111-111111111111';
const B='22222222-2222-4222-8222-222222222222';
const p={name:'QA business',coachName:'QA Coach',phone:'555 010 1234',brandColor:'#123456',signature:'QA'};
assert.deepEqual(cleanProfile(p),p);
assert.equal(cleanProfile({...p,coach_id:B}),null);
assert.equal(cleanProfile({...p,phone:'bad'}),null);
assert.equal(cleanProfile({...p,brandColor:'javascript:'}),null);
assert.equal(cleanTemplates({unknown:{en:{subject:'x',body:'y'}}}),null);
assert.equal(cleanTemplates({welcome:{fr:{subject:'x',body:'y'}}}),null);
assert.deepEqual(cleanTemplates({welcome:{en:{subject:' x ',body:' y '}}}),{welcome:{en:{subject:'x',body:'y'}}});
const calls=[];
const sql=async(strings,...args)=>{calls.push({query:strings.join('?'),args});return []};
for(const action of ['profile-read','templates-read','email-preferences-read','email-queue-list','payment-list']){
 await coachDataAction(sql,A,action);
}
assert.equal(calls.length,6);
for(const call of calls){assert.deepEqual(call.args,[A]);assert.match(call.query,/where (id|coach_id)=\?::uuid/);}
calls.length=0;
await coachDataAction(sql,B,'profile-write',p);
await coachDataAction(sql,B,'templates-write',{welcome:{es:{subject:'Hola',body:'Texto'}}});
assert.equal(calls.length,2);
for(const call of calls){assert.equal(call.args.at(-1),B);assert.match(call.query,/where id=\?::uuid/);}
calls.length=0;
assert.equal((await coachDataAction(sql,A,'profile-write',{...p,role:'admin'}))[0],400);
for(const action of ['send','create_link','sync','queue-approve'])assert.equal((await coachDataAction(sql,A,action,{}))[0],400);
assert.equal(calls.length,0);
console.log('Coach data scope, validation and no-side-effect gates passed');

calls.length=0;
const draft={id:B,recipient:'qa@example.invalid',subject:'QA',body:'QA only',locale:'en'};
assert.equal((await coachDataAction(sql,A,'email-queue-edit',{...draft,coach_id:B}))[0],400);
assert.equal((await coachDataAction(sql,A,'email-preferences-write',{timezone:'Invalid/Zone'}))[0],400);
assert.equal((await coachDataAction(sql,A,'email-queue-cancel',{id:'bad'}))[0],400);
assert.equal(calls.length,0);
await coachDataAction(sql,A,'email-queue-edit',draft);
await coachDataAction(sql,A,'email-queue-cancel',{id:B});
assert.equal(calls.length,2);
for(const call of calls){assert.match(call.query,/where coach_id=\?::uuid and id=\?::uuid/);assert.deepEqual(call.args.slice(-2),[A,B]);assert.match(call.query,/status in \('pending','needs_review','failed'\)/);}
console.log('Neon email draft controls passed');

calls.length=0;
assert.equal((await coachDataAction(sql,A,'visit-list',{coach_id:B}))[0],400);
assert.equal((await coachDataAction(sql,A,'visit-mark',{sessionId:'s',status:'Attended',coach_id:B}))[0],400);
assert.equal((await coachDataAction(sql,A,'visit-mark',{sessionId:'s',status:'bad'}))[0],400);
assert.equal(calls.length,0);
for(const owner of [A,B]){
 calls.length=0;
 assert.equal((await coachDataAction(sql,owner,'visit-list'))[0],200);
 assert.deepEqual(calls[0].args,[owner]);
 assert.match(calls[0].query,/where coach_id=\?::uuid/);
 assert.ok(!calls[0].query.includes('token_hash'));
 assert.equal((await coachDataAction(sql,owner,'visit-mark',{sessionId:'s',status:'Attended'}))[0],404);
 assert.deepEqual(calls[1].args,['Attended',owner,'s']);
 assert.match(calls[1].query,/where coach_id=\?::uuid and session_id=\?/);
}
console.log('Visit status and attendance owner-scope fixtures passed');

// Stripe metadata reads must be owner scoped and must never assert live connectivity.
for(const owner of [A,B]){
 const queries=[];
 const fake=async(strings,...args)=>{queries.push({query:strings.join('?'),args});return [{stripe_account_id:'acct_qa',livemode:false,connection_status:'connected',last_sync_at:null,api_key_ciphertext:'never_return'}];};
 const [code,result]=await coachDataAction(fake,owner,'payment-status');
 assert.equal(code,200);assert.equal(result.connected,false);assert.equal(result.configured,true);assert.equal(result.readOnly,true);assert.equal(result.webhookUrl,null);
 assert.deepEqual(queries[0].args,[owner]);assert.match(queries[0].query,/where coach_id=\?::uuid/);
 assert.doesNotMatch(queries[0].query,/ciphertext|select \*/i);assert.ok(!JSON.stringify(result).includes('never_return'));
}
assert.equal((await coachDataAction(async()=>[{},{}],A,'payment-status'))[0],503);
console.log('Stripe connection metadata owner-scope fixtures passed');

const approvedDraft={id:B,recipient:'client@example.invalid',subject:'QA',body:'QA only',locale:'en'};
calls.length=0;
assert.equal((await coachDataAction(sql,A,'email-queue-approve',approvedDraft))[0],503);
assert.equal(calls.length,0);
const enabled={approval:{enabled:true}};
for(const patch of [{coach_id:B},{recipient:'Bad'},{recipient:'Client@example.invalid'},{subject:'bad\nheader'},{locale:'fr'},{id:'bad'}]){
 assert.equal((await coachDataAction(sql,A,'email-queue-approve',{...approvedDraft,...patch},enabled))[0],400);
}
assert.equal(calls.length,0);
assert.equal((await coachDataAction(sql,A,'email-queue-approve',approvedDraft,enabled))[0],409);
assert.equal(calls.length,1);
assert.deepEqual(calls[0].args,[A,B,approvedDraft.recipient,approvedDraft.subject,approvedDraft.body,approvedDraft.locale]);
for(const fragment of ["q.coach_id=?::uuid","q.id=?::uuid","q.status='needs_review'","q.event_type='new_client'","q.approved_at IS NULL","q.attempt_count=0","q.provider_message_id IS NULL","q.recipient=? AND q.subject=? AND q.body=? AND q.locale=?","p.new_client_followups=true","s.checkout_verified=true","q.approved_by IS NULL","approved_by=q.coach_id","slg_private.coach_email_deliveries"])assert.ok(calls[0].query.includes(fragment),fragment);
const [code,approvedResult]=await coachDataAction(async()=>[{id:B,status:'pending',approved_at:'2026-12-11T18:00:00Z'}],A,'email-queue-approve',approvedDraft,enabled);
assert.equal(code,200);assert.equal(approvedResult.status,'pending');assert.equal(approvedResult.id,B);
assert.equal((await coachDataAction(async()=>[{id:A,status:'pending',approved_at:'2026-12-11T18:00:00Z'}],A,'email-queue-approve',approvedDraft,enabled))[0],409);
console.log('Review-only approval gate, exact reviewed payload, owner scope and no implicit delivery passed');

const listFixture={id:B,event_type:'new_client',status:'needs_review',attempt_count:0,approved_at:null,approved_by:null,locked_at:null};
for(const [fixture,options,expected] of [[listFixture,{},false],[listFixture,enabled,true],[{...listFixture,status:'failed'},enabled,false],[{...listFixture,event_type:'session_reminder'},enabled,false],[{...listFixture,attempt_count:1},enabled,false],[{...listFixture,locked_at:'locked'},enabled,false],[{...listFixture,approved_at:'approved'},enabled,false]]){
 const [status,result]=await coachDataAction(async()=>[fixture],A,'email-queue-list',undefined,options);
 assert.equal(status,200);assert.equal(result.items[0].approval_available,expected);
}
console.log('Server-only per-draft approval availability passed');

const workout={id:'workout-qa',target:'group'};
const activeClient={id:'active-qa',email:'ACTIVE@example.invalid',status:'Active'};
const pausedClient={id:'paused-qa',email:'paused@example.invalid',status:' Paused '};
const snapshot={workouts:[workout],clients:[activeClient,pausedClient]};
const request={workoutId:'workout-qa'};
for(const invalid of [{...request,coach_id:B},{...request,recipients:['other@example.invalid']},{workoutId:''},{workoutId:' x '}]){
 calls.length=0;
 assert.equal((await coachDataAction(sql,A,'workout-delivery-status',invalid))[0],400);
 assert.equal(calls.length,0);
}
for(const owner of [A,B]){
 for(const receiptStatus of ['sent','pending','failed','unknown']){
  const queries=[];
  const fixture=async(strings,...args)=>{queries.push({query:strings.join('?'),args});return queries.length===1?[{workspace:snapshot}]:[{receipt:{status:receiptStatus,private:'never_return'}}];};
  const [code,result]=await coachDataAction(fixture,owner,'workout-delivery-status',request);
  assert.equal(code,200);
  assert.deepEqual(result,{ok:true,status:receiptStatus});
  assert.deepEqual(queries[0].args,[owner]);
  assert.deepEqual(queries[1].args,[owner,request.workoutId,JSON.stringify(['active@example.invalid'])]);
  assert.match(queries[0].query,/where user_id=\?::uuid/);
  assert.match(queries[1].query,/slg_coach_workout_delivery_status\(\?::uuid,\?,/);
  for(const q of queries)assert.match(q.query,/^select /i);
 }
}
for(const [workspace,expectedCode,expectedStatus] of [
 [{...snapshot,workouts:[]},404,undefined],
 [{...snapshot,workouts:[workout,workout]},409,undefined],
 [{...snapshot,clients:[pausedClient]},200,'unknown'],
 [{...snapshot,clients:[activeClient,activeClient]},200,'unknown'],
 [{...snapshot,workouts:[{...workout,target:'missing'}]},200,'unknown']
]){
 let n=0;
 const [code,result]=await coachDataAction(async()=>{n++;return [{workspace}];},A,'workout-delivery-status',request);
 assert.equal(code,expectedCode);
 assert.equal(result.status,expectedStatus);
 assert.equal(n,1);
}
let receiptQueries=0;
assert.equal((await coachDataAction(async()=>++receiptQueries===1?[{workspace:snapshot}]:[{receipt:{status:'bogus'}}],A,'workout-delivery-status',request))[0],503);
console.log('Workout receipt read: owner scope, historical status, paused clients, ambiguous IDs and no-send contract passed');
