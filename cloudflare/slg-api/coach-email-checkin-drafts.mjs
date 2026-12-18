// Weekly review-only check-in drafts. No provider, approval or external links.
const CUTOVER="2026-12-18T11:45:00Z", WEEK=7*86400000;
const clean=x=>typeof x==="string"?x.trim():"";
const email=x=>clean(x).toLowerCase();
const validEmail=x=>x.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(x);
const stamp=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(x)?Date.parse(x):NaN;
const weekKey=ms=>{const d=new Date(ms);d.setUTCHours(0,0,0,0);d.setUTCDate(d.getUTCDate()+4-(d.getUTCDay()||7));const y=d.getUTCFullYear();return y+"-"+String(Math.ceil(((d.getTime()-Date.UTC(y,0,1))/86400000+1)/7)).padStart(2,"0");};
const defaults={en:{subject:"How are you feeling this week?",body:"Hi {{client_name}},\n\nJust checking in. How are you feeling about your goals this week? Reply and let us know how we can support you.\n\n{{coach_name}}"},es:{subject:"¿Cómo te has sentido esta semana?",body:"Hola {{client_name}},\n\nSolo queríamos saber cómo te sientes con tus metas esta semana. Responde y cuéntanos cómo podemos apoyarte.\n\n{{coach_name}}"}};
export function planCheckinDrafts({now,start=CUTOVER,owner,workspace,templates,existingKeys=[],logs=[]}={}){
 const at=stamp(now),cutoff=stamp(start),brand=clean(owner?.brand),ownerEmail=email(owner?.email);
 if(!Number.isFinite(at)||!Number.isFinite(cutoff)||cutoff>at||!brand||brand.length>120||!validEmail(ownerEmail)||!Array.isArray(workspace?.clients)||!Array.isArray(workspace?.checkins)||!Array.isArray(existingKeys)||!Array.isArray(logs))return [];
 const keys=new Set(existingKeys),drafts=[],clients=workspace.clients;
 for(const c of clients){
  const id=clean(c?.id),recipient=email(c?.email);
  if(!/^[A-Za-z0-9_-]{1,150}$/.test(id)||clients.filter(x=>clean(x?.id)===id).length!==1||clean(c?.status).toLowerCase()!=="active"||!validEmail(recipient)||recipient===ownerEmail)continue;
  const checks=workspace.checkins.filter(x=>String(x?.clientId??x?.client_id??"")===id);
  const times=checks.map(x=>stamp(x?.date??x?.created_at));
  if(times.some(t=>!Number.isFinite(t)||t>at))continue;
  const joined=stamp(c?.joined??c?.created_at);
  const base=checks.length?Math.max(...times):joined;
  if(!Number.isFinite(base)||base>at||base+WEEK>at)continue;
  const due=base+Math.floor((at-base)/WEEK)*WEEK;
  if(due<cutoff)continue;
  const key="checkin_reminder:"+id+":"+weekKey(due);
  if(keys.has(key)||logs.some(x=>x?.event_key===key))continue;
  const locale=c.locale==="es"?"es":"en",custom=templates?.checkin_reminder?.[locale];
  const tpl=typeof custom?.subject==="string"&&typeof custom?.body==="string"?custom:defaults[locale];
  const render=v=>v.replaceAll("{{client_name}}",()=>clean(c.name)||(locale==="en"?"there":"")).replaceAll("{{coach_name}}",()=>brand).trim();
  const subject=render(tpl.subject),body=render(tpl.body);
  if(!subject||subject.length>200||/[\r\n]/.test(subject)||!body||body.length>12000||/\{\{[^}]+\}\}/.test(subject+" "+body))continue;
  drafts.push({event_key:key,event_type:"checkin_reminder",recipient,subject,body,locale,scheduled_at:new Date(due).toISOString()});keys.add(key);
 }
 return drafts;
}
// Require verified mapped identity, current paid membership and an explicit preference.
// The same predicate is evaluated again on insert.
const eligible=`SELECT a.id AS coach_id,lower(btrim(a.email)) AS email,a.raw_user_meta_data AS metadata,w.workspace
 FROM auth.users a
 JOIN slg_private.auth_identity_map m ON m.legacy_user_id=a.id AND m.mapping_status='verified'
 JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id AND u."emailVerified"=true AND coalesce(u.banned,false)=false AND lower(btrim(u.email))=lower(btrim(a.email))
 JOIN public.coach_workspaces w ON w.user_id=a.id
 JOIN public.coach_email_preferences p ON p.coach_id=a.id AND p.checkin_reminders=true
 WHERE a.email_confirmed_at IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.coach_subscriptions s JOIN public.slg_billing_prices bp ON bp.stripe_price_id=s.price_id AND bp.status IN ('active','legacy') WHERE lower(btrim(s.email))=lower(btrim(a.email)) AND s.status IN ('active','trialing') AND s.checkout_verified=true AND s.current_period_end>now())
 AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.legacy_user_id=a.id)=1
 AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.neon_auth_user_id=u.id)=1
 AND (SELECT count(*) FROM neon_auth."user" x WHERE lower(btrim(x.email))=lower(btrim(u.email)))=1`;
export const checkinSnapshotSql=`WITH eligible AS MATERIALIZED (${eligible})
 SELECT e.coach_id::text,e.email,e.metadata::text AS metadata_snapshot,e.workspace::text AS workspace_snapshot,to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS observed_at,
 COALESCE((SELECT jsonb_agg(q.event_key) FROM public.coach_email_queue q WHERE q.coach_id=e.coach_id),'[]'::jsonb) AS existing_keys,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('event_key',l.event_key)) FROM public.coach_email_log l WHERE l.coach_id=e.coach_id),'[]'::jsonb) AS logs
 FROM eligible e ORDER BY e.coach_id LIMIT 51`;
export const checkinPersistSql=`WITH eligible AS MATERIALIZED (${eligible} AND a.id=$1::uuid), drafts AS (
 SELECT * FROM jsonb_to_recordset($4::jsonb) d(event_key text,event_type text,recipient text,subject text,body text,locale text,scheduled_at timestamptz)
 ), inserted AS (
 INSERT INTO public.coach_email_queue(coach_id,event_key,event_type,recipient,subject,body,locale,scheduled_at,next_attempt_at,status,attempt_count,approved_at,approved_by)
 SELECT e.coach_id,d.event_key,'checkin_reminder',d.recipient,d.subject,d.body,d.locale,d.scheduled_at,d.scheduled_at,'needs_review',0,NULL,NULL
 FROM eligible e CROSS JOIN drafts d
 WHERE (SELECT count(*) FROM eligible)=1 AND e.workspace=$2::jsonb AND e.metadata=$3::jsonb
 AND d.event_type='checkin_reminder' AND d.locale IN ('en','es') AND length(d.recipient) BETWEEN 3 AND 254 AND d.recipient=lower(btrim(d.recipient))
 AND d.recipient<>e.email AND length(d.subject) BETWEEN 1 AND 200 AND length(d.body) BETWEEN 1 AND 12000
 AND d.scheduled_at >= $5::timestamptz AND d.scheduled_at <= now() AND d.scheduled_at>now()-interval '7 days'
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(e.workspace->'clients')='array' THEN e.workspace->'clients' ELSE '[]'::jsonb END) c
 WHERE d.event_key='checkin_reminder:'||(c->>'id')||':'||to_char(d.scheduled_at AT TIME ZONE 'UTC','IYYY-IW') AND lower(btrim(c->>'email'))=d.recipient AND lower(btrim(c->>'status'))='active')
 AND NOT EXISTS(SELECT 1 FROM public.coach_email_accounts a WHERE a.coach_id=e.coach_id AND lower(btrim(a.email))=d.recipient)
 AND NOT EXISTS(SELECT 1 FROM public.coach_email_log l WHERE l.coach_id=e.coach_id AND l.event_key=d.event_key)
 AND NOT EXISTS(SELECT 1 FROM slg_private.coach_email_deliveries l WHERE l.coach_id=e.coach_id AND lower(btrim(l.recipient))=d.recipient AND l.created_at>=d.scheduled_at AND l.status IN ('pending','processing','sent','needs_review'))
 ON CONFLICT (coach_id,event_key) DO NOTHING RETURNING id
 ) SELECT count(*)::int AS inserted FROM inserted`;
export async function runCheckinDrafts(env,query){
 if(env.SLG_APP_AUTH_RUNTIME!=="production"||env.STAGING_DATABASE_URL||!["audit","drafts"].includes(env.ENABLE_COACH_EMAIL_DRAFT_CRON))return {mode:"disabled"};
 // Independently gated: do not use new-client approval flags to authorize check-in writes.
 const mode=env.ENABLE_COACH_CHECKIN_DRAFTS==="true"&&env.COACH_EMAIL_DRAFT_RUNTIME_VERIFIED==="true"?"drafts":"audit";
 const rows=await query(checkinSnapshotSql,[]);
 if(!Array.isArray(rows)||rows.length>50||new Set(rows.map(x=>x.coach_id)).size!==rows.length)return {mode:"blocked"};
 let planned=0,inserted=0,reviewErrors=0;
 for(const row of rows){
  try{
   if(!/^[0-9a-f-]{36}$/i.test(row.coach_id))throw Error("Invalid owner");
   const meta=JSON.parse(row.metadata_snapshot);
   const drafts=planCheckinDrafts({now:row.observed_at,owner:{email:row.email,brand:meta?.coach_business_profile?.name},workspace:JSON.parse(row.workspace_snapshot),templates:meta?.coach_email_templates,existingKeys:row.existing_keys,logs:row.logs});
   planned+=drafts.length;
   if(mode==="drafts"&&drafts.length){const result=await query(checkinPersistSql,[row.coach_id,row.workspace_snapshot,row.metadata_snapshot,JSON.stringify(drafts),CUTOVER]);const n=Number(result[0]?.inserted);if(result.length!==1||!Number.isInteger(n)||n<0||n>drafts.length)throw Error("Unconfirmed insert");inserted+=n;}
  }catch{reviewErrors++;}
 }
 return {mode,owners:rows.length,planned,inserted,reviewErrors};
}
