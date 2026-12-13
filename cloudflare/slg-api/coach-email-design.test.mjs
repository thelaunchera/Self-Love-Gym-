import test from 'node:test';
import assert from 'node:assert/strict';
import {renderCoachEmail} from './coach-email-render.mjs';
import {coachEmailDesignRoute,coachEmailAsset} from './coach-email-design-route.mjs';
const owner='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const env={SLG_APP_AUTH_RUNTIME:'production'};
const req=(body,origin='https://gym.thelaunchera.com')=>new Request('https://example.test/coach/email/branding',{method:'POST',headers:{Origin:origin},body:JSON.stringify(body)});
test('render escapes text and uses only coach asset namespace',()=>{
 const html=renderCoachEmail({brand:'<Coach>',locale:'es',body:'<script>\nHola'},{logo_asset_id:owner,background:'#ABCDEF'});
 assert.match(html,/coach\/email\/asset\//);assert.match(html,/#abcdef/);assert.match(html,/&lt;script&gt;<br>Hola/);assert.doesNotMatch(html,/<script>|studio\/email\/asset/);
 assert.throws(()=>renderCoachEmail({},{background:'red;display:none'}));
});
test('rejects foreign origin, anonymous and cross-owner access',async()=>{
 const query=async()=>[{ownerId:owner}];
 assert.equal((await coachEmailDesignRoute(req({},'https://invalid.example'),env,{authenticate:async()=>owner,query})).status,403);
 assert.equal((await coachEmailDesignRoute(req({}),env,{authenticate:async()=>null,query})).status,401);
 assert.equal((await coachEmailDesignRoute(req({action:'read',expectedOwnerId:other}),env,{authenticate:async()=>owner,query})).status,403);
});
test('asset lookup cannot return Studio or private workout media',async()=>{
 const request=new Request('https://example.test/coach/email/asset/'+owner);
 for(const key of ['studio-email-assets/'+owner,'workouts/'+owner]){
 const result=await coachEmailAsset(request,{...env,COACH_MEDIA:{get:()=>{throw Error('unexpected read')}}},async()=>[{storage_key:key,mime_type:'image/png'}]);
 assert.equal(result.status,404);
 }
});
