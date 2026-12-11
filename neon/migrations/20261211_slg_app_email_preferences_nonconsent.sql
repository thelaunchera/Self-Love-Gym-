-- Reconcile missing, verified non-opted-in preferences only.
-- Never grant consent, overwrite a Neon preference, or approve any email event.
-- Before applying, confirm the legacy snapshot still matches the live source.
WITH candidates AS MATERIALIZED (
 SELECT u.id AS neon_user_id,l.app_id,l.locale,l.consent_at,l.consent_source,
 l.consent_version,l.unsubscribed_at,l.unsubscribe_token,l.updated_at
 FROM public.slg_app_email_preferences l
 JOIN slg_private.auth_identity_map m ON m.legacy_user_id=l.user_id AND m.mapping_status='verified'
 JOIN auth.users a ON a.id=l.user_id AND a.email_confirmed_at IS NOT NULL
 JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id AND u."emailVerified"=true
 AND lower(btrim(a.email))=lower(btrim(u.email))
 WHERE l.app_id IN ('self-love-gym-free','better-eating')
 AND l.marketing_consent=false AND l.followups_enabled=false
 AND l.locale IN ('en','es') AND l.unsubscribe_token IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM public.slg_neon_app_email_preferences n WHERE n.neon_user_id=u.id AND n.app_id=l.app_id)
 AND NOT EXISTS (SELECT 1 FROM public.slg_neon_app_email_preferences n WHERE n.unsubscribe_token=l.unsubscribe_token)
 AND (SELECT count(*) FROM public.slg_app_email_preferences x WHERE x.unsubscribe_token=l.unsubscribe_token)=1
 AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.neon_auth_user_id=u.id AND x.mapping_status='verified')=1
), inserted AS (
 INSERT INTO public.slg_neon_app_email_preferences
 (neon_user_id,app_id,marketing_consent,followups_enabled,locale,consent_at,consent_source,consent_version,unsubscribed_at,unsubscribe_token,updated_at)
 SELECT neon_user_id,app_id,false,false,locale,consent_at,consent_source,consent_version,unsubscribed_at,unsubscribe_token,updated_at
 FROM candidates c
 WHERE (SELECT count(*) FROM candidates x WHERE x.neon_user_id=c.neon_user_id AND x.app_id=c.app_id)=1
 ON CONFLICT (neon_user_id,app_id) DO NOTHING RETURNING app_id
)
SELECT app_id,count(*)::int AS inserted FROM inserted GROUP BY app_id;
