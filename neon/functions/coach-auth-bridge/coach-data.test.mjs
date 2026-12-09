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

const {publicVisitAction}=await import('./public-visit.js');
const capability='a'.repeat(64);
const observed=[];
const fakeVisit={firstName:'Fixture',type:'Training',date:'2027-01-01',startTime:'09:00',minutes:45,status:'Pending',privateField:'not-for-client'};
const visitSql=async(strings,...args)=>{observed.push({query:strings.join('?'),args});return strings.join('').includes('get_coach_visit')?[{visit:fakeVisit}]:[{status:'Confirmed'}]};
assert.equal((await publicVisitAction(visitSql,{action:'get',token:'bad'}))[0],400);
assert.equal((await publicVisitAction(visitSql,{action:'respond',token:capability,choice:'invalid'}))[0],400);
assert.equal((await publicVisitAction(visitSql,{action:'get',token:capability,coach_id:B}))[0],400);
assert.equal(observed.length,0);
const [visitStatus,visitResult]=await publicVisitAction(visitSql,{action:'get',token:capability});
assert.equal(visitStatus,200);
assert.equal(visitResult.visit.privateField,undefined);
assert.deepEqual(observed[0].args,[capability]);
assert.equal((await publicVisitAction(visitSql,{action:'respond',token:capability,choice:'Confirmed'}))[0],200);
assert.deepEqual(observed[1].args,[capability,'Confirmed']);
assert.equal((await publicVisitAction(async()=>[{visit:null}],{action:'get',token:capability}))[0],404);
assert.equal((await publicVisitAction(async()=>{throw Object.assign(Error('expired'),{code:'P0001'});},{action:'respond',token:capability,choice:'CannotAttend'}))[0],404);
console.log('Public invitation capability validation and response fixtures passed');

calls.length=0;
assert.equal((await coachDataAction(sql,A,'email-queue-approve',{id:B,coach_id:B}))[0],400);
assert.equal((await coachDataAction(sql,A,'email-queue-approve',{id:'invalid'}))[0],400);
assert.equal(calls.length,0);
assert.equal((await coachDataAction(sql,A,'email-queue-approve',{id:B}))[0],409);
assert.deepEqual(calls[0].args,[A,A,B]);
assert.ok(calls[0].query.includes('q.coach_id=u.id'));
assert.ok(calls[0].query.includes('q.sent_at is null and q.provider_message_id is null'));
assert.ok(calls[0].query.includes('lower(btrim(q.recipient))<>lower(btrim(u.email))'));
const approved=await coachDataAction(async()=>[{id:B,approved_at:'2026-12-09T00:00:00Z'}],A,'email-queue-approve',{id:B});
assert.equal(approved[0],200);
assert.equal(approved[1].id,B);
assert.equal(approved[1].sent,undefined);
console.log('Email approval scope and delivery separation fixtures passed');

const {claimApprovedEmails,recordAcceptedEmail,holdEmailForReview}=await import('./email-queue-worker.js');
calls.length=0;
await assert.rejects(()=>claimApprovedEmails(sql,26),/invalid_limit/);
assert.equal(calls.length,0);
await claimApprovedEmails(sql,10);
assert.equal(calls.length,2);
assert.ok(calls[0].query.includes("status='needs_review'"));
assert.ok(calls[1].query.includes('for update skip locked'));
assert.ok(calls[1].query.includes('q.approved_by=q.coach_id'));
assert.ok(calls[1].query.includes('q.provider_message_id is null'));
assert.deepEqual(calls[1].args,[10]);
const item={id:B,coach_id:A,lock_token:'2026-12-09T00:00:00Z'};
calls.length=0;
await assert.rejects(()=>recordAcceptedEmail(sql,item,'fixture-provider-id'),/receipt_requires_reconciliation/);
assert.equal(calls.length,1);
assert.ok(calls[0].query.includes('with accepted as'));
assert.ok(calls[0].query.includes('insert into public.coach_email_log'));
assert.deepEqual(calls[0].args,['fixture-provider-id',B,A,item.lock_token]);
calls.length=0;
await holdEmailForReview(sql,item);
assert.deepEqual(calls[0].args,[B,A,item.lock_token]);
console.log('Neon queue lock, approval and atomic receipt fixtures passed');

const {authorizeAutomation}=await import('./automation-auth.js');
const fixtureSecret='a'.repeat(64);
const serverRequest=(headers={},method='POST')=>new Request('https://example.invalid/automation/email/readiness',{method,headers});
assert.equal(await authorizeAutomation(serverRequest({'x-slg-automation-token':fixtureSecret}),fixtureSecret),true);
assert.equal(await authorizeAutomation(serverRequest({'x-slg-automation-token':'b'.repeat(64)}),fixtureSecret),false);
assert.equal(await authorizeAutomation(serverRequest(),fixtureSecret),false);
assert.equal(await authorizeAutomation(serverRequest({'x-slg-automation-token':fixtureSecret}),''),false);
for(const headers of [{origin:'https://gym.thelaunchera.com'},{cookie:'fixture=1'},{authorization:'Bearer fixture'}]){
 assert.equal(await authorizeAutomation(serverRequest({...headers,'x-slg-automation-token':fixtureSecret}),fixtureSecret),false);
}
assert.equal(await authorizeAutomation(serverRequest({'x-slg-automation-token':fixtureSecret},'GET'),fixtureSecret),false);
console.log('Automation authentication fixtures passed; no database or provider requests');

const {sendApprovedEmail}=await import('./resend-transport.js');
const transportCalls=[];
const providerMock=async(url,init)=>{transportCalls.push({url,init});return new Response(JSON.stringify({id:'fixture-receipt'}),{status:200});};
const message={item:{id:B,event_type:'session_reminder',recipient:'client@example.invalid',subject:'Reminder',body:'Fixture only'},brand:'Fixture Coach',replyTo:'coach@example.invalid',html:'<p>Fixture</p>',apiKey:'fixture-not-a-real-key',transport:providerMock};
assert.deepEqual(await sendApprovedEmail(message),{id:'fixture-receipt'});
assert.equal(transportCalls[0].url,'https://api.resend.com/emails');
assert.equal(transportCalls[0].init.headers['Idempotency-Key'],'slg-followup-'+B);
assert.equal(transportCalls[0].init.redirect,'error');
assert.equal(transportCalls[0].init.credentials,'omit');
assert.deepEqual(JSON.parse(transportCalls[0].init.body),{from:'Fixture Coach <hello@thelaunchera.com>',to:['client@example.invalid'],reply_to:'coach@example.invalid',subject:'Reminder',text:'Fixture only',html:'<p>Fixture</p>'});
for(const patch of [{apiKey:''},{replyTo:'client@example.invalid'},{item:{...message.item,event_type:'inquiry'}},{item:{...message.item,subject:'bad\nheader'}},{brand:''}]){
 await assert.rejects(()=>sendApprovedEmail({...message,...patch}));
}
assert.equal(transportCalls.length,1);
for(const response of [new Response('{}',{status:200}),new Response('{}',{status:429}),new Response('{}',{status:500})]){
 await assert.rejects(()=>sendApprovedEmail({...message,transport:async()=>response}),/provider_acceptance_unconfirmed/);
}
let networkAttempts=0;
await assert.rejects(()=>sendApprovedEmail({...message,transport:async()=>{networkAttempts++;throw Error('network unavailable');}}),/network unavailable/);
assert.equal(networkAttempts,1);
console.log('Resend mocked transport: sender, idempotency, rejection and ambiguous delivery guards passed');

const {renderCoachEmail}=await import('./email-renderer.js');
const {processApprovedEmails}=await import('./email-processor.js');
const {eligibleEmail}=await import('./email-eligibility.js');
const qaNow=Date.parse('2026-12-09T15:00:00Z');
const qaItem={id:B,coach_id:A,lock_token:'2026-12-09T15:00:00Z',event_type:'session_reminder',event_key:'session_reminder:s1',recipient:'client@example.invalid',subject:'Reminder',body:'Fixture <script>\n\nhttps://gym.thelaunchera.com/apps/self-love-gym/?visit='+'a'.repeat(64),locale:'es'};
const qaTarget={confirmed:true,active_membership:true,brand:'Fixture & Coach',email:'coach@example.invalid',preferences:{session_reminders:true,timezone:'America/New_York'},workspace:{clients:[{id:'c1',email:qaItem.recipient,status:'active',emailConsent:true,emailConsentAddress:qaItem.recipient,emailConsentAt:'2026-12-08T15:00:00Z'}],sessions:[{id:'s1',client_id:'c1',date:'2026-12-09',time:'12:00',status:'scheduled'}]}};
assert.equal(eligibleEmail(qaItem,qaTarget,qaNow),true);
assert.equal(eligibleEmail(qaItem,{...qaTarget,active_membership:false},qaNow),false);
assert.equal(eligibleEmail(qaItem,{...qaTarget,already_sent:true},qaNow),false);
assert.equal(eligibleEmail(qaItem,{...qaTarget,preferences:{session_reminders:false}},qaNow),false);
assert.equal(eligibleEmail(qaItem,{...qaTarget,workspace:{...qaTarget.workspace,clients:[{...qaTarget.workspace.clients[0],email_consent:false}]}},qaNow),false);
const renderedFixture=renderCoachEmail(qaItem,qaTarget);
assert.ok(renderedFixture.includes('CONFIRMAR ASISTENCIA'));
assert.ok(renderedFixture.includes('Fixture &amp; Coach'));
assert.ok(renderedFixture.includes('&lt;script&gt;'));
assert.ok(!renderedFixture.includes('<script>'));
assert.ok(renderCoachEmail({...qaItem,locale:'en'},qaTarget).includes('CONFIRM RSVP'));
const neverCall=async()=>{throw Error('unexpected side effect');};
assert.deepEqual(await processApprovedEmails({sql:neverCall,transport:neverCall}),{ok:false,deliveryEnabled:false});
await assert.rejects(()=>processApprovedEmails({sql:neverCall,apiKey:'fixture',deliveryEnabled:true,render:renderCoachEmail,transport:neverCall}),/delivery_not_configured/);
console.log('Eligibility, original bilingual renderer, and disabled processor guards passed');

const {hasReminderConsent}=await import('./email-eligibility.js');
const allowedClient=qaTarget.workspace.clients[0];
assert.equal(hasReminderConsent(allowedClient,qaItem.recipient,qaNow),true);
for(const patch of [{emailConsent:undefined},{emailConsent:false},{emailConsentAt:undefined},{emailConsentAt:'2027-01-01T00:00:00Z'},{emailConsentAddress:'other@example.invalid'},{email:'other@example.invalid'},{unsubscribed:true},{email_consent:false}]){
 assert.equal(hasReminderConsent({...allowedClient,...patch},qaItem.recipient,qaNow),false);
 assert.equal(eligibleEmail(qaItem,{...qaTarget,workspace:{...qaTarget.workspace,clients:[{...allowedClient,...patch}]}},qaNow),false);
}
console.log('Coach Desk explicit address-bound consent fixtures passed');

const {emailAutomationRoute}=await import('./email-automation-route.js');
const routeCalls=[];
const routeConfig={sql:neverCall,secret:fixtureSecret,apiKey:'fixture-only',enabled:true,production:true,authConfigured:true,process:async options=>{routeCalls.push(options);return {ok:true,claimed:0,accepted:0,needsReview:0};}};
const routeReq=(path='/automation/email/run',headers={},body)=>new Request('https://example.invalid'+path,{method:'POST',headers:{'x-slg-automation-token':fixtureSecret,...headers},...(body===undefined?{}:{body})});
const readyResponse=await emailAutomationRoute(routeReq('/automation/email/readiness'),routeConfig);
assert.equal(readyResponse.status,200);
assert.equal((await readyResponse.json()).deliveryEnabled,true);
assert.equal(routeCalls.length,0);
for(const patch of [{enabled:false},{production:false},{authConfigured:false},{apiKey:''},{sql:null}]){
 assert.equal((await emailAutomationRoute(routeReq(),{...routeConfig,...patch})).status,503);
}
assert.equal((await emailAutomationRoute(routeReq(),{...routeConfig,secret:''})).status,503);
assert.equal((await emailAutomationRoute(routeReq('/automation/email/run',{'x-slg-automation-token':'b'.repeat(64)}),routeConfig)).status,401);
for(const headers of [{origin:'https://gym.thelaunchera.com'},{cookie:'session=fixture'},{authorization:'Bearer fixture'}]){
 assert.equal((await emailAutomationRoute(routeReq('/automation/email/run',headers),routeConfig)).status,403);
}
assert.equal((await emailAutomationRoute(routeReq('/automation/email/run',{},'{}'),routeConfig)).status,400);
assert.equal(routeCalls.length,0);
const runResponse=await emailAutomationRoute(routeReq(),routeConfig);
assert.equal(runResponse.status,200);
assert.equal(routeCalls.length,1);
assert.equal(routeCalls[0].limit,1);
assert.equal(routeCalls[0].render,renderCoachEmail);
assert.equal(routeCalls[0].verifyConsent,eligibleEmail);
assert.equal(runResponse.headers.get('cache-control'),'no-store');
assert.equal((await emailAutomationRoute(routeReq(),{...routeConfig,process:neverCall})).status,503);
console.log('Private email automation route fixtures: authentication, activation gates, readiness and bounded execution passed');
