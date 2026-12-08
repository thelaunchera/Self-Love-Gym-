import test from 'node:test';
import assert from 'node:assert/strict';
import {stripeOAuthRepository} from './stripe-oauth-neon.mjs';
test('refresh claim is exclusive and fenced; ambiguous failure retains claim',async()=>{
 let claim=null, writes=0, exchanges=0;
 const sql=async(q,p)=>{
  if(q.includes('SET refresh_claim=$3')){
   if(claim||p[0]!=='coach-a')return [];
   claim=p[2];return [{accountId:'acct_test',refresh:{ciphertext:'fixture'}}];
  }
  if(q.includes('SET access_ciphertext')){
   if(claim!==p[2]||p[0]!=='coach-a'||p[3]!=='acct_test')return [];
   claim=null;writes++;return [{coach_id:p[0]}];
  }
  throw Error('unexpected SQL');
 };
 const repo=stripeOAuthRepository(sql,async id=>['coach-a','coach-b'].includes(id));
 const a=crypto.randomUUID(),b=crypto.randomUUID();
 const results=await Promise.all([repo.claimRefresh('coach-a','test',a),repo.claimRefresh('coach-a','test',b)]);
 assert.equal(results.filter(Boolean).length,1);
 const winner=results[0]?a:b,loser=results[0]?b:a;
 exchanges++;
 const record={accountId:'acct_test',access:{ciphertext:'new'},refresh:{ciphertext:'rotated'},expiresAt:new Date().toISOString()};
 assert.equal(await repo.finishRefresh('coach-a','test',loser,record),false);
 assert.equal(await repo.finishRefresh('coach-b','test',winner,record),false);
 assert.equal(await repo.claimRefresh('coach-a','test',crypto.randomUUID()),null);
 assert.equal(await repo.claimRefresh('coach-a','live',crypto.randomUUID()),null);
 assert.equal(await repo.finishRefresh('coach-a','test',winner,record),true);
 assert.equal(writes,1);assert.equal(exchanges,1);
 assert.equal(await repo.finishRefresh('coach-a','test',winner,record),false);
});

import {refreshStripeOAuth} from './stripe-oauth-refresh.mjs';
test('two concurrent refreshes exchange once; lost response cannot replay',async()=>{
 const env={STRIPE_APPS_OAUTH_ENABLED:'true',STRIPE_APPS_LIVE_ENABLED:'false',STRIPE_APPS_TEST_KEY:'sk_test_fixture',STRIPE_APPS_TOKEN_ENCRYPTION_KEY:Buffer.alloc(32,9).toString('base64')};
 const coachId='coach-a',accountId='acct_fixture',key=await crypto.subtle.importKey('raw',Buffer.alloc(32,9),'AES-GCM',false,['encrypt']);
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const aad=new TextEncoder().encode(JSON.stringify([coachId,'test',accountId,'refresh']));
 const refresh={version:1,iv:Buffer.from(iv).toString('hex'),ciphertext:Buffer.from(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},key,new TextEncoder().encode('fixture_refresh'))).toString('hex')};
 let claim=null,exchanges=0,saved=null,expired=true;
 const repository={claimRefresh:async(id,mode,c)=>{if(claim||!expired||id!==coachId||mode!=='test')return null;claim=c;return {accountId,refresh};},finishRefresh:async(id,mode,c,r)=>{if(id!==coachId||mode!=='test'||c!==claim)return false;saved=r;claim=null;expired=false;return true;}};
 const transport=async(url,options)=>{exchanges++;assert.equal(url,'https://api.stripe.com/v1/oauth/token');assert.equal(options.body.get('grant_type'),'refresh_token');assert.equal(options.body.get('refresh_token'),'fixture_refresh');return Response.json({scope:'stripe_apps',token_type:'bearer',livemode:false,stripe_user_id:accountId,access_token:'fixture_access_new',refresh_token:'fixture_refresh_new'});};
 const result=await Promise.all([refreshStripeOAuth({coachId,env,repository,transport}),refreshStripeOAuth({coachId,env,repository,transport})]);
 assert.deepEqual(result.map(r=>r.status).sort(),['not_claimed','refreshed']);
 assert.equal(exchanges,1);assert.ok(saved);assert.ok(!JSON.stringify(saved).includes('fixture_refresh_new'));
 expired=true;const lost=async()=>{exchanges++;throw Error('ambiguous network failure');};
 assert.equal((await refreshStripeOAuth({coachId,env,repository,transport:lost})).status,'reauthorize');
 assert.equal((await refreshStripeOAuth({coachId,env,repository,transport:lost})).status,'not_claimed');assert.equal(exchanges,2);
});
