// Native registration outbox; never converts a migrated or ambiguous identity into a new one.
export function nativeIsolationReady(env){
 return env.APP_EMAIL_NATIVE_ISOLATION_VERIFIED==="true"&&env.APP_EMAIL_NATIVE_UNSUBSCRIBE_VERIFIED==="true"&&env.ENABLE_APP_EMAIL_NATIVE_UNSUBSCRIBE==="true"&&!env.STAGING_DATABASE_URL&&(!env.SLG_APP_AUTH_RUNTIME||env.SLG_APP_AUTH_RUNTIME==="production");
}
export function nativeUnsubscribeEnabled(env){
 return !env.STAGING_DATABASE_URL&&(!env.SLG_APP_AUTH_RUNTIME||env.SLG_APP_AUTH_RUNTIME==="production")&&(env.ENABLE_APP_EMAIL_NATIVE_UNSUBSCRIBE==="true"||(env.ENABLE_APP_EMAIL_UNSUBSCRIBE==="true"&&env.APP_EMAIL_LEGACY_RETIRED==="true"));
}
export function nativeStart(env){
 const v=env.APP_EMAIL_NATIVE_START_AT;
 if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v)||!Number.isFinite(Date.parse(v))||Date.parse(v)>Date.now())return null;
 return (nativeIsolationReady(env)||(env.APP_EMAIL_LEGACY_RETIRED==="true"&&env.APP_EMAIL_NEON_UNSUBSCRIBE_VERIFIED==="true"&&env.ENABLE_APP_EMAIL_UNSUBSCRIBE==="true"&&!env.STAGING_DATABASE_URL&&(!env.SLG_APP_AUTH_RUNTIME||env.SLG_APP_AUTH_RUNTIME==="production")))?v:null;
}
const newIdentity = `u."emailVerified"=true AND u."createdAt">=$6::timestamptz
 AND COALESCE(u.banned,false)=false AND length(btrim(u.email)) BETWEEN 3 AND 180
 AND NOT EXISTS(SELECT 1 FROM auth.users a WHERE lower(btrim(a.email))=lower(btrim(u.email)))
 AND NOT EXISTS(SELECT 1 FROM slg_private.auth_identity_map m WHERE m.neon_auth_user_id=u.id)
 AND (SELECT count(*) FROM neon_auth."user" x WHERE lower(btrim(x.email))=lower(btrim(u.email)))=1`;
export const nativeRegisterSql = `WITH candidate AS MATERIALIZED (
 SELECT u.id,lower(btrim(u.email)) AS email FROM neon_auth."user" u
 JOIN public.slg_product_settings app ON app.id=$2 AND app.public_status='published' AND app.access_requires_auth=true AND app.access_mode='free'
 WHERE u.id=$1::uuid AND ${newIdentity}
 ), saved AS (
 INSERT INTO public.slg_neon_app_email_preferences AS p
 (neon_user_id,app_id,marketing_consent,followups_enabled,locale,consent_at,consent_source,consent_version,unsubscribed_at)
 SELECT id,$2,$3,$3,$4,CASE WHEN $3 THEN now() END,
 CASE WHEN $3 THEN CASE WHEN $5='preferences' THEN 'account_preferences' ELSE 'free_app_signup' END END,
 CASE WHEN $3 THEN $7 END,CASE WHEN $5='preferences' AND NOT $3 THEN now() END FROM candidate
 ON CONFLICT (neon_user_id,app_id) DO UPDATE SET
 marketing_consent=CASE WHEN $5='preferences' THEN $3 ELSE p.marketing_consent END,
 followups_enabled=CASE WHEN $5='preferences' THEN $3 ELSE p.followups_enabled END,
 locale=CASE WHEN $5='preferences' THEN $4 ELSE p.locale END,
 consent_at=CASE WHEN $5='preferences' AND $3 AND (NOT p.marketing_consent OR NOT p.followups_enabled OR p.unsubscribed_at IS NOT NULL) THEN now() ELSE p.consent_at END,
 consent_source=CASE WHEN $5='preferences' AND $3 AND (NOT p.marketing_consent OR NOT p.followups_enabled OR p.unsubscribed_at IS NOT NULL) THEN 'account_preferences' ELSE p.consent_source END,
 consent_version=CASE WHEN $5='preferences' AND $3 AND (NOT p.marketing_consent OR NOT p.followups_enabled OR p.unsubscribed_at IS NOT NULL) THEN $7 ELSE p.consent_version END,
 unsubscribed_at=CASE WHEN $5='preferences' THEN CASE WHEN $3 THEN NULL ELSE COALESCE(p.unsubscribed_at,now()) END ELSE p.unsubscribed_at END,
 updated_at=CASE WHEN $5='preferences' THEN now() ELSE p.updated_at END
 RETURNING neon_user_id,app_id,marketing_consent,followups_enabled,locale,consent_at,unsubscribed_at,consent_source,consent_version
 ), queued AS (
 INSERT INTO slg_private.neon_app_email_events(neon_user_id,app_id,event_type,recipient_email,idempotency_key,scheduled_at)
 SELECT p.neon_user_id,p.app_id,t.kind,c.email,'slg-neon-'||p.app_id||'-'||p.neon_user_id::text||'-'||t.kind,now()+t.delay
 FROM saved p JOIN candidate c ON c.id=p.neon_user_id CROSS JOIN (VALUES ('welcome',interval '0 days'),('followup_day_2',interval '2 days'),('followup_day_7',interval '7 days')) t(kind,delay)
 WHERE (t.kind='welcome' AND $5='register') OR (t.kind<>'welcome' AND p.marketing_consent AND p.followups_enabled AND p.unsubscribed_at IS NULL
 AND p.consent_at IS NOT NULL AND p.consent_source IS NOT NULL AND p.consent_version IS NOT NULL
 AND ($5='register' OR EXISTS(SELECT 1 FROM slg_private.neon_app_email_events w WHERE w.neon_user_id=p.neon_user_id AND w.app_id=p.app_id AND w.event_type='welcome')))
 ON CONFLICT (neon_user_id,app_id,event_type) DO NOTHING RETURNING id
 ), cancelled AS (
 UPDATE slg_private.neon_app_email_events e SET status='cancelled',finished_at=now()
 FROM saved p WHERE e.neon_user_id=p.neon_user_id AND e.app_id=p.app_id AND e.event_type<>'welcome' AND e.status='queued'
 AND $5='preferences' AND NOT $3::boolean RETURNING e.id
 )
 SELECT marketing_consent,followups_enabled,locale,consent_at,unsubscribed_at FROM saved`;
const eligibility = `
 JOIN neon_auth."user" u ON u.id=e.neon_user_id AND u."emailVerified"=true AND COALESCE(u.banned,false)=false
 AND lower(btrim(u.email))=e.recipient_email AND u."createdAt">=$1::timestamptz
 JOIN public.slg_neon_app_email_preferences p ON p.neon_user_id=e.neon_user_id AND p.app_id=e.app_id
 JOIN public.slg_product_settings app ON app.id=e.app_id AND app.public_status='published' AND app.access_mode='free' AND app.access_requires_auth=true
 WHERE e.created_at>=$1::timestamptz
 AND NOT EXISTS(SELECT 1 FROM auth.users a WHERE lower(btrim(a.email))=lower(btrim(u.email)))
 AND NOT EXISTS(SELECT 1 FROM slg_private.auth_identity_map m WHERE m.neon_auth_user_id=u.id)
 AND (SELECT count(*) FROM neon_auth."user" x WHERE lower(btrim(x.email))=lower(btrim(u.email)))=1
 AND (e.event_type='welcome' OR (p.marketing_consent AND p.followups_enabled AND p.unsubscribed_at IS NULL AND p.consent_at IS NOT NULL AND p.consent_source IS NOT NULL AND p.consent_version IS NOT NULL
 AND EXISTS(SELECT 1 FROM slg_private.neon_app_email_events w WHERE w.neon_user_id=e.neon_user_id AND w.app_id=e.app_id AND w.event_type='welcome' AND w.status='sent')))
 `;
export const nativeAuditSql=`SELECT count(*)::int AS eligible FROM slg_private.neon_app_email_events e ${eligibility} AND e.status='queued' AND e.scheduled_at<=now()`;
export const nativeClaimSql=`WITH next AS (
 SELECT e.id FROM slg_private.neon_app_email_events e ${eligibility}
 AND e.status='queued' AND e.attempt_count=0 AND e.scheduled_at<=now()
 ORDER BY e.scheduled_at,e.id LIMIT 1 FOR UPDATE OF e SKIP LOCKED
 ) UPDATE slg_private.neon_app_email_events e SET status='sending',locked_at=now(),attempt_count=1 FROM next WHERE e.id=next.id RETURNING e.id`;
export const nativeReadSql=`SELECT e.id,e.app_id,e.event_type,e.recipient_email,e.idempotency_key,p.locale,p.unsubscribe_token,app.name,app.app_url
 FROM slg_private.neon_app_email_events e ${eligibility} AND e.id=$2::uuid AND e.status='sending'`;
export const nativeFinishSql=`UPDATE slg_private.neon_app_email_events SET status=CASE WHEN $2='accepted' THEN 'sent' ELSE $2 END,
 locked_at=NULL,finished_at=now(),sent_at=CASE WHEN $2='accepted' THEN now() END,provider_message_id=CASE WHEN $2='accepted' THEN $3 END
 WHERE id=$1::uuid AND status='sending' RETURNING id`;
