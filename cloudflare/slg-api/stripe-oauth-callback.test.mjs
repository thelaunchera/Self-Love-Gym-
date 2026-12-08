import test from 'node:test';
import assert from 'node:assert/strict';
import {stripeOAuthCallback} from './stripe-oauth-callback.mjs';
const base='https://staging.invalid/stripe/oauth/callback';
const state='a'.repeat(64);
const env={STRIPE_APPS_OAUTH_ENABLED:'true',STRIPE_APPS_LIVE_ENABLED:'false',STRIPE_APPS_CALLBACK_URL:base,STRIPE_APPS_TEST_KEY:'sk_test_synthetic',STRIPE_APPS_TOKEN_ENCRYPTION_KEY:Buffer.alloc(32,7).toString('base64')};
const req=(s=state)=>new Request(base+'?state='+s+'&code=ac_synthetic');
const token={scope:'stripe_apps',token_type:'bearer',livemode:false,stripe_user_id:'acct_synthetic',access_token:'synthetic_access',refresh_token:'synthetic_refresh'};
test('callback consumes state once, encrypts both tokens, and never returns credentials',async()=>{
 let consumed=false,saved,exchanges=0;
 const repository={consumeState:async hash=>{assert.equal(hash,Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(state))).toString('hex'));if(consumed)return null;consumed=true;return {coachId:'coach-a',mode:'test'};},isCoachApproved:async()=>true,saveExclusive:async x=>{saved=x;return true;}};
 const transport=async(url,options)=>{exchanges++;assert.equal(url,'https://api.stripe.com/v1/oauth/token');assert.equal(options.body.get('grant_type'),'authorization_code');return Response.json(token);};
 const first=await stripeOAuthCallback(req(),env,repository,transport);
 assert.equal(first.status,303);assert.equal(exchanges,1);assert.equal(saved.coachId,'coach-a');assert.equal(saved.accountId,'acct_synthetic');
 assert.ok(!JSON.stringify(saved).includes('synthetic_access'));assert.ok(!JSON.stringify(saved).includes('synthetic_refresh'));assert.notEqual(saved.access.iv,saved.refresh.iv);
 const key=await crypto.subtle.importKey('raw',Buffer.alloc(32,7),'AES-GCM',false,['decrypt']);
 const decode=async(p,purpose)=>new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:Buffer.from(p.iv,'hex'),additionalData:new TextEncoder().encode(JSON.stringify(['coach-a','test','acct_synthetic',purpose]))},key,Buffer.from(p.ciphertext,'hex')));
 assert.equal(await decode(saved.access,'access'),token.access_token);assert.equal(await decode(saved.refresh,'refresh'),token.refresh_token);
 await assert.rejects(crypto.subtle.decrypt({name:'AES-GCM',iv:Buffer.from(saved.access.iv,'hex'),additionalData:new TextEncoder().encode(JSON.stringify(['coach-b','test','acct_synthetic','access']))},key,Buffer.from(saved.access.ciphertext,'hex')));
 assert.equal((await stripeOAuthCallback(req(),env,repository,transport)).status,400);assert.equal(exchanges,1);
});
test('reject disabled, malformed, expired, unapproved and live states before exchange',async()=>{
 const never=async()=>{throw Error('unexpected transport');};
 const repo={consumeState:async()=>null,isCoachApproved:async()=>false,saveExclusive:never};
 assert.equal((await stripeOAuthCallback(req(),{...env,STRIPE_APPS_OAUTH_ENABLED:'false'},repo,never)).status,503);
 assert.equal((await stripeOAuthCallback(req('bad'),env,repo,never)).status,400);
 assert.equal((await stripeOAuthCallback(req(),env,repo,never)).status,400);
 assert.equal((await stripeOAuthCallback(req(),env,{...repo,consumeState:async()=>({coachId:'coach-b',mode:'test'})},never)).status,403);
 assert.equal((await stripeOAuthCallback(req(),env,{...repo,consumeState:async()=>({coachId:'coach-a',mode:'live'}),isCoachApproved:async()=>true},never)).status,503);
});
test('reject wrong Stripe mode and exclusive ownership conflict',async()=>{
 let saves=0;
 const repo={consumeState:async()=>({coachId:'coach-b',mode:'test'}),isCoachApproved:async()=>true,saveExclusive:async()=>{saves++;return false;}};
 assert.equal((await stripeOAuthCallback(req(),env,repo,async()=>Response.json({...token,livemode:true}))).status,502);assert.equal(saves,0);
 assert.equal((await stripeOAuthCallback(req(),env,repo,async()=>Response.json(token))).status,409);assert.equal(saves,1);
});
