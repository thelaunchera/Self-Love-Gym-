import test from 'node:test';
import assert from 'node:assert/strict';
import {stripeOAuthRepository} from './stripe-oauth-neon.mjs';
test('canonical identity, expiry, replay and exclusive ownership (mock database)',async()=>{
 const states=new Map(), accounts=new Map();
 const sql=async(q,p)=>{
 if(q.startsWith('INSERT INTO slg_private.stripe_oauth_states')){states.set(p[0],{coachId:p[1],mode:p[2],used:false,expires:Date.now()+600000});return [{state_hash:p[0]}];}
 if(q.startsWith('UPDATE')){const s=states.get(p[0]);if(!s||s.used||s.expires<=Date.now())return [];s.used=true;return [s];}
 if(q.startsWith('INSERT INTO slg_private.stripe_oauth_connections')){if(accounts.has(p[2])||[...accounts.values()].includes(p[0]))return [];accounts.set(p[2],p[0]);return [{coach_id:p[0]}];}
 throw Error('unexpected SQL');
 };
 const repo=stripeOAuthRepository(sql,async id=>['coach-a','coach-b'].includes(id));
 const identity=id=>({legacy_user_id:id,mapping_status:'verified',emailVerified:true});
 const hash=async s=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))).toString('hex');
 await assert.rejects(repo.createState(identity('unknown'),'test'));
 await assert.rejects(repo.createState(identity('coach-a'),'live'));
 const a=await hash(await repo.createState(identity('coach-a'),'test'));
 const b=await hash(await repo.createState(identity('coach-b'),'test'));
 const results=await Promise.all([repo.consumeState(a),repo.consumeState(a)]);
 assert.equal(results.filter(Boolean).length,1);
 assert.equal(results.find(Boolean).coachId,'coach-a');
 states.get(b).expires=Date.now()-1;
 assert.equal(await repo.consumeState(b),null);
 const record={coachId:'coach-a',mode:'test',accountId:'acct_fake',access:{ciphertext:'fake'},refresh:{ciphertext:'fake'},expiresAt:new Date().toISOString()};
 assert.equal(await repo.saveExclusive(record),true);
 assert.equal(await repo.saveExclusive({...record,coachId:'coach-b'}),false);
});
