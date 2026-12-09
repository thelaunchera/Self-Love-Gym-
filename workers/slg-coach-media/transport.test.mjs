import test from 'node:test';
import assert from 'node:assert/strict';
import {privateMediaRequest} from './index.ts';
import {resolveCoachIdentity} from './identity-resolver.ts';
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',id='33333333-3333-4333-8333-333333333333';
const origin='https://gym.thelaunchera.com',host='https://test.invalid';
const payload=new TextEncoder().encode('%PDF-1.7\nfixture only\n');
const hash=await crypto.subtle.digest('SHA-256',payload);
const sha256=Buffer.from(hash).toString('hex');
const m={kind:'document',file_name:'test.pdf',mime_type:'application/pdf',size_bytes:payload.length,sha256};
function fixture(){
 let row={...m,id,coachId:owner,status:'pending',verified:false};let object=null,puts=0,dbCalls=0;
 const repo={query:async()=>({rows:[]}),reserve:async(coach,meta)=>{dbCalls++;return {...row,...meta,coachId:coach}},findOwned:async(coach,requestId)=>{dbCalls++;return coach===owner&&requestId===id?row:null},completeOwned:async(coach,requestId,key)=>{dbCalls++;assert.equal(coach,owner);assert.equal(requestId,id);assert.equal(key,'coaches/'+owner+'/media/'+id+'/'+sha256);row={...row,status:'completed',verified:true};return row}};
 const bucket={head:async()=>object,get:async()=>object?{...object,body:new Response(payload).body}:null,put:async(key,body,opts)=>{puts++;const data=await new Response(body).arrayBuffer();const digest=await crypto.subtle.digest('SHA-256',data);assert.equal(Buffer.from(digest).toString('hex'),Buffer.from(opts.sha256).toString('hex'));assert.equal(opts.onlyIf.get('if-none-match'),'*');return object={size:data.byteLength,httpMetadata:opts.httpMetadata,checksums:{sha256:digest}}}};
 const env={SLG_MEDIA_ENABLED:'true',COACH_MEDIA:bucket};
 const deps={repository:()=>repo,auth:()=>async(req)=>{const subject=req.headers.get('authorization');return subject==='Bearer owner'?{coachId:owner,approved:true}:subject==='Bearer other'?{coachId:other,approved:true}:null}};
 const call=(method,path,token,body,headers={})=>privateMediaRequest(new Request(host+path,{method,headers:{origin,authorization:token,...headers},body}),env,deps);
 return {call,env,deps,repo,stats:()=>({puts,dbCalls})};
}
const path='/api/private-media',upload=path+'/'+id;
const meta=JSON.stringify({action:'r2_prepare',...m});
const h={'content-type':'application/pdf','content-length':String(payload.length)};
test('disabled feature, no credentials or DB access',async()=>{const f=fixture();f.env.SLG_MEDIA_ENABLED='false';assert.equal((await f.call('POST',path,'Bearer owner',meta)).status,503);assert.deepEqual(f.stats(),{puts:0,dbCalls:0})});
test('unauthenticated and foreign coach denied without R2 write',async()=>{const f=fixture();assert.equal((await f.call('PUT',upload,'Bearer invalid',payload,h)).status,401);assert.equal((await f.call('PUT',upload,'Bearer other',payload,h)).status,404);assert.equal(f.stats().puts,0)});
test('origin and unexpected coach identifier rejected',async()=>{const f=fixture();assert.equal((await f.call('POST',path,'Bearer owner',meta,{origin:'https://other.invalid'})).status,403);assert.equal((await f.call('POST',path,'Bearer owner',JSON.stringify({action:'r2_prepare',...m,coach_id:other}))).status,400);assert.equal(f.stats().dbCalls,0)});
test('reserve, stream, durable receipt and repeat without overwriting',async()=>{const f=fixture();let r=await f.call('POST',path,'Bearer owner',meta);assert.equal(r.status,200);assert.deepEqual(await r.json(),{request_id:id,status:'pending',upload_path:upload});r=await f.call('PUT',upload,'Bearer owner',payload,h);assert.equal(r.status,200);assert.deepEqual(await r.json(),{request_id:id,status:'completed',verified:true});assert.equal((await f.call('PUT',upload,'Bearer owner',payload,h)).status,200);assert.equal(f.stats().puts,1)});
test('unverified bytes, wrong length and premature confirmation denied',async()=>{const f=fixture();assert.equal((await f.call('POST',path,'Bearer owner',JSON.stringify({action:'r2_confirm',request_id:id}))).status,409);assert.equal((await f.call('PUT',upload,'Bearer owner',payload,{...h,'content-length':'1'})).status,409);assert.equal(f.stats().puts,0);const bad=new Uint8Array(payload);bad[0]^=1;assert.equal((await f.call('PUT',upload,'Bearer owner',bad,h)).status,409)});
test('restricted identity function accepts only a unique authorized result',async()=>{const p={sub:owner,issuer:host,audience:host};let rows=[],calls=0;const db={query:async(sql,values)=>{calls++;assert.equal(sql,'select historical_coach_id from slg_media_api.resolve_coach($1::uuid)');assert.deepEqual(values,[owner]);return {rows}}};assert.equal(await resolveCoachIdentity(p,db,host,host),null);rows=[{historical_coach_id:other}];assert.deepEqual(await resolveCoachIdentity(p,db,host,host),{coachId:other,neonUserId:owner,approved:true});rows.push({historical_coach_id:owner});assert.equal(await resolveCoachIdentity(p,db,host,host),null);assert.equal(await resolveCoachIdentity({...p,audience:'wrong'},db,host,host),null);assert.equal(calls,3)});

test('private status and download enforce ownership and verified receipt',async()=>{const f=fixture();const body=action=>JSON.stringify({action,request_id:id});let r=await f.call('POST',path,'Bearer owner',body('r2_status'));assert.deepEqual(await r.json(),{request_id:id,status:'pending',verified:false});assert.equal((await f.call('POST',path,'Bearer owner',body('r2_download'))).status,409);await f.call('PUT',upload,'Bearer owner',payload,h);for(const action of ['r2_status','r2_download']){assert.equal((await f.call('POST',path,'Bearer other',body(action))).status,404);assert.equal((await f.call('POST',path,'Bearer invalid',body(action))).status,401);}r=await f.call('POST',path,'Bearer owner',body('r2_status'));assert.deepEqual(await r.json(),{request_id:id,status:'completed',verified:true});r=await f.call('POST',path,'Bearer owner',body('r2_download'));assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('content-disposition'),'attachment');assert.deepEqual(new Uint8Array(await r.arrayBuffer()),payload);assert.equal(f.stats().puts,1);});

test('read-only auth probe works with media disabled and denies invalid requests',async()=>{const f=fixture();f.env.SLG_MEDIA_ENABLED='false';const p=path+'/auth-check';let r=await f.call('POST',p,'Bearer owner');assert.equal(r.status,200);assert.deepEqual(await r.json(),{authenticated:true,approved:true,mediaEnabled:false});assert.equal((await f.call('POST',p,'Bearer invalid')).status,401);assert.equal((await f.call('GET',p,'Bearer owner')).status,405);assert.equal((await f.call('POST',p,'Bearer owner',undefined,{origin:'https://other.invalid'})).status,403);assert.deepEqual(f.stats(),{puts:0,dbCalls:0});assert.equal((await f.call('POST',path,'Bearer owner',meta)).status,503)});

const {runEmailCron}=await import('./email-cron.ts');
test('email cron stays disabled without network activity',async()=>{
 const noNetwork=async()=>{throw Error('unexpected network request')};
 assert.deepEqual(await runEmailCron({},noNetwork),{state:'disabled'});
 await assert.rejects(()=>runEmailCron({SLG_NEON_EMAIL_CRON_ENABLED:'true'},noNetwork),/email_cron_not_configured/);
});
test('email cron probes Neon and never runs disabled delivery',async()=>{
 const calls=[];const env={SLG_NEON_EMAIL_CRON_ENABLED:'true',SLG_NEON_AUTOMATION_TOKEN:'x'.repeat(64)};
 const transport=async(url,init)=>{calls.push({url,init});return new Response(JSON.stringify({ok:true,deliveryEnabled:false}));};
 assert.deepEqual(await runEmailCron(env,transport),{state:'delivery_disabled'});
 assert.equal(calls.length,1);
 assert.ok(calls[0].url.endsWith('/automation/email/readiness'));
 assert.equal(calls[0].init.redirect,'error');
 assert.equal(calls[0].init.method,'POST');
 assert.equal(calls[0].init.headers['x-slg-automation-token'],env.SLG_NEON_AUTOMATION_TOKEN);
});
test('email cron invokes bounded Neon delivery only when readiness allows it',async()=>{
 const calls=[];const env={SLG_NEON_EMAIL_CRON_ENABLED:'true',SLG_NEON_AUTOMATION_TOKEN:'x'.repeat(64)};
 const transport=async(url)=>{calls.push(url);return new Response(JSON.stringify(url.endsWith('/readiness')?{ok:true,deliveryEnabled:true}:{ok:true,claimed:1,accepted:1,needsReview:0}));};
 assert.deepEqual(await runEmailCron(env,transport),{state:'completed',claimed:1,accepted:1,needsReview:0});
 assert.equal(calls.length,2);
 assert.ok(calls[1].endsWith('/automation/email/run'));
 await assert.rejects(()=>runEmailCron(env,async()=>new Response('{}',{status:503})),/email_cron_readiness_failed/);
});
