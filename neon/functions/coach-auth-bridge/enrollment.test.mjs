import test from 'node:test';
import assert from 'node:assert/strict';
import { enrollCoach } from './enrollment.js';
const subject='11111111-1111-4111-8111-111111111111';
test('enrollment uses only verified subject and server-side entitlement',async()=>{
 let calls=0;
 const sql=async(parts,...params)=>{
  calls++; const query=parts.join('?');
  assert.deepEqual(params,[subject]);
  for(const required of ['"emailVerified" is true','checkout_verified is true','current_period_end>now()','not exists (select 1 from slg_private.auth_identity_map','not exists (select 1 from auth.users','on conflict do nothing','select id,id,\'verified\',now() from parent']) assert.ok(query.includes(required),required);
  assert.ok(!query.includes('app_admins'));
  return [{legacy_user_id:subject}];
 };
 assert.equal(await enrollCoach(sql,subject),true);
 assert.equal(calls,1);
});
test('no eligible subscription or identity collision denies enrollment',async()=>{
 assert.equal(await enrollCoach(async()=>[],subject),false);
});
test('database errors fail closed',async()=>{
 await assert.rejects(enrollCoach(async()=>{throw Error('database unavailable')},subject));
});
