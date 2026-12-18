// Read-only inquiry follow-up audit. Inbound reply verification is not available.
// Do not generate or dispatch email until a separate reply-aware approval path exists.
export const inquiryAuditSql=`WITH eligible AS MATERIALIZED (
 SELECT a.id AS coach_id,lower(btrim(a.email)) AS email
 FROM auth.users a
 JOIN slg_private.auth_identity_map m ON m.legacy_user_id=a.id AND m.mapping_status='verified'
 JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id AND u."emailVerified"=true AND coalesce(u.banned,false)=false AND lower(btrim(u.email))=lower(btrim(a.email))
 JOIN public.coach_email_preferences p ON p.coach_id=a.id AND p.inquiry_followups=true
 WHERE a.email_confirmed_at IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.coach_subscriptions s JOIN public.slg_billing_prices bp ON bp.stripe_price_id=s.price_id AND bp.status IN ('active','legacy') WHERE lower(btrim(s.email))=lower(btrim(a.email)) AND s.status IN ('active','trialing') AND s.checkout_verified=true AND s.current_period_end>now())
 AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.legacy_user_id=a.id)=1
 AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.neon_auth_user_id=u.id)=1
 AND (SELECT count(*) FROM neon_auth."user" x WHERE lower(btrim(x.email))=lower(btrim(u.email)))=1
 ), candidates AS (
 SELECT i.id,e.coach_id,h.hours
 FROM eligible e JOIN public.slg_inquiries i ON i.assigned_coach_id=e.coach_id
 CROSS JOIN (VALUES (24),(72)) h(hours)
 WHERE i.topic='coach_desk' AND i.status IN ('new','contacted','in_progress') AND i.last_response_at IS NULL
 AND i.created_at >= '2026-12-18T11:45:00Z'::timestamptz
 AND i.created_at + h.hours * interval '1 hour' <= now()
 AND i.created_at + h.hours * interval '1 hour' > now()-interval '24 hours'
 AND length(btrim(i.email)) BETWEEN 3 AND 254 AND lower(btrim(i.email))<>e.email
 AND NOT EXISTS(SELECT 1 FROM public.coach_email_accounts a WHERE a.coach_id=e.coach_id AND lower(btrim(a.email))=lower(btrim(i.email)))
 AND NOT EXISTS(SELECT 1 FROM public.coach_email_queue q WHERE q.coach_id=e.coach_id AND q.event_key='inquiry:'||i.id||':'||h.hours||'h')
 AND NOT EXISTS(SELECT 1 FROM public.coach_email_log l WHERE l.coach_id=e.coach_id AND l.event_key='inquiry:'||i.id||':'||h.hours||'h')
 AND (h.hours=24 OR EXISTS(SELECT 1 FROM public.coach_email_log l WHERE l.coach_id=e.coach_id AND l.event_key='inquiry:'||i.id||':24h' AND l.status='sent'))
 ) SELECT count(*)::int AS candidates FROM candidates`;
export async function runInquiryAudit(env,query){
 if(env.SLG_APP_AUTH_RUNTIME!=="production"||env.STAGING_DATABASE_URL||!["audit","drafts"].includes(env.ENABLE_COACH_EMAIL_DRAFT_CRON))return {mode:"disabled"};
 const rows=await query(inquiryAuditSql,[]);
 const n=Number(rows?.[0]?.candidates);
 if(rows?.length!==1||rows[0].candidates==null||!Number.isSafeInteger(n)||n<0)return {mode:"blocked"};
 return {mode:"audit",candidates:n,inserted:0,deliveryBlocked:"inbound_reply_verification_required"};
}
