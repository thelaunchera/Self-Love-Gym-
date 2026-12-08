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
