import {nativeUnsubscribeEnabled} from "./native-app-email.mjs";
// Bearer-link revocation only. No sign-in, account modification, or email send.
const origins=new Set(["https://gym.thelaunchera.com","https://thelaunchera.com","https://www.thelaunchera.com","https://app.thelaunchera.com"]);
const tokenPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Match the original token even for unmapped legacy accounts. Extend only to
// the same app of an independently verified identity. Fail closed on collisions.
// Keep sent, sending, welcome and unrelated events intact.
export const unsubscribeSql = `WITH legacy_match AS MATERIALIZED (
 SELECT user_id,app_id FROM public.slg_app_email_preferences
 WHERE unsubscribe_token=$1::uuid
), neon_match AS MATERIALIZED (
 SELECT neon_user_id,app_id FROM public.slg_neon_app_email_preferences
 WHERE unsubscribe_token=$1::uuid
), verified_map AS MATERIALIZED (
 SELECT m.legacy_user_id,m.neon_auth_user_id
 FROM slg_private.auth_identity_map m
 JOIN auth.users a ON a.id=m.legacy_user_id AND a.email_confirmed_at IS NOT NULL
 JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id AND u."emailVerified"=true
 AND lower(btrim(a.email))=lower(btrim(u.email))
 WHERE m.mapping_status='verified'
 AND (EXISTS(SELECT 1 FROM legacy_match l WHERE l.user_id=m.legacy_user_id)
 OR EXISTS(SELECT 1 FROM neon_match n WHERE n.neon_user_id=m.neon_auth_user_id))
), valid AS (
 SELECT 1 WHERE (SELECT count(*) FROM legacy_match)<=1
 AND (SELECT count(*) FROM neon_match)<=1
 AND ((SELECT count(*) FROM legacy_match)+(SELECT count(*) FROM neon_match))>0
 AND NOT EXISTS(SELECT 1 FROM legacy_match WHERE app_id NOT IN ('better-eating','self-love-gym-free'))
 AND NOT EXISTS(SELECT 1 FROM neon_match WHERE app_id NOT IN ('better-eating','self-love-gym-free'))
 AND (NOT EXISTS(SELECT 1 FROM legacy_match CROSS JOIN neon_match)
 OR EXISTS(SELECT 1 FROM legacy_match l JOIN verified_map m ON m.legacy_user_id=l.user_id
 JOIN neon_match n ON n.neon_user_id=m.neon_auth_user_id AND n.app_id=l.app_id))
), legacy_targets AS (
 SELECT user_id,app_id FROM legacy_match
 UNION SELECT m.legacy_user_id,n.app_id FROM neon_match n JOIN verified_map m ON m.neon_auth_user_id=n.neon_user_id
), neon_targets AS (
 SELECT neon_user_id,app_id FROM neon_match
 UNION SELECT m.neon_auth_user_id,l.app_id FROM legacy_match l JOIN verified_map m ON m.legacy_user_id=l.user_id
), revoked_legacy AS (
 UPDATE public.slg_app_email_preferences p
 SET marketing_consent=false,followups_enabled=false,
 unsubscribed_at=COALESCE(p.unsubscribed_at,now()),updated_at=now()
 FROM legacy_targets t,valid v WHERE p.user_id=t.user_id AND p.app_id=t.app_id
 RETURNING p.user_id,p.app_id
), revoked_neon AS (
 UPDATE public.slg_neon_app_email_preferences p
 SET marketing_consent=false,followups_enabled=false,
 unsubscribed_at=COALESCE(p.unsubscribed_at,now()),updated_at=now()
 FROM neon_targets t,valid v WHERE p.neon_user_id=t.neon_user_id AND p.app_id=t.app_id
 RETURNING p.neon_user_id,p.app_id
), cancelled AS (
 UPDATE public.slg_app_email_events e SET status='cancelled',last_error='User unsubscribed.',locked_at=NULL
 FROM revoked_legacy p WHERE e.user_id=p.user_id AND e.app_id=p.app_id
 AND e.event_type IN ('followup_day_2','followup_day_7')
 AND e.status IN ('queued','failed') AND e.sent_at IS NULL AND e.provider_message_id IS NULL
 RETURNING e.id
), cancelled_native AS (
 UPDATE slg_private.neon_app_email_events e SET status='cancelled',finished_at=now()
 FROM revoked_neon p WHERE e.neon_user_id=p.neon_user_id AND e.app_id=p.app_id
 AND e.event_type IN ('followup_day_2','followup_day_7') AND e.status='queued' RETURNING e.id
)
SELECT EXISTS(SELECT 1 FROM revoked_legacy UNION ALL SELECT 1 FROM revoked_neon) AS revoked,
 ((SELECT count(*) FROM cancelled)+(SELECT count(*) FROM cancelled_native))::int AS cancelled`;

// Separate bearer namespace for newly generated native messages. Never write
// to legacy preferences or events while the historical sender is still active.
export const nativeUnsubscribeSql=`WITH matches AS MATERIALIZED (
 SELECT p.neon_user_id,p.app_id FROM public.slg_neon_app_email_preferences p
 WHERE p.unsubscribe_token=$1::uuid
 ), valid AS (
 SELECT m.neon_user_id,m.app_id FROM matches m
 WHERE (SELECT count(*) FROM matches)=1
 AND m.app_id IN ('better-eating','self-love-gym-free')
 AND NOT EXISTS(SELECT 1 FROM public.slg_app_email_preferences l WHERE l.unsubscribe_token=$1::uuid)
 AND EXISTS(SELECT 1 FROM slg_private.neon_app_email_events e WHERE e.neon_user_id=m.neon_user_id AND e.app_id=m.app_id AND e.event_type='welcome')
 ), revoked AS (
 UPDATE public.slg_neon_app_email_preferences p SET marketing_consent=false,followups_enabled=false,
 unsubscribed_at=COALESCE(p.unsubscribed_at,now()),updated_at=now()
 FROM valid v WHERE p.neon_user_id=v.neon_user_id AND p.app_id=v.app_id RETURNING p.neon_user_id,p.app_id
 ), cancelled AS (
 UPDATE slg_private.neon_app_email_events e SET status='cancelled',finished_at=now()
 FROM revoked p WHERE e.neon_user_id=p.neon_user_id AND e.app_id=p.app_id AND e.event_type IN ('followup_day_2','followup_day_7') AND e.status='queued' RETURNING e.id
 )
 SELECT EXISTS(SELECT 1 FROM revoked) AS revoked,(SELECT count(*)::int FROM cancelled) AS cancelled`;

export async function handleAppEmailUnsubscribe(req,env,query,{nativeOnly=false}={}){
 const origin=req.headers.get("Origin");
 const headers={"Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Vary":"Origin","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"content-type"};
 if(origin&&origins.has(origin))headers["Access-Control-Allow-Origin"]=origin;
 const reply=(body,status)=>Response.json(body,{status,headers});
 // Never redirect or silently cut over while the old sender can still run.
 if(nativeOnly?!nativeUnsubscribeEnabled(env):(env.ENABLE_APP_EMAIL_UNSUBSCRIBE!=="true"||env.APP_EMAIL_LEGACY_RETIRED!=="true"||env.STAGING_DATABASE_URL||env.SLG_APP_AUTH_RUNTIME==="staging"))return reply({error:"Preferences migration not active",code:"unsubscribe_disabled"},503);
 if(origin&&!origins.has(origin))return reply({error:"Origin not allowed"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply({error:"Method not allowed"},405);
 if(new URL(req.url).search)return reply({error:"Invalid request"},400);
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("Content-Type")||""))return reply({error:"Invalid request"},415);
 if(Number(req.headers.get("Content-Length")||0)>1024)return reply({error:"Invalid request"},413);
 try{
  const raw=await req.text();
  if(raw.length>1024)return reply({error:"Invalid request"},413);
  let data;try{data=JSON.parse(raw)}catch{return reply({error:"Invalid request"},400)}
  if(!data||typeof data!=="object"||Array.isArray(data)||Object.keys(data).length!==1||typeof data.token!=="string"||!tokenPattern.test(data.token))return reply({error:"Invalid preference link."},422);
  const rows=await query(nativeOnly?nativeUnsubscribeSql:unsubscribeSql,[data.token.toLowerCase()]);
  if(!Array.isArray(rows)||rows.length!==1||typeof rows[0].revoked!=="boolean")return reply({error:"Could not update preferences. Please try again."},503);
  if(!rows[0].revoked)return reply({error:"This preference link is invalid or has expired."},404);
  return reply({ok:true,message:"You are unsubscribed from follow-up emails for this app."},200);
 }catch{return reply({error:"Could not update preferences. Please try again."},503)}
}
