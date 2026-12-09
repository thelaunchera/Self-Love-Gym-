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

calls.length=0;
assert.equal((await coachDataAction(sql,A,'visit-issue',{sessionId:'s',coach_id:B}))[0],400);
assert.equal((await coachDataAction(sql,A,'visit-issue',{sessionId:''}))[0],400);
assert.equal(calls.length,0);
for(const owner of [A,B]){
 calls.length=0;
 const mock=async(strings,...args)=>{calls.push({query:strings.join('?'),args});return [{id:'fixture'}]};
 const [status,result]=await coachDataAction(mock,owner,'visit-issue',{sessionId:'fixture-session'});
 assert.equal(status,200);
 assert.match(result.url,/^https:\/\/gym\.thelaunchera\.com\/apps\/self-love-gym\/\?visit=[a-f0-9]{64}$/);
 assert.deepEqual(calls[0].args.slice(0,2),[owner,'fixture-session']);
 assert.match(calls[0].query,/w.user_id=\?::uuid/);
 assert.match(calls[0].query,/extensions.digest\(\?,'sha256'\)/);
 assert.match(calls[0].query,/on conflict\(coach_id,session_id\)/);
}
console.log('Invitation issuance owner scope and token hashing fixtures passed');
