// Public-app preferences for verified Neon Auth users.
// Verified legacy identities keep the existing preferences table, so the current
// unsubscribe and follow-up processor continues to observe their consent.
const APPS=new Set(["self-love-gym-free","better-eating"]);
const VERSION="2026-12-09";
export async function handleFreeAppPreferences(req,userId,query){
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
 AND u."emailVerified"=true AND lower(btrim(a.email))=lower(btrim(u.email))`,[userId]);
 if(map.length>1)throw Error("Ambiguous identity mapping");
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
 VALUES ($1::uuid,$2,$3,$3,$4,CASE WHEN $3 THEN now() ELSE NULL END,CASE WHEN $3 THEN 'free_app_signup' ELSE NULL END,CASE WHEN $3 THEN $6 ELSE NULL END,NULL)
 ON CONFLICT (${idColumn},app_id) DO UPDATE SET
  marketing_consent=CASE WHEN $5='preferences' OR $3 THEN $3 ELSE p.marketing_consent END,
  followups_enabled=CASE WHEN $5='preferences' OR $3 THEN $3 ELSE p.followups_enabled END,
  locale=EXCLUDED.locale,
  consent_at=CASE WHEN $3 AND NOT p.marketing_consent THEN now() ELSE p.consent_at END,
  consent_source=CASE WHEN $3 AND NOT p.marketing_consent THEN CASE WHEN $5='preferences' THEN 'account_preferences' ELSE 'free_app_signup' END ELSE p.consent_source END,
  consent_version=CASE WHEN $3 AND NOT p.marketing_consent THEN $6 ELSE p.consent_version END,
  unsubscribed_at=CASE WHEN $3 THEN NULL WHEN $5='preferences' THEN now() ELSE p.unsubscribed_at END,
  updated_at=now()
 RETURNING marketing_consent,followups_enabled,locale,consent_at,unsubscribed_at`,[owner,appId,consent,locale,action,VERSION]);
 if(rows.length!==1)throw Error("Preference save unavailable");
 const p=rows[0];
 return {status:200,body:{ok:true,marketingConsent:p.marketing_consent===true,followupsEnabled:p.followups_enabled===true,locale:p.locale,consentAt:p.consent_at||null,unsubscribed:p.unsubscribed_at!=null}};
}
