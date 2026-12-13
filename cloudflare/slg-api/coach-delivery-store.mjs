// Private queue adapter. Not connected to a scheduled handler yet.
// Before deployment, isolate the legacy generic Neon claim RPC from native rows
// and certify authoritative inbound reply coverage. Do not enable approval early.
// Keep current eligibility predicates aligned with coach-draft-approval.js.
const eligibility=` AND EXISTS (
  SELECT 1 FROM auth.users a
  JOIN slg_private.auth_identity_map m ON m.legacy_user_id=a.id AND m.mapping_status='verified'
  JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id AND u."emailVerified"=true
   AND COALESCE(u.banned,false)=false AND lower(btrim(u.email))=lower(btrim(a.email))
  JOIN public.coach_email_preferences p ON p.coach_id=a.id AND p.new_client_followups=true
  JOIN public.coach_workspaces w ON w.user_id=a.id
  WHERE a.id=q.coach_id AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))<>q.recipient
  AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.legacy_user_id=a.id)=1
  AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.neon_auth_user_id=u.id)=1
  AND (SELECT count(*) FROM neon_auth."user" x WHERE lower(btrim(x.email))=lower(btrim(u.email)))=1
  AND EXISTS(SELECT 1 FROM public.coach_subscriptions s
   JOIN public.slg_billing_prices bp ON bp.stripe_price_id=s.price_id AND bp.status IN ('active','legacy')
   WHERE s.email=lower(btrim(a.email)) AND s.checkout_verified=true AND s.status IN ('active','trialing') AND s.current_period_end>now())
  AND (SELECT count(*) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.workspace->'clients')='array' THEN w.workspace->'clients' ELSE '[]'::jsonb END) c WHERE 'new_client:'||(c->>'id')=q.event_key)=1
  AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.workspace->'clients')='array' THEN w.workspace->'clients' ELSE '[]'::jsonb END) c
   WHERE 'new_client:'||(c->>'id')=q.event_key AND lower(btrim(c->>'email'))=q.recipient
   AND lower(btrim(COALESCE(c->>'status',''))) NOT IN ('paused','cancelled','canceled','inactive','archived'))
 )
 AND NOT EXISTS(SELECT 1 FROM public.coach_email_accounts a WHERE a.coach_id=q.coach_id AND lower(btrim(a.email))=q.recipient)
 AND NOT EXISTS(SELECT 1 FROM public.coach_email_log l WHERE l.coach_id=q.coach_id AND (l.event_key=q.event_key OR (lower(btrim(l.recipient))=q.recipient AND l.sent_at>=q.scheduled_at-interval '24 hours')))
 AND NOT EXISTS(SELECT 1 FROM slg_private.coach_email_deliveries l WHERE l.coach_id=q.coach_id AND lower(btrim(l.recipient))=q.recipient AND l.created_at>=q.scheduled_at-interval '24 hours' AND l.status IN ('pending','processing','sent','needs_review'))`;
const cohort=`q.event_type='new_client' AND q.created_at >= $1::timestamptz
 AND q.scheduled_at >= $1::timestamptz+interval '24 hours'
 AND q.approved_at IS NOT NULL AND q.approved_by=q.coach_id
 AND q.approved_at>=q.created_at AND q.sent_at IS NULL AND q.provider_message_id IS NULL
 AND q.scheduled_at<=now() AND q.next_attempt_at<=now()`;
const snapshot=`q.id::text AS id,q.coach_id::text AS coach_id,q.event_type,q.status,q.attempt_count,
 q.approved_by::text AS approved_by,q.approved_at::text AS approved_at,q.locked_at::text AS locked_at,
 q.sent_at::text AS sent_at,q.provider_message_id,q.recipient,q.subject,q.body,q.locale,q.approved_design_snapshot,
 lower(btrim(a.email)) AS reply_to,a.raw_user_meta_data->'coach_business_profile'->>'name' AS brand,
 c.client_created_at`;
const joins=`JOIN auth.users a ON a.id=q.coach_id
 JOIN public.coach_workspaces w ON w.user_id=q.coach_id
 CROSS JOIN LATERAL (SELECT x->>'created_at' AS client_created_at
 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.workspace->'clients')='array' THEN w.workspace->'clients' ELSE '[]'::jsonb END) x
 WHERE 'new_client:'||(x->>'id')=q.event_key AND lower(btrim(x->>'email'))=q.recipient) c`;
export const coachDeliveryClaimSql=`WITH picked AS (
 SELECT q.id FROM public.coach_email_queue q WHERE ${cohort}
 AND q.status='pending' AND q.attempt_count=0 AND q.locked_at IS NULL
 ${eligibility}
 ORDER BY q.scheduled_at,q.id LIMIT 1 FOR UPDATE OF q SKIP LOCKED
 ) UPDATE public.coach_email_queue q SET status='sending',attempt_count=1,locked_at=now(),last_error=NULL
 FROM picked p WHERE q.id=p.id RETURNING q.id::text AS id,q.locked_at::text AS locked_at`;
export const coachDeliveryReadSql=`SELECT ${snapshot} FROM public.coach_email_queue q ${joins}
 WHERE ${cohort} AND q.id=$2::uuid AND q.locked_at=$3::timestamptz
 AND q.status='sending' AND q.attempt_count=1 ${eligibility}`;
export const coachDeliveryFinishSql=`WITH finished AS (
 UPDATE public.coach_email_queue q SET status=CASE WHEN $4='accepted' THEN 'sent' ELSE 'needs_review' END,
 sent_at=CASE WHEN $4='accepted' THEN now() ELSE NULL END,
 provider_message_id=CASE WHEN $4='accepted' THEN $5 ELSE NULL END,
 locked_at=NULL,last_error=CASE WHEN $4='accepted' THEN NULL ELSE $6 END
 WHERE q.id=$2::uuid AND q.event_type='new_client' AND q.created_at >= $1::timestamptz
 AND q.status='sending' AND q.attempt_count=1 AND q.locked_at=$3::timestamptz
 AND q.approved_by=q.coach_id AND q.sent_at IS NULL AND q.provider_message_id IS NULL
 AND (($4='accepted' AND length($5::text) BETWEEN 1 AND 200) OR ($4='needs_review' AND $5::text IS NULL))
 RETURNING q.id,q.coach_id,q.recipient,q.subject,q.event_key,q.sent_at,q.provider_message_id
 ), receipt AS (
 INSERT INTO public.coach_email_log(coach_id,recipient,subject,event_key,provider_message_id,status,sent_at)
 SELECT coach_id,recipient,subject,event_key,provider_message_id,'sent',sent_at FROM finished WHERE $4='accepted'
 RETURNING id
 ) SELECT (SELECT count(*)::int FROM finished) AS finished,(SELECT count(*)::int FROM receipt) AS receipts`;
export const coachDeliveryExpiredSql=`UPDATE public.coach_email_queue q SET status='needs_review',locked_at=NULL,last_error='delivery_outcome_unconfirmed'
 WHERE q.event_type='new_client' AND q.created_at >= $1::timestamptz AND q.status='sending'
 AND q.attempt_count=1 AND q.locked_at<now()-interval '15 minutes' AND q.sent_at IS NULL
 AND q.provider_message_id IS NULL AND q.approved_by=q.coach_id RETURNING q.id`;
const uuid=/^[a-f0-9-]{36}$/i;
const time=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const comparable=['id','coach_id','event_type','status','attempt_count','approved_by','approved_at','locked_at','sent_at','provider_message_id','recipient','subject','body','locale','reply_to','brand','client_created_at'];
const safeReasons=new Set(['delivery_preflight_unavailable','claim_outside_delivery_boundary','inbound_reply_not_cleared','claim_no_longer_eligible','claim_expired','provider_acceptance_unconfirmed','delivery_outcome_unconfirmed']);
export function createCoachDeliveryStore(query,start){
 if(typeof query!=='function'||!time(start))throw Error('Invalid private delivery store');
 const params=claim=>{if(!uuid.test(claim?.id??'')||!time(claim?.locked_at))throw Error('Invalid claim');return [start,claim.id,claim.locked_at]};
 async function read(claim){
  const rows=await query(coachDeliveryReadSql,params(claim));
  return rows.length===1?rows[0]:null;
 }
 return {
  async claim(){const rows=await query(coachDeliveryClaimSql,[start]);if(rows.length===0)return null;if(rows.length!==1)throw Error('Unexpected delivery claim');params(rows[0]);return rows[0]},
  read,
  async revalidate(row){const current=await read(row);return !!current&&comparable.every(k=>current[k]===row[k])&&JSON.stringify(current.approved_design_snapshot??null)===JSON.stringify(row.approved_design_snapshot??null);},
  async finish(claim,result){
   const accepted=result?.state==='accepted',held=result?.state==='needs_review';
   if(!accepted&&!held)throw Error('Invalid terminal result');
   const receipt=accepted?result.providerMessageId:null;
   if(accepted&&(typeof receipt!=='string'||!receipt.trim()||receipt.length>200))throw Error('Unconfirmed provider receipt');
   const reason=held&&safeReasons.has(result.reason)?result.reason:'delivery_outcome_unconfirmed';
   const rows=await query(coachDeliveryFinishSql,[...params(claim),result.state,receipt,reason]);
   if(rows.length!==1||Number(rows[0].finished)!==1||Number(rows[0].receipts)!==(accepted?1:0))throw Error('Delivery outcome not committed; do not retry');
   return {finished:1,receipts:accepted?1:0};
  },
  async holdExpired(){return (await query(coachDeliveryExpiredSql,[start])).length}
 };
}
