import assert from 'node:assert/strict';
import { neon } from '@neondatabase/serverless';
import worker from './worker.js';

// This test uses the actual Worker handler and real staging Neon SQL, but
// injects a synthetic JWT verifier ONLY into this local test process.
// It does not prove a real end-user JWT or deploy an auth bypass.
const url=process.env.STAGING_DATABASE_URL;
assert.ok(url,'Staging DB URL must come from encrypted GitHub secret');
const parsed=new URL(url);
assert.equal(parsed.hostname.replace('-pooler.','.'),'ep-sweet-dream-be6npets.c-9.us-east-2.aws.neon.tech');
assert.equal(parsed.pathname,'/neondb');
const sql=neon(url);
const query=(statement,params=[])=>sql.query(statement,params);
const authBase='https://ep-sweet-dream-be6npets.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth';
const issuer=new URL(authBase).origin;
const rows=await query(`SELECT m.neon_auth_user_id AS subject FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email)) LIMIT 2`);
assert.equal(rows.length,1,'Exactly one mapped, verified Studio administrator is needed');
const subject=rows[0].subject;
const env={
 SLG_APP_AUTH_RUNTIME:'staging',STAGING_DATABASE_URL:url,
 NEON_AUTH_URL:authBase,NEON_JWT_ISSUER:issuer,NEON_JWT_AUDIENCE:issuer,
 ENABLE_STUDIO_AUTH:'true',ENABLE_PUBLIC_APP_AUTH:'true',
 ENABLE_STAGING_SESSION:'false',STRIPE_APPS_OAUTH_ENABLED:'false',STRIPE_APPS_LIVE_ENABLED:'false',
 STAGING_SQL_DRIVER:query,STAGING_JWT_VERIFIER:async()=>subject,
};
const preview='https://slg-api-oauth-staging.thelaunchera.workers.dev',origin='https://gym.thelaunchera.com';
const fakeToken='eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiJxYSJ9.c2lnbmF0dXJl';
async function call(route,body={},auth=true,from=origin){
 const request=new Request(preview+route,{method:'POST',headers:{Origin:from,'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+fakeToken}:{})},body:JSON.stringify(body)});
 const response=await worker.fetch(request,env,{});
 return {status:response.status,data:await response.json()};
}
const unauthorized=await call('/studio/session',{},false);
assert.equal(unauthorized.status,401);
const foreign=await call('/studio/products',{action:'read',productId:'better-eating'},true,'https://evil.example');
assert.equal(foreign.status,403);
const admin=await call('/studio/session');
assert.equal(admin.status,200);
assert.equal(admin.data.ok,true);
assert.match(admin.data.ownerId,/^[0-9a-f-]{36}$/i);
for(const [route,key] of [['/studio/inquiries','inquiries'],['/studio/freebies','freebies'],['/studio/notifications','notifications']]){
 const result=await call(route);assert.equal(result.status,200,route);assert.equal(result.data.ok,true);assert.ok(Array.isArray(result.data[key]));
}
const editorial=await call('/studio/editorial');
assert.equal(editorial.status,200);
assert.ok(Array.isArray(editorial.data.editorial?.posts));
for(const id of ['self-love-gym-free','better-eating','self-love-gym-coach-desk']){
 const result=await call('/studio/products',{action:'read',productId:id});
 assert.equal(result.status,200,'Read product '+id);
 assert.equal(result.data.product?.id,id);
}
const unauthenticatedPush=await call('/studio/push',{action:'status'},false);
assert.equal(unauthenticatedPush.status,401,'Push status requires signed admin JWT');
const foreignPush=await call('/studio/push',{action:'status'},true,'https://evil.example');
assert.equal(foreignPush.status,403,'Push status rejects foreign origins');
const pushStatus=await call('/studio/push',{action:'status'});
assert.equal(pushStatus.status,200,'Authorized Studio push status');
assert.equal(pushStatus.data.ok,true);
assert.equal(pushStatus.data.ready,false,'Push dispatch remains disabled');
assert.equal(pushStatus.data.vapid?.configured,false);
assert.equal(pushStatus.data.publicKey,null);
assert(Number.isInteger(pushStatus.data.registeredDevices));
const pushTest=await call('/studio/push',{action:'test_push'});
assert.equal(pushTest.status,503,'Real push tests are not dispatched from staging');
assert.equal(pushTest.data.code,'dispatch_not_enabled');
const badPush=await call('/studio/push',{action:'subscribe',subscription:{endpoint:'https://evil.example',keys:{p256dh:'bad',auth:'bad'}}});
assert.equal(badPush.status,400,'Invalid push endpoints cannot be stored');
const badDelete=await call('/studio/push',{action:'unsubscribe',device_id:'bad'});
assert.equal(badDelete.status,400,'Invalid device IDs cannot delete subscriptions');
// Verify actual staging Neon device persistence with one generated non-deliverable
// Apple-shaped endpoint. It is never sent to a push provider and is removed by
// the authenticated Worker endpoint in finally. Existing devices are untouched.
const fixtureEndpoint='https://web.push.apple.com/slg-rehearsal-'+crypto.randomUUID();
const fixtureSubscription={endpoint:fixtureEndpoint,keys:{p256dh:'B'+'A'.repeat(86),auth:'A'.repeat(22)}};
let fixtureId=null;
try{
 const saved=await call('/studio/push',{action:'subscribe',subscription:fixtureSubscription});
 assert.equal(saved.status,200,'Authorized Neon push device registration');
 assert.equal(saved.data.ok,true);
 assert.equal(saved.data.delivery_enabled,false,'Device registration cannot activate delivery');
 assert.match(saved.data.device_id,/^[0-9a-f-]{36}$/i);
 fixtureId=saved.data.device_id;
 const stored=await query('SELECT id::text AS id,user_id::text AS owner_id,app_id FROM public.web_push_devices WHERE endpoint=$1',[fixtureEndpoint]);
 assert.equal(stored.length,1,'Registered push endpoint persisted in Neon');
 assert.equal(stored[0].id,fixtureId);
 assert.equal(stored[0].app_id,'slg-studio');
 const after=await call('/studio/push',{action:'status'});
 assert.equal(after.data.registeredDevices,pushStatus.data.registeredDevices+1);
 const deleted=await call('/studio/push',{action:'unsubscribe',device_id:fixtureId});
 assert.equal(deleted.status,200,'Authorized device removal');
 fixtureId=null;
 const cleared=await query('SELECT count(*)::int AS n FROM public.web_push_devices WHERE endpoint=$1',[fixtureEndpoint]);
 assert.equal(cleared[0].n,0,'Disposable Neon push subscription removed');
 console.log('STAGING WORKER: authorized device save/read/unsubscribe persisted in Neon; ephemeral fixture removed, no sends.');
}finally{
 if(fixtureId){
  const removed=await call('/studio/push',{action:'unsubscribe',device_id:fixtureId});
  assert.equal(removed.status,200,'Push QA fixture cleanup required');
 }
}

console.log('STAGING WORKER: push status/admin gate, invalid registration, origin guards, and disabled delivery verified without sends.');

const invalid=await call('/studio/products',{action:'save_draft',productId:'better-eating',priceCents:-1,accessMode:'paid'});
assert.equal(invalid.status,400,'Invalid prices rejected before writes');

// Staging draft test is optional if a real draft already exists: never overwrite it.
// Insert through the real Worker route, read back through Worker, and clean up ONLY
// our own fixture, preserving all existing customer and administrator data.
const before=await query("SELECT count(*)::int AS n FROM slg_private.studio_price_drafts WHERE product_id='better-eating'");
if(before[0].n===0){
 let didCreate=false;
 try{
  const saved=await call('/studio/products',{action:'save_draft',productId:'better-eating',priceCents:123,accessMode:'paid'});
  assert.equal(saved.status,200,'Authorized Worker draft write');
  assert.equal(Number(saved.data.draft?.price_usd),1.23);
  didCreate=true;
  const reread=await call('/studio/products',{action:'read_draft',productId:'better-eating'});
  assert.equal(reread.status,200,'Authorized Worker draft readback');
  assert.equal(Number(reread.data.draft?.price_usd),1.23);
  assert.equal(reread.data.draft?.access_mode,'paid');
  console.log('STAGING WORKER: draft save/readback persisted in real Neon; isolated fixture verified.');
 }finally{
  if(didCreate){
   const clean=await query("DELETE FROM slg_private.studio_price_drafts WHERE product_id=$1 AND updated_by=$2::uuid AND price_usd=1.23 AND access_mode='paid' RETURNING product_id",['better-eating',subject]);
   assert.equal(clean.length,1,'Disposable QA draft cleanup is exact and complete');
  }
 }
}else{
 console.log('STAGING WORKER: a user draft already exists. Preserved it; write QA skipped.');
}
console.log('STAGING WORKER: admin, product/freebie/inbox/notification/editorial read contracts and unauthorized guards passed.');

const financeRoute='/studio/commercial-finance';
assert.equal((await call(financeRoute,{},false)).status,401);
assert.equal((await call(financeRoute,{},true,'https://evil.example')).status,403);
const finance=await call(financeRoute);
assert.equal(finance.status,200,'Real rehearsal database finance read');
const expected=(await query(`SELECT (SELECT coalesce(sum(amount_paid),0)::text FROM slg_private.commercial_paid_invoices WHERE currency='usd') AS gross,(SELECT coalesce(sum(amount_refunded),0)::text FROM slg_private.commercial_refunds WHERE currency='usd' AND stripe_subscription_id IS NOT NULL) AS refunds,(SELECT count(*)::int FROM slg_private.commercial_refunds WHERE stripe_subscription_id IS NULL) AS pending,(SELECT count(*)::int FROM slg_private.commercial_paid_invoices WHERE currency='usd' AND amount_paid>0) AS invoices,(SELECT count(*)::int FROM public.coach_subscriptions s JOIN public.slg_billing_prices p ON p.stripe_price_id=s.price_id AND p.status IN ('active','legacy') WHERE s.checkout_verified AND s.status IN ('active','trialing') AND s.current_period_end>now()) AS active`))[0];
assert.equal(finance.data.summary.currency,'USD');
assert.equal(finance.data.summary.grossCents,expected.gross);
assert.equal(finance.data.summary.refundCents,expected.refunds);
assert.equal(finance.data.summary.netCents,String(BigInt(expected.gross)-BigInt(expected.refunds)));
assert.equal(finance.data.summary.pendingAttribution,expected.pending);
assert.equal(finance.data.summary.paidInvoices,expected.invoices);
assert.equal(finance.data.summary.activeSubscriptions,expected.active);
// Select a real verified non-admin subject without printing identity or email.
const nonAdmins=await query(`SELECT m.neon_auth_user_id::text AS subject FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id WHERE m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email)) AND NOT EXISTS(SELECT 1 FROM public.app_admins adm WHERE adm.user_id=a.id) AND m.neon_auth_user_id<>$1::uuid ORDER BY m.neon_auth_user_id LIMIT 1`,[subject]);
assert.equal(nonAdmins.length,1,'Verified non-admin identity required for authorization QA');
const denied=await worker.fetch(new Request(preview+financeRoute,{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+fakeToken,'Content-Type':'application/json'},body:'{}'}),{...env,STAGING_JWT_VERIFIER:async()=>nonAdmins[0].subject},{});
assert.equal(denied.status,403);
assert.equal((await denied.json()).summary,undefined);
console.log('STAGING FINANCE: actual Neon SQL totals, current connection permissions, and owner/foreign/unauthenticated guards verified with local synthetic JWT.');
