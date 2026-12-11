import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const sql=readFileSync('docs/migration-history/slg_native_workout_ledger_isolation.pending.sql','utf8');
assert.match(sql,/BEGIN;\s*DO \$guard\$/);
assert.match(sql,/COMMIT;\s*$/);
assert.equal((sql.match(/md5\(pg_get_functiondef\(/g)||[]).length,4);
const funcs=sql.split('CREATE OR REPLACE FUNCTION ').slice(1);
assert.equal(funcs.length,4);
const get=name=>{const f=funcs.find(s=>s.startsWith(name+'('));assert.ok(f,name);return f;};
const prefix="idempotency_key NOT LIKE 'slg-native-workout-%'";
for(const name of ['slg_private.next_coach_email_delivery','slg_private.next_coach_email_delivery_scoped']){
 const f=get(name);
 assert.equal(f.split(prefix).length-1,2);
 assert.match(f,/update slg_private\.coach_email_deliveries set status='needs_review'\s+where[^;]*idempotency_key NOT LIKE 'slg-native-workout-%'/);
 assert.match(f,/select \* into j from slg_private\.coach_email_deliveries\s+where[^;]*idempotency_key NOT LIKE 'slg-native-workout-%'/);
 assert.match(f,/for update skip locked/);
}
assert.match(get('slg_private.prepare_coach_email_delivery'),/on conflict\(coach_id,workout_id,recipient\) do update set status='pending',created_at=now\(\) where coach_email_deliveries.status='prepared' and coach_email_deliveries.idempotency_key NOT LIKE 'slg-native-workout-%'/);
assert.match(get('public.slg_confirm_coach_email_delivery'),/if not found or j.idempotency_key LIKE 'slg-native-workout-%' then raise exception 'DELIVERY_NOT_FOUND'/);
assert.ok(!sql.includes('DROP TABLE'));
assert.ok(!sql.includes('TRUNCATE'));
console.log('Staged migration: four drift guards, native claim exclusion, legacy retry and confirmation boundaries verified; runtime SQL test remains required.');
