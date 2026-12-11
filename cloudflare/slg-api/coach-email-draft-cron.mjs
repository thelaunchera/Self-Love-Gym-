import {prepareCoachNewClientDrafts} from "./coach-email-draft-persistence.mjs";

// Read-only scheduled preflight, independently gated. The existing two-minute
// app-email Cron is reused; no additional schedule or outbound provider is needed.
export const coachAuditOwnersSql=`SELECT a.id::text AS coach_id
 FROM auth.users a
 JOIN public.coach_email_preferences p ON p.coach_id=a.id AND p.new_client_followups=true
 JOIN public.coach_workspaces w ON w.user_id=a.id
 WHERE a.email_confirmed_at IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.coach_subscriptions s JOIN public.slg_billing_prices bp ON bp.stripe_price_id=s.price_id AND bp.status IN ('active','legacy')
 WHERE s.email=lower(btrim(a.email)) AND s.status IN ('active','trialing') AND s.checkout_verified=true AND s.current_period_end>now())
 AND EXISTS(SELECT 1 FROM slg_private.auth_identity_map m JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id
 WHERE m.legacy_user_id=a.id AND m.mapping_status='verified' AND u."emailVerified"=true AND COALESCE(u.banned,false)=false AND lower(btrim(u.email))=lower(btrim(a.email)))
 ORDER BY a.id LIMIT 51`;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export async function runCoachDraftAudit(env,query,now=Date.now()){
 if(env.ENABLE_COACH_EMAIL_DRAFT_CRON!=="audit")return {mode:"disabled"};
 const start=env.COACH_EMAIL_DRAFT_START_AT;
 if(env.STAGING_DATABASE_URL||env.SLG_APP_AUTH_RUNTIME&&env.SLG_APP_AUTH_RUNTIME!=="production"||typeof start!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(start)||!Number.isFinite(Date.parse(start))||Date.parse(start)>now)return {mode:"blocked"};
 const rows=await query(coachAuditOwnersSql,[]);
 if(!Array.isArray(rows)||rows.length>50||rows.some(x=>!UUID.test(x?.coach_id??""))||new Set(rows.map(x=>x.coach_id)).size!==rows.length)return {mode:"blocked",reason:"owner_batch_requires_review"};
 let planned=0,reviewErrors=0;
 for(const row of rows){
  try{
   const result=await prepareCoachNewClientDrafts(query,{ownerId:row.coach_id,start,mode:"audit"});
   if(result.inserted!==0)throw Error("Unexpected audit write");
   planned+=result.planned;
  }catch{reviewErrors++;}
 }
 return {mode:"audit",owners:rows.length,planned,inserted:0,reviewErrors};
}
