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
