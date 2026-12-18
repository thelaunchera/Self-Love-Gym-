// Session reminders are private review drafts, never automatic outbound delivery.
const CUTOVER="2026-12-18T11:45:00Z", DAY=86400000;
const origin="https://gym.thelaunchera.com/apps/self-love-gym/?visit=";
const clean=x=>typeof x==="string"?x.trim():"";
const email=x=>clean(x).toLowerCase();
const validEmail=x=>x.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(x);
const identifier=x=>/^[A-Za-z0-9_-]{1,100}$/.test(x);
const format=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
// RSVP dates are currently New York wall-clock dates. Reject nonexistent or
// ambiguous DST times instead of making an incorrect appointment promise.
export function sessionStart(date,time){
 if(typeof date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||typeof time!=="string"||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return NaN;
 const wall=Date.parse(date+"T"+time+":00Z");
 const candidates=[4,5].map(h=>wall+h*3600000).filter(ms=>{
  const p=Object.fromEntries(format.formatToParts(new Date(ms)).map(x=>[x.type,x.value]));
  return p.year+"-"+p.month+"-"+p.day===date&&p.hour+":"+p.minute===time;
 });
 return candidates.length===1?candidates[0]:NaN;
}
const defaults={en:{subject:"A reminder about your coaching session",body:"Hi {{client_name}},\n\nYour next session is on {{session_date}}. Please confirm whether you can attend:\n\n{{rsvp_url}}\n\n{{coach_name}}"},es:{subject:"Recordatorio de tu sesión de entrenamiento",body:"Hola {{client_name}},\n\nTu próxima sesión es el {{session_date}}. Confirma si podrás asistir:\n\n{{rsvp_url}}\n\n{{coach_name}}"}};
export function planSessionDrafts({now,start=CUTOVER,owner,timezone,workspace,templates,existingKeys=[],logs=[],rsvpSessionIds=[]}={}){
 const at=Date.parse(now),cutoff=Date.parse(start),brand=clean(owner?.brand),ownerEmail=email(owner?.email);
 if(timezone!=="America/New_York"||!Number.isFinite(at)||!Number.isFinite(cutoff)||at<cutoff||!brand||brand.length>120||/[\r\n]/.test(brand)||!validEmail(ownerEmail)||!Array.isArray(workspace?.sessions)||!Array.isArray(workspace?.clients)||!Array.isArray(existingKeys)||!Array.isArray(logs)||!Array.isArray(rsvpSessionIds))return [];
 const keys=new Set(existingKeys),drafts=[];
 for(const s of workspace.sessions){
  const id=clean(s?.id),clientId=clean(s?.clientId??s?.client_id);
  if(!identifier(id)||!identifier(clientId)||workspace.sessions.filter(x=>clean(x?.id)===id).length!==1||clean(s.attendance??s.status??"Scheduled").toLowerCase()!=="scheduled")continue;
  const matches=workspace.clients.filter(c=>clean(c?.id)===clientId);if(matches.length!==1)continue;
  const c=matches[0],recipient=email(c.email);
  if(clean(c.status).toLowerCase()!=="active"||!validEmail(recipient)||recipient===ownerEmail||c.emailConsent===false||c.unsubscribed===true)continue;
  const time=s.startTime??s.time,ms=sessionStart(s.date,time),due=ms-DAY;
  if(!Number.isFinite(ms)||ms<=at||due>at||due<cutoff)continue;
  const key="session_reminder:"+id;
  if(keys.has(key)||logs.some(l=>l?.event_key===key)||rsvpSessionIds.includes(id))continue;
  const locale=c.locale==="es"?"es":"en",custom=templates?.attendance?.[locale]??templates?.session_reminder?.[locale];
  const tpl=typeof custom?.subject==="string"&&typeof custom?.body==="string"?custom:defaults[locale];
  const label=new Intl.DateTimeFormat(locale==="es"?"es-US":"en-US",{timeZone:"America/New_York",weekday:"long",month:"long",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(new Date(ms));
  const render=v=>v.replaceAll("{{client_name}}",()=>clean(c.name)||(locale==="en"?"there":"")).replaceAll("{{coach_name}}",()=>brand).replaceAll("{{session_date}}",()=>label).trim();
  const subject=render(tpl.subject);let body=render(tpl.body);
  if(!body.includes("{{rsvp_url}}"))body+="\n\n"+(locale==="es"?"Confirma tu asistencia aquí:":"Confirm your attendance here:")+"\n{{rsvp_url}}";
  if(!subject||subject.length>200||/[\r\n]/.test(subject)||/\{\{[^}]+\}\}/.test(subject)||!body||body.length>11800||body.split("{{rsvp_url}}").length!==2||/\{\{[^}]+\}\}/.test(body.replace("{{rsvp_url}}","")))continue;
  drafts.push({event_key:key,event_type:"session_reminder",session_id:id,client_id:clientId,visit_date:s.date,visit_time:time,recipient,subject,body,locale,scheduled_at:new Date(due).toISOString()});keys.add(key);
 }
 return drafts;
}
// Match the existing verified membership/identity criteria; no admin or
// unverified identity exemption for scheduled email generation.
const eligible=`SELECT a.id AS coach_id,lower(btrim(a.email)) AS email,a.raw_user_meta_data AS metadata,w.workspace,p.timezone
 FROM auth.users a
 JOIN slg_private.auth_identity_map m ON m.legacy_user_id=a.id AND m.mapping_status='verified'
 JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id AND u."emailVerified"=true AND coalesce(u.banned,false)=false AND lower(btrim(u.email))=lower(btrim(a.email))
 JOIN public.coach_workspaces w ON w.user_id=a.id
 JOIN public.coach_email_preferences p ON p.coach_id=a.id AND p.session_reminders=true AND p.timezone='America/New_York'
 WHERE a.email_confirmed_at IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.coach_subscriptions s JOIN public.slg_billing_prices bp ON bp.stripe_price_id=s.price_id AND bp.status IN ('active','legacy') WHERE lower(btrim(s.email))=lower(btrim(a.email)) AND s.status IN ('active','trialing') AND s.checkout_verified=true AND s.current_period_end>now())
 AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.legacy_user_id=a.id)=1
 AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.neon_auth_user_id=u.id)=1
 AND (SELECT count(*) FROM neon_auth."user" x WHERE lower(btrim(x.email))=lower(btrim(u.email)))=1`;
export const sessionSnapshotSql=`WITH eligible AS MATERIALIZED (${eligible})
 SELECT e.coach_id::text,e.email,e.timezone,e.metadata::text AS metadata_snapshot,e.workspace::text AS workspace_snapshot,to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS observed_at,
 COALESCE((SELECT jsonb_agg(q.event_key) FROM public.coach_email_queue q WHERE q.coach_id=e.coach_id),'[]'::jsonb) AS existing_keys,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('event_key',l.event_key)) FROM public.coach_email_log l WHERE l.coach_id=e.coach_id),'[]'::jsonb) AS logs,
 COALESCE((SELECT jsonb_agg(v.session_id) FROM public.coach_visit_rsvps v WHERE v.coach_id=e.coach_id),'[]'::jsonb) AS rsvp_session_ids
 FROM eligible e ORDER BY e.coach_id LIMIT 51`;
// A new invitation and its review draft are persisted together. Never overwrite
// manually issued invitations, prior delivery attempts, or a response.
export const sessionPersistSql=`WITH eligible AS MATERIALIZED (${eligible} AND a.id=$1::uuid), drafts AS (
 SELECT * FROM jsonb_to_recordset($4::jsonb) d(event_key text,event_type text,session_id text,client_id text,visit_date date,visit_time time,recipient text,subject text,body text,locale text,scheduled_at timestamptz,token_hash text)
 ), chosen AS MATERIALIZED (
 SELECT e.coach_id,d.* FROM eligible e CROSS JOIN drafts d
 WHERE (SELECT count(*) FROM eligible)=1 AND e.workspace=$2::jsonb AND e.metadata=$3::jsonb
 AND d.event_type='session_reminder' AND d.event_key='session_reminder:'||d.session_id AND d.locale IN ('en','es')
 AND length(d.recipient) BETWEEN 3 AND 254 AND d.recipient=lower(btrim(d.recipient)) AND d.recipient<>e.email
 AND length(d.subject) BETWEEN 1 AND 200 AND length(d.body) BETWEEN 1 AND 12000 AND d.token_hash ~ '^[a-f0-9]{64}$'
 AND d.scheduled_at >= $5::timestamptz AND d.scheduled_at <= now()
 AND ((d.visit_date+d.visit_time) AT TIME ZONE 'America/New_York') > now()
 AND ((d.visit_date+d.visit_time) AT TIME ZONE 'America/New_York') - interval '24 hours'=d.scheduled_at
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(e.workspace->'sessions')='array' THEN e.workspace->'sessions' ELSE '[]'::jsonb END) s
 WHERE s->>'id'=d.session_id AND coalesce(s->>'clientId',s->>'client_id')=d.client_id AND s->>'date'=d.visit_date::text AND coalesce(s->>'startTime',s->>'time')=to_char(d.visit_time,'HH24:MI') AND lower(btrim(coalesce(s->>'attendance',s->>'status','Scheduled')))='scheduled')
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(e.workspace->'clients')='array' THEN e.workspace->'clients' ELSE '[]'::jsonb END) c
 WHERE c->>'id'=d.client_id AND lower(btrim(c->>'email'))=d.recipient AND lower(btrim(c->>'status'))='active' AND coalesce(c->>'emailConsent','')<>'false' AND coalesce(c->>'unsubscribed','')<>'true')
 AND NOT EXISTS(SELECT 1 FROM public.coach_email_accounts a WHERE a.coach_id=e.coach_id AND lower(btrim(a.email))=d.recipient)
 AND NOT EXISTS(SELECT 1 FROM public.coach_email_queue q WHERE q.coach_id=e.coach_id AND q.event_key=d.event_key)
 AND NOT EXISTS(SELECT 1 FROM public.coach_email_log l WHERE l.coach_id=e.coach_id AND l.event_key=d.event_key)
 ), invitations AS (
 INSERT INTO public.coach_visit_rsvps(coach_id,session_id,client_id,visit_date,visit_time,token_hash)
 SELECT coach_id,session_id,client_id,visit_date,visit_time,token_hash FROM chosen
 ON CONFLICT(coach_id,session_id) DO NOTHING RETURNING coach_id,session_id,token_hash
 ), inserted AS (
 INSERT INTO public.coach_email_queue(coach_id,event_key,event_type,recipient,subject,body,locale,scheduled_at,next_attempt_at,status,attempt_count,approved_at,approved_by)
 SELECT c.coach_id,c.event_key,c.event_type,c.recipient,c.subject,c.body,c.locale,c.scheduled_at,c.scheduled_at,'needs_review',0,NULL,NULL
 FROM chosen c JOIN invitations i USING(coach_id,session_id,token_hash)
 ON CONFLICT(coach_id,event_key) DO NOTHING RETURNING id
 ) SELECT count(*)::int AS inserted FROM inserted`;
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
export async function runSessionDrafts(env,query){
 if(env.SLG_APP_AUTH_RUNTIME!=="production"||env.STAGING_DATABASE_URL||!["audit","drafts"].includes(env.ENABLE_COACH_EMAIL_DRAFT_CRON))return {mode:"disabled"};
 const mode=env.ENABLE_COACH_SESSION_DRAFTS==="true"&&env.COACH_EMAIL_DRAFT_RUNTIME_VERIFIED==="true"?"drafts":"audit";
 const rows=await query(sessionSnapshotSql,[]);
 if(!Array.isArray(rows)||rows.length>50||new Set(rows.map(x=>x.coach_id)).size!==rows.length)return {mode:"blocked"};
 let planned=0,inserted=0,reviewErrors=0;
 for(const row of rows){
  try{
   if(!/^[0-9a-f-]{36}$/i.test(row.coach_id))throw Error("Invalid owner");
   const meta=JSON.parse(row.metadata_snapshot),drafts=planSessionDrafts({now:row.observed_at,owner:{email:row.email,brand:meta?.coach_business_profile?.name},timezone:row.timezone,workspace:JSON.parse(row.workspace_snapshot),templates:meta?.coach_email_templates,existingKeys:row.existing_keys,logs:row.logs,rsvpSessionIds:row.rsvp_session_ids});
   planned+=drafts.length;
   if(mode==="drafts"&&drafts.length){
    const payload=[];
    for(const d of drafts){
     const token=hex(crypto.getRandomValues(new Uint8Array(32))),token_hash=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token))));
     payload.push({...d,body:d.body.replace("{{rsvp_url}}",origin+token),token_hash});
    }
    const result=await query(sessionPersistSql,[row.coach_id,row.workspace_snapshot,row.metadata_snapshot,JSON.stringify(payload),CUTOVER]);
    const n=Number(result[0]?.inserted);if(result.length!==1||!Number.isInteger(n)||n<0||n>drafts.length)throw Error("Unconfirmed insert");inserted+=n;
   }
  }catch{reviewErrors++;}
 }
 return {mode,owners:rows.length,planned,inserted,reviewErrors};
}
