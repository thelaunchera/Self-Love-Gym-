import {workoutOwnerSql} from "./coach-workout-route.mjs";
const origin="https://gym.thelaunchera.com",uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, content-type","Cache-Control":"no-store","Referrer-Policy":"no-referrer","Vary":"Origin"};
const out=(v,status=200)=>Response.json(v,{status,headers});
// Reuse the existing verified owner predicate, then recheck the exact saved workspace.
export const visitIssueSql=`WITH eligible AS MATERIALIZED (${workoutOwnerSql}), chosen AS (
 SELECT e."ownerId"::uuid AS owner_id FROM eligible e
 WHERE (SELECT count(*) FROM eligible)=1 AND e."ownerId"=$2 AND e.workspace=$3::jsonb
 AND ($6::date+$7::time) AT TIME ZONE 'America/New_York' > now()
 ), saved AS (
 INSERT INTO public.coach_visit_rsvps(coach_id,session_id,client_id,visit_date,visit_time,token_hash)
 SELECT owner_id,$4,$5,$6::date,$7::time,$8 FROM chosen
 ON CONFLICT(coach_id,session_id) DO UPDATE SET client_id=excluded.client_id,visit_date=excluded.visit_date,visit_time=excluded.visit_time,token_hash=excluded.token_hash,status='Pending',attendance_status='Scheduled',issued_at=now(),responded_at=NULL,sent_at=NULL
 WHERE public.coach_visit_rsvps.attendance_status='Scheduled'
 AND public.coach_visit_rsvps.status='Pending'
 RETURNING id
 ) SELECT count(*)::int AS saved FROM saved`;
export async function handleCoachVisitIssue(req,env,{authenticate,query}={}){
 if(req.headers.get("Origin")!==origin)return out({error:"forbidden"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return out({error:"method"},405);
 if(env.SLG_APP_AUTH_RUNTIME!=="production"||env.STAGING_DATABASE_URL)return out({error:"unavailable"},503);
 if(new URL(req.url).search||req.headers.has("Cookie")||!/^application\/json(?:\s*;|$)/i.test(req.headers.get("Content-Type")||""))return out({error:"invalid_request"},400);
 try{
  const subject=await authenticate(req);if(!uuid.test(subject??""))return out({error:"unauthorized"},401);
  const raw=await req.text();if(raw.length>512)return out({error:"invalid_request"},400);
  let d;try{d=JSON.parse(raw)}catch{return out({error:"invalid_request"},400)}
  if(!d||typeof d!=="object"||Array.isArray(d)||Object.keys(d).some(k=>!["expectedOwnerId","sessionId"].includes(k))||!uuid.test(d.expectedOwnerId??"")||typeof d.sessionId!=="string"||!d.sessionId.trim()||d.sessionId.trim()!==d.sessionId||d.sessionId.length>100)return out({error:"invalid_request"},400);
  const owners=await query(workoutOwnerSql,[subject]);if(owners.length!==1||owners[0].ownerId!==d.expectedOwnerId)return out({error:"forbidden"},403);
  const w=owners[0].workspace,ss=Array.isArray(w?.sessions)?w.sessions.filter(s=>s?.id===d.sessionId):[];
  if(ss.length!==1)return out({error:"session_unavailable"},404);
  const s=ss[0],cs=Array.isArray(w?.clients)?w.clients.filter(c=>c?.id===s.clientId):[];
  if(cs.length!==1||typeof s.clientId!=="string"||!s.clientId.trim()||s.clientId.length>100||String(cs[0].status).trim().toLowerCase()!=="active"||String(s.attendance??s.status??"Scheduled").trim().toLowerCase()!=="scheduled")return out({error:"session_unavailable"},409);
  if(typeof s.date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(s.date)||!Number.isFinite(Date.parse(s.date))||new Date(s.date).toISOString().slice(0,10)!==s.date||typeof s.startTime!=="string"||!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.startTime))return out({error:"invalid_schedule"},409);
  const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token))),x=>x.toString(16).padStart(2,"0")).join("");
  const result=await query(visitIssueSql,[subject,d.expectedOwnerId,JSON.stringify(w),d.sessionId,s.clientId,s.date,s.startTime,hash]);
  if(result.length!==1||Number(result[0].saved)!==1)return out({error:"visit_changed_or_already_answered"},409);
  return out({ok:true,ownerId:d.expectedOwnerId,url:origin+"/apps/self-love-gym/?visit="+token});
 }catch{return out({error:"invitation_unavailable"},503);}
}
