import {nativeRegisterSql} from "./native-app-email.mjs";
// Public-app preferences for verified Neon Auth users.
// Verified legacy identities keep the existing preferences table, so the current
// unsubscribe and follow-up processor continues to observe their consent.
const APPS=new Set(["self-love-gym-free","better-eating"]);
const VERSION="2026-12-09";

// Only use the paired path after the independently verified legacy retirement.
// Registration/session restoration never changes existing mapped consent.
const verifiedPair = `SELECT m.legacy_user_id,m.neon_auth_user_id
 FROM slg_private.auth_identity_map m
 JOIN auth.users a ON a.id=m.legacy_user_id AND a.email_confirmed_at IS NOT NULL
 JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id AND u."emailVerified"=true
 AND lower(btrim(a.email))=lower(btrim(u.email))
 WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified'`;
export const pairedReadSql = `WITH identity AS MATERIALIZED (${verifiedPair})
 SELECT COALESCE(l.marketing_consent AND n.marketing_consent AND l.followups_enabled AND n.followups_enabled
 AND l.unsubscribed_at IS NULL AND n.unsubscribed_at IS NULL AND l.unsubscribe_token=n.unsubscribe_token,false) AS marketing_consent,
 COALESCE(l.marketing_consent AND n.marketing_consent AND l.followups_enabled AND n.followups_enabled
 AND l.unsubscribed_at IS NULL AND n.unsubscribed_at IS NULL AND l.unsubscribe_token=n.unsubscribe_token,false) AS followups_enabled,
 CASE WHEN l.updated_at>n.updated_at THEN l.locale ELSE COALESCE(n.locale,l.locale) END AS locale,
 CASE WHEN l.consent_at=n.consent_at THEN n.consent_at ELSE NULL END AS consent_at,
 COALESCE(n.unsubscribed_at,l.unsubscribed_at) AS unsubscribed_at
 FROM identity i LEFT JOIN public.slg_app_email_preferences l ON l.user_id=i.legacy_user_id AND l.app_id=$2
 LEFT JOIN public.slg_neon_app_email_preferences n ON n.neon_user_id=i.neon_auth_user_id AND n.app_id=$2
 WHERE (SELECT count(*) FROM identity)=1`;
export const pairedWriteSql = `WITH identity AS MATERIALIZED (${verifiedPair}),
 source AS MATERIALIZED (
 SELECT i.*,COALESCE(l.unsubscribe_token,n.unsubscribe_token,gen_random_uuid()) AS token
 FROM identity i LEFT JOIN public.slg_app_email_preferences l ON l.user_id=i.legacy_user_id AND l.app_id=$2
 LEFT JOIN public.slg_neon_app_email_preferences n ON n.neon_user_id=i.neon_auth_user_id AND n.app_id=$2
 WHERE (SELECT count(*) FROM identity)=1
 AND (NOT $3::boolean OR l.unsubscribe_token IS NULL OR n.unsubscribe_token IS NULL OR l.unsubscribe_token=n.unsubscribe_token)
 ), legacy_write AS (
 INSERT INTO public.slg_app_email_preferences AS p
 (user_id,app_id,marketing_consent,followups_enabled,locale,consent_at,consent_source,consent_version,unsubscribed_at,unsubscribe_token)
 SELECT legacy_user_id,$2,$3,$3,$4,CASE WHEN $3 THEN now() END,CASE WHEN $3 THEN 'account_preferences' END,
 CASE WHEN $3 THEN $5 END,CASE WHEN NOT $3 THEN now() END,token FROM source
 ON CONFLICT (user_id,app_id) DO UPDATE SET marketing_consent=$3,followups_enabled=$3,locale=$4,
 consent_at=CASE WHEN $3 THEN now() ELSE p.consent_at END,
 consent_source=CASE WHEN $3 THEN 'account_preferences' ELSE p.consent_source END,
 consent_version=CASE WHEN $3 THEN $5 ELSE p.consent_version END,
 unsubscribed_at=CASE WHEN $3 THEN NULL ELSE COALESCE(p.unsubscribed_at,now()) END,updated_at=now()
 RETURNING user_id,unsubscribe_token
 ), neon_write AS (
 INSERT INTO public.slg_neon_app_email_preferences AS p
 (neon_user_id,app_id,marketing_consent,followups_enabled,locale,consent_at,consent_source,consent_version,unsubscribed_at,unsubscribe_token)
 SELECT s.neon_auth_user_id,$2,$3,$3,$4,CASE WHEN $3 THEN now() END,CASE WHEN $3 THEN 'account_preferences' END,
 CASE WHEN $3 THEN $5 END,CASE WHEN NOT $3 THEN now() END,l.unsubscribe_token
 FROM source s JOIN legacy_write l ON l.user_id=s.legacy_user_id
 ON CONFLICT (neon_user_id,app_id) DO UPDATE SET marketing_consent=$3,followups_enabled=$3,locale=$4,
 consent_at=CASE WHEN $3 THEN now() ELSE p.consent_at END,
 consent_source=CASE WHEN $3 THEN 'account_preferences' ELSE p.consent_source END,
 consent_version=CASE WHEN $3 THEN $5 ELSE p.consent_version END,
 unsubscribed_at=CASE WHEN $3 THEN NULL ELSE COALESCE(p.unsubscribed_at,now()) END,updated_at=now()
 RETURNING marketing_consent,followups_enabled,locale,consent_at,unsubscribed_at,unsubscribe_token
 ), cancelled AS (
 UPDATE public.slg_app_email_events e SET status='cancelled',last_error='User unsubscribed.',locked_at=NULL
 FROM legacy_write l WHERE NOT $3::boolean AND e.user_id=l.user_id AND e.app_id=$2
 AND e.event_type IN ('followup_day_2','followup_day_7') AND e.status IN ('queued','failed')
 AND e.sent_at IS NULL AND e.provider_message_id IS NULL RETURNING e.id
 )
 SELECT n.marketing_consent,n.followups_enabled,n.locale,n.consent_at,n.unsubscribed_at,
 (n.unsubscribe_token=l.unsubscribe_token) AS token_matches FROM neon_write n CROSS JOIN legacy_write l`;
function preferenceResult(p,locale){
 return {status:200,body:{ok:true,marketingConsent:p.marketing_consent===true,followupsEnabled:p.followups_enabled===true,locale:p.locale||locale,consentAt:p.consent_at||null,unsubscribed:p.unsubscribed_at!=null}};
}

export async function handleFreeAppPreferences(req,userId,query,options={}){
 const raw=await req.text();
 if(raw.length>4096)return {status:413,body:{error:"Request too large"}};
 let data;try{data=JSON.parse(raw)}catch{return {status:400,body:{error:"Invalid JSON"}}}
 const appId=data?.appId,action=data?.action;
 if(!APPS.has(appId)||!["read","register","preferences"].includes(action))return {status:400,body:{error:"Invalid request"}};
 if(action==="preferences"&&typeof data.marketingConsent!=="boolean")return {status:400,body:{error:"Consent choice required"}};
 if(action!=="read"&&data.marketingConsent!==undefined&&typeof data.marketingConsent!=="boolean")return {status:400,body:{error:"Invalid consent"}};
 const locale=data.locale==="es"?"es":"en",consent=data.marketingConsent===true;
 const products=await query("SELECT id FROM public.slg_product_settings WHERE id=$1 AND public_status='published' AND access_requires_auth=true",[appId]);
 if(products.length!==1)return {status:404,body:{error:"App unavailable"}};
 const map=await query(`SELECT m.legacy_user_id FROM slg_private.auth_identity_map m
 JOIN auth.users a ON a.id=m.legacy_user_id
 JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id
 WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified'
 AND a.email_confirmed_at IS NOT NULL AND u."emailVerified"=true AND lower(btrim(a.email))=lower(btrim(u.email))`,[userId]);
 if(map.length>1)throw Error("Ambiguous identity mapping");
 if(options.pairedCutover===true&&map.length===1){
  const rows=action==="preferences"
   ?await query(pairedWriteSql,[userId,appId,consent,locale,VERSION])
   :await query(pairedReadSql,[userId,appId]);
  if(rows.length!==1)return {status:409,body:{error:"Preferences require reconciliation"}};
  if(action==="preferences"&&consent&&rows[0].token_matches!==true)return {status:409,body:{error:"Preferences require reconciliation"}};
  return preferenceResult(rows[0],locale);
 }
 // Native queue is available only after the explicitly dated production cutover.
 if(options.nativeStart&&map.length===0&&action!=="read"){
  const rows=await query(nativeRegisterSql,[userId,appId,consent,locale,action,options.nativeStart,VERSION]);
  if(rows.length>1)throw Error("Ambiguous native registration");
  if(rows.length===1)return preferenceResult(rows[0],locale);
  // Pre-cutover or legacy-matched identities remain on the prior preference path.
 }
 // A verified email owner may revoke marketing for that address even while
 // an old Supabase-to-Neon identity mapping is still awaiting certification.
 // Never use this email-only match to grant app access or enable marketing.
 if(action==="preferences"&&!consent){
  await query(`UPDATE public.slg_app_email_preferences p
   SET marketing_consent=false,followups_enabled=false,
       unsubscribed_at=COALESCE(p.unsubscribed_at,now()),updated_at=now()
   FROM auth.users a, neon_auth."user" u
   WHERE p.user_id=a.id AND p.app_id=$2 AND u.id=$1::uuid
   AND u."emailVerified"=true AND lower(btrim(a.email))=lower(btrim(u.email))`,[userId,appId]);
 }
 const legacy=map.length===1;
 const table=legacy?"public.slg_app_email_preferences":"public.slg_neon_app_email_preferences";
 const idColumn=legacy?"user_id":"neon_user_id";
 const owner=legacy?map[0].legacy_user_id:userId;
 if(action==="read"){
  const rows=await query(`SELECT marketing_consent,followups_enabled,locale,consent_at,unsubscribed_at FROM ${table} WHERE ${idColumn}=$1::uuid AND app_id=$2`,[owner,appId]);
  const p=rows[0]||{};
  return {status:200,body:{ok:true,marketingConsent:p.marketing_consent===true,followupsEnabled:p.followups_enabled===true,locale:p.locale||locale,consentAt:p.consent_at||null,unsubscribed:p.unsubscribed_at!=null}};
 }
 const rows=await query(`INSERT INTO ${table} AS p
 (${idColumn},app_id,marketing_consent,followups_enabled,locale,consent_at,consent_source,consent_version,unsubscribed_at)
 VALUES ($1::uuid,$2,$3,$3,$4,CASE WHEN $3 THEN now() ELSE NULL END,CASE WHEN $3 THEN CASE WHEN $5='preferences' THEN 'account_preferences' ELSE 'free_app_signup' END ELSE NULL END,CASE WHEN $3 THEN $6 ELSE NULL END,CASE WHEN $5='preferences' AND NOT $3 THEN now() ELSE NULL END)
 ON CONFLICT (${idColumn},app_id) DO UPDATE SET
  marketing_consent=CASE WHEN $5='preferences' THEN $3 ELSE p.marketing_consent END,
  followups_enabled=CASE WHEN $5='preferences' THEN $3 ELSE p.followups_enabled END,
  locale=CASE WHEN $5='preferences' THEN EXCLUDED.locale ELSE p.locale END,
  consent_at=CASE WHEN $5='preferences' AND $3 AND (NOT p.marketing_consent OR NOT p.followups_enabled OR p.unsubscribed_at IS NOT NULL) THEN now() ELSE p.consent_at END,
  consent_source=CASE WHEN $5='preferences' AND $3 AND (NOT p.marketing_consent OR NOT p.followups_enabled OR p.unsubscribed_at IS NOT NULL) THEN 'account_preferences' ELSE p.consent_source END,
  consent_version=CASE WHEN $5='preferences' AND $3 AND (NOT p.marketing_consent OR NOT p.followups_enabled OR p.unsubscribed_at IS NOT NULL) THEN $6 ELSE p.consent_version END,
  unsubscribed_at=CASE WHEN $5='preferences' THEN CASE WHEN $3 THEN NULL ELSE COALESCE(p.unsubscribed_at,now()) END ELSE p.unsubscribed_at END,
  updated_at=CASE WHEN $5='preferences' THEN now() ELSE p.updated_at END
 RETURNING marketing_consent,followups_enabled,locale,consent_at,unsubscribed_at`,[owner,appId,consent,locale,action,VERSION]);
 if(rows.length!==1)throw Error("Preference save unavailable");
 const p=rows[0];
 return {status:200,body:{ok:true,marketingConsent:p.marketing_consent===true,followupsEnabled:p.followups_enabled===true,locale:p.locale,consentAt:p.consent_at||null,unsubscribed:p.unsubscribed_at!=null}};
}
