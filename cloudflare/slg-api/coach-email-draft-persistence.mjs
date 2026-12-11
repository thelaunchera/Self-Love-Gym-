import {planCoachNewClientDrafts} from "./coach-email-draft-plan.mjs";

// Private server-side adapter. No HTTP route, no provider, no approval or scheduled delivery.
// The same verified membership/identity predicate is evaluated at read AND insert.
const eligible=`SELECT a.id AS coach_id, lower(btrim(a.email)) AS email, a.raw_user_meta_data AS metadata,
 w.workspace, p.new_client_followups
 FROM auth.users a
 JOIN slg_private.auth_identity_map m ON m.legacy_user_id=a.id AND m.mapping_status='verified'
 JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id AND u."emailVerified"=true AND COALESCE(u.banned,false)=false
 AND lower(btrim(u.email))=lower(btrim(a.email))
 JOIN public.coach_workspaces w ON w.user_id=a.id
 JOIN public.coach_email_preferences p ON p.coach_id=a.id AND p.new_client_followups=true
 WHERE a.id=$1::uuid AND a.email_confirmed_at IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.coach_subscriptions s JOIN public.slg_billing_prices bp ON bp.stripe_price_id=s.price_id AND bp.status IN ('active','legacy')
 WHERE s.email=lower(btrim(a.email)) AND s.status IN ('active','trialing') AND s.checkout_verified=true AND s.current_period_end>now())
 AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.legacy_user_id=a.id)=1
 AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.neon_auth_user_id=u.id)=1
 AND (SELECT count(*) FROM neon_auth."user" x WHERE lower(btrim(x.email))=lower(btrim(u.email)))=1`;
export const coachDraftSnapshotSql=`WITH eligible AS MATERIALIZED (${eligible})
 SELECT e.coach_id,e.email,e.metadata::text AS metadata_snapshot,e.workspace::text AS workspace_snapshot,now()::text AS observed_at,
 COALESCE((SELECT jsonb_agg(q.event_key) FROM public.coach_email_queue q WHERE q.coach_id=e.coach_id),'[]'::jsonb) AS existing_keys,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('event_key',l.event_key,'recipient',l.recipient,'sent_at',l.sent_at)) FROM public.coach_email_log l WHERE l.coach_id=e.coach_id),'[]'::jsonb) AS logs
 FROM eligible e WHERE (SELECT count(*) FROM eligible)=1`;
export const coachDraftPersistSql=`WITH eligible AS MATERIALIZED (${eligible}), drafts AS (
 SELECT * FROM jsonb_to_recordset($4::jsonb) d(event_key text,event_type text,recipient text,subject text,body text,locale text,scheduled_at timestamptz)
 ), inserted AS (
 INSERT INTO public.coach_email_queue(coach_id,event_key,event_type,recipient,subject,body,locale,scheduled_at,next_attempt_at,status,attempt_count,approved_at,approved_by)
 SELECT e.coach_id,d.event_key,'new_client',d.recipient,d.subject,d.body,d.locale,d.scheduled_at,d.scheduled_at,'needs_review',0,NULL,NULL
 FROM eligible e CROSS JOIN drafts d
 WHERE (SELECT count(*) FROM eligible)=1 AND e.workspace=$2::jsonb AND e.metadata=$3::jsonb
 AND d.event_type='new_client' AND left(d.event_key,11)='new_client:' AND length(d.event_key) BETWEEN 12 AND 191
 AND d.locale IN ('en','es') AND length(d.recipient) BETWEEN 3 AND 254 AND d.recipient=lower(btrim(d.recipient))
 AND d.recipient<>e.email AND length(d.subject) BETWEEN 1 AND 200 AND length(d.body) BETWEEN 1 AND 12000
 AND d.scheduled_at>=($5::timestamptz+interval '24 hours') AND d.scheduled_at<=now()
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(e.workspace->'clients')='array' THEN e.workspace->'clients' ELSE '[]'::jsonb END) c
 WHERE 'new_client:'||(c->>'id')=d.event_key AND lower(btrim(c->>'email'))=d.recipient
 AND lower(btrim(COALESCE(c->>'status',''))) NOT IN ('paused','cancelled','canceled','inactive','archived'))
 AND NOT EXISTS(SELECT 1 FROM public.coach_email_accounts a WHERE a.coach_id=e.coach_id AND lower(btrim(a.email))=d.recipient)
 AND NOT EXISTS(SELECT 1 FROM public.coach_email_log l WHERE l.coach_id=e.coach_id AND (l.event_key=d.event_key OR (lower(btrim(l.recipient))=d.recipient AND l.sent_at>=d.scheduled_at-interval '24 hours')))
 AND NOT EXISTS(SELECT 1 FROM slg_private.coach_email_deliveries l WHERE l.coach_id=e.coach_id AND lower(btrim(l.recipient))=d.recipient AND l.created_at>=d.scheduled_at-interval '24 hours' AND l.status IN ('pending','processing','sent','needs_review'))
 ON CONFLICT (coach_id,event_key) DO NOTHING RETURNING id
 ) SELECT count(*)::int AS inserted FROM inserted`;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export async function prepareCoachNewClientDrafts(query,{ownerId,start,mode="audit"}={}){
 if(typeof query!=="function"||!UUID.test(ownerId??"")||typeof start!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(start)||!Number.isFinite(Date.parse(start))||!["audit","drafts"].includes(mode))throw Error("Invalid private draft planner request");
 const rows=await query(coachDraftSnapshotSql,[ownerId]);
 if(rows.length===0)return {planned:0,inserted:0};
 if(rows.length!==1||rows[0].coach_id!==ownerId)throw Error("Ambiguous coach identity");
 const row=rows[0],meta=JSON.parse(row.metadata_snapshot),workspace=JSON.parse(row.workspace_snapshot);
 const drafts=planCoachNewClientDrafts({now:row.observed_at,start,coach:{verified:true,activeMembership:true,email:row.email,brand:meta?.coach_business_profile?.name},preferences:{new_client_followups:true},workspace:{...workspace,emailTemplates:meta?.coach_email_templates},existingKeys:row.existing_keys,logs:row.logs}).filter(d=>d.recipient.length<=254);
 if(mode==="audit"||drafts.length===0)return {planned:drafts.length,inserted:0};
 const result=await query(coachDraftPersistSql,[ownerId,row.workspace_snapshot,row.metadata_snapshot,JSON.stringify(drafts),start]);
 const count=Number(result[0]?.inserted);
 if(result.length!==1||!Number.isInteger(count)||count<0||count>drafts.length)throw Error("Draft persistence not confirmed");
 return {planned:drafts.length,inserted:count};
}
