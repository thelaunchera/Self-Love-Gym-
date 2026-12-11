// Server-only immediate-send ledger; not a public endpoint or scheduled sender.
// Native rows use the namespace isolated in #149. A claimed row is never retried.
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const email=v=>typeof v==="string"&&v===v.trim().toLowerCase()&&v.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v);
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const eligibility=`EXISTS (
 SELECT 1 FROM public.coach_workspaces w
 JOIN auth.users a ON a.id=w.user_id
 JOIN slg_private.auth_identity_map m ON m.legacy_user_id=a.id AND m.mapping_status='verified'
 JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id AND u."emailVerified"=true AND coalesce(u.banned,false)=false
 WHERE w.user_id=$1::uuid AND w.workspace->>'revision'=$4
 AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))
 AND lower(btrim(a.email))=$6 AND lower(btrim(a.email))<>$3
 AND (SELECT count(*) FROM slg_private.auth_identity_map WHERE legacy_user_id=a.id)=1
 AND (SELECT count(*) FROM slg_private.auth_identity_map WHERE neon_auth_user_id=u.id)=1
 AND (SELECT count(*) FROM neon_auth."user" WHERE lower(btrim(email))=lower(btrim(u.email)))=1
 AND (EXISTS(SELECT 1 FROM public.app_admins x WHERE x.user_id=a.id)
 OR EXISTS(SELECT 1 FROM public.coach_subscriptions s JOIN public.slg_billing_prices p ON p.stripe_price_id=s.price_id AND p.status IN ('active','legacy')
 WHERE s.email=lower(btrim(a.email)) AND s.checkout_verified=true AND s.status IN ('active','trialing') AND s.current_period_end>now()))
 AND (SELECT count(*) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.workspace->'workouts')='array' THEN w.workspace->'workouts' ELSE '[]'::jsonb END) x WHERE x->>'id'=$2)=1
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.workspace->'workouts')='array' THEN w.workspace->'workouts' ELSE '[]'::jsonb END) x
 CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(w.workspace->'clients')='array' THEN w.workspace->'clients' ELSE '[]'::jsonb END) c
 WHERE x->>'id'=$2 AND (x->>'target'='group' OR c->>'id'=x->>'target') AND lower(btrim(c->>'status'))='active' AND lower(btrim(c->>'email'))=$3)
 )`;
export const workoutClaimSql=`INSERT INTO slg_private.coach_email_deliveries(coach_id,workout_id,recipient,idempotency_key,status,claimed_at,attempt_count,payload_sha256)
 SELECT $1::uuid,$2,$3,'slg-native-workout-'||encode(sha256(convert_to(jsonb_build_array($1::text,$2::text,$3::text)::text,'UTF8')),'hex'),'processing',now(),1,$5
 WHERE ${eligibility}
 ON CONFLICT(coach_id,workout_id,recipient) DO NOTHING
 RETURNING id::text,claimed_at::text,idempotency_key`;
export const workoutRevalidateSql=`SELECT id::text FROM slg_private.coach_email_deliveries
 WHERE coach_id=$1::uuid AND workout_id=$2 AND recipient=$3 AND payload_sha256=$5 AND id=$7::uuid AND claimed_at=$8::timestamptz
 AND idempotency_key LIKE 'slg-native-workout-%' AND status='processing' AND attempt_count=1 AND resend_id IS NULL
 AND claimed_at BETWEEN now()-interval '2 minutes' AND now() AND ${eligibility}`;
export const workoutFinishSql=`UPDATE slg_private.coach_email_deliveries SET
 status=CASE WHEN $9::text IS NULL THEN 'needs_review' ELSE 'sent' END,resend_id=$9::text
 WHERE coach_id=$1::uuid AND workout_id=$2 AND recipient=$3 AND payload_sha256=$5 AND id=$7::uuid AND claimed_at=$8::timestamptz
 AND idempotency_key LIKE 'slg-native-workout-%' AND status='processing' AND attempt_count=1 AND resend_id IS NULL
 AND $4::text IS NOT NULL AND $6::text IS NOT NULL RETURNING id::text,status,resend_id`;
export const workoutHoldExpiredSql=`UPDATE slg_private.coach_email_deliveries SET status='needs_review'
 WHERE idempotency_key LIKE 'slg-native-workout-%' AND status='processing' AND attempt_count=1 AND resend_id IS NULL
 AND claimed_at<now()-interval '15 minutes' RETURNING id::text`;
function args(request){
 const {coachId,workoutId,recipient,revision,payloadSha256,replyTo}=request??{};
 if(!uuid.test(coachId??"")||typeof workoutId!=="string"||!workoutId.trim()||workoutId!==workoutId.trim()||workoutId.length>128||!email(recipient)||!email(replyTo)||recipient===replyTo||!Number.isSafeInteger(revision)||revision<1||!sha(payloadSha256))throw Error("Invalid native workout request");
 return [coachId,workoutId,recipient,String(revision),payloadSha256,replyTo];
}
function claimArgs(request,claim){
 if(!uuid.test(claim?.id??"")||typeof claim.claimed_at!=="string"||!Number.isFinite(Date.parse(claim.claimed_at))||!/^slg-native-workout-[a-f0-9]{64}$/.test(claim.idempotency_key??""))throw Error("Invalid workout claim");
 return [...args(request),claim.id,claim.claimed_at];
}
export function createWorkoutDeliveryStore(query){
 if(typeof query!=="function")throw Error("Invalid query adapter");
 return {
  async claim(request){const rows=await query(workoutClaimSql,args(request));if(rows.length===0)return null;if(rows.length!==1)throw Error("Ambiguous workout claim");claimArgs(request,rows[0]);return rows[0]},
  async revalidate(request,claim){const rows=await query(workoutRevalidateSql,claimArgs(request,claim));return rows.length===1&&rows[0].id===claim.id},
  async finish(request,claim,outcome){
   if(outcome?.state!=="accepted"&&outcome?.state!=="needs_review")throw Error("Invalid workout outcome");
   const receipt=outcome.state==="accepted"?outcome.providerMessageId:null;
   if(outcome.state==="accepted"&&!uuid.test(receipt??""))throw Error("Missing valid Resend receipt");
   const rows=await query(workoutFinishSql,[...claimArgs(request,claim),receipt]);
   const expected=receipt?"sent":"needs_review";
   if(rows.length!==1||rows[0].id!==claim.id||rows[0].status!==expected||rows[0].resend_id!==receipt)throw Error("Workout receipt not committed; never replay");
   return {status:expected};
  },
  async holdExpired(){return (await query(workoutHoldExpiredSql,[])).length}
 };
}
