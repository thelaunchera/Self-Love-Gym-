import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {neon} from '@neondatabase/serverless';
import {stripeOAuthRepository} from './stripe-oauth-neon.mjs';
const uri=process.env.STAGING_DATABASE_URL;
const u=new URL(uri);
assert.equal(u.hostname.replace('-pooler.','.'),'ep-sweet-dream-be6npets.c-9.us-east-2.aws.neon.tech');
assert.equal(u.pathname,'/neondb');
const db=neon(uri), sql=(q,p=[])=>db.query(q,p);
const coach=randomUUID(), account='acct_QA'+coach.replaceAll('-','');
let created=false;
try {
 await sql('INSERT INTO auth.users(id) VALUES ($1::uuid)',[coach]);created=true;
 await sql("INSERT INTO slg_private.stripe_oauth_connections(coach_id,mode,account_id,access_ciphertext,refresh_ciphertext,expires_at) VALUES ($1::uuid,'test',$2,'{}'::jsonb,'{}'::jsonb,now()-interval '1 minute')",[coach,account]);
 const repo=stripeOAuthRepository(sql,async id=>id===coach);
 const claims=Array.from({length:8},()=>randomUUID());
 const results=await Promise.all(claims.map(c=>repo.claimRefresh(coach,'test',c)));
 assert.equal(results.filter(Boolean).length,1);
 const winner=claims[results.findIndex(Boolean)],loser=claims.find(c=>c!==winner);
 const record={accountId:account,access:{synthetic:true},refresh:{synthetic:true},expiresAt:new Date(Date.now()+3600000).toISOString()};
 assert.equal(await repo.finishRefresh(coach,'test',loser,record),false);
 assert.equal(await repo.finishRefresh(coach,'test',winner,record),true);
 assert.equal(await repo.claimRefresh(coach,'test',randomUUID()),null);
 assert.equal(await repo.finishRefresh(coach,'test',winner,record),false);
 console.log('NEON REAL: 8 simultaneous refresh claims; exactly 1 winner; fenced completion and replay rejection passed.');
} finally {
 if(created){
 await sql("DELETE FROM slg_private.stripe_oauth_connections WHERE coach_id=$1::uuid AND account_id=$2 AND mode='test'",[coach,account]);
 await sql('DELETE FROM auth.users WHERE id=$1::uuid',[coach]);
 assert.equal((await sql('SELECT count(*)::int AS n FROM auth.users WHERE id=$1::uuid',[coach]))[0].n,0);
 console.log('Synthetic QA identity and connection removed.');
 }
}
