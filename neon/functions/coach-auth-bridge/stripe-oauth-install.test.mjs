import test from 'node:test';
import assert from 'node:assert/strict';
import {stripeExternalTestConfig,stripeExternalTestAuthorization} from './stripe-oauth-install.js';
const base='https://marketplace.stripe.com/oauth/v2/authorize?client_id=ca_synthetic123';
const state='a'.repeat(64);
test('build authorized redirect and bind fresh state',()=>{
 const u=new URL(stripeExternalTestAuthorization(base,state));
 assert.equal(u.origin,'https://marketplace.stripe.com');
 assert.equal(u.searchParams.get('client_id'),'ca_synthetic123');
 assert.equal(u.searchParams.get('state'),state);
 assert.equal(u.searchParams.get('redirect_uri'),'https://slg-api-oauth-staging.thelaunchera.workers.dev/stripe/oauth/callback');
});
test('reject malformed configuration and redirect substitution',()=>{
 for(const x of ['',base+'&state=bad',base+'&client_id=ca_duplicate123',base+'&redirect_uri=https://evil.invalid',base.replace('marketplace.stripe.com','evil.invalid'),base+'#fragment'])assert.equal(stripeExternalTestConfig(x),null);
 assert.throws(()=>stripeExternalTestAuthorization(base,'bad'));
});

import {stripeLiveAuthorization} from './stripe-oauth-install.js';
test('LIVE authorization requires explicit production callback and fresh state',()=>{
 const cb='https://gym.thelaunchera.com/stripe/oauth/callback';
 const u=new URL(stripeLiveAuthorization(base,state,cb));
 assert.equal(u.searchParams.get('redirect_uri'),cb);assert.equal(u.searchParams.get('state'),state);
 for(const bad of ['','https://slg-api-oauth-staging.thelaunchera.workers.dev/stripe/oauth/callback','https://evil.invalid/stripe/oauth/callback',cb+'?x=1'])assert.equal(stripeLiveAuthorization(base,state,bad),null);
 assert.equal(stripeLiveAuthorization(base+'&redirect_uri=https://evil.invalid',state,cb),null);
 assert.equal(stripeLiveAuthorization(base,'bad',cb),null);
});

test('external channel authorization preserves the exact Stripe path and binds fresh state',()=>{
 const channel=base.replace('/oauth/v2/authorize','/oauth/v2/chnlink_SyntheticChannel123/authorize');
 const u=new URL(stripeExternalTestAuthorization(channel,state));
 assert.equal(u.pathname,'/oauth/v2/chnlink_SyntheticChannel123/authorize');
 assert.equal(u.searchParams.get('client_id'),'ca_synthetic123');
 assert.equal(u.searchParams.get('state'),state);
 assert.equal(u.searchParams.get('redirect_uri'),'https://slg-api-oauth-staging.thelaunchera.workers.dev/stripe/oauth/callback');
 for(const bad of [channel.replace('chnlink_','other_'),channel.replace('/authorize','/authorize/extra'),channel.replace('marketplace.stripe.com','evil.invalid'),channel+'&state=bad',channel+'&redirect_uri=https://evil.invalid',channel+'&client_id=ca_duplicate123'])assert.equal(stripeExternalTestConfig(bad),null);
 assert.equal(stripeLiveAuthorization(channel,state,'https://gym.thelaunchera.com/stripe/oauth/callback'),null);
});
