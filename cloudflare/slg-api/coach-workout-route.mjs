// Production-only route, closed unless independent release and existing private R2 binding are present.
import {persistWorkoutLinks} from "./coach-workout-download.mjs";
import {planCoachWorkoutDelivery} from "./coach-workout-delivery-plan.mjs";
import {createWorkoutDeliveryStore} from "./coach-workout-delivery-store.mjs";
import {deliverNativeWorkout} from "./coach-workout-native-send.mjs";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const origin="https://gym.thelaunchera.com";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, content-type","Cache-Control":"no-store","Vary":"Origin"};
const json=(v,status=200)=>Response.json(v,{status,headers});
export const workoutOwnerSql=`SELECT a.id::text AS "ownerId",lower(btrim(a.email)) AS "replyTo",a.raw_user_meta_data->'coach_business_profile' AS profile,w.workspace
 FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id
 JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id
 JOIN public.coach_workspaces w ON w.user_id=a.id
 WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND coalesce(u.banned,false)=false
 AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))
 AND (SELECT count(*) FROM slg_private.auth_identity_map WHERE legacy_user_id=a.id)=1
 AND (SELECT count(*) FROM slg_private.auth_identity_map WHERE neon_auth_user_id=u.id)=1
 AND (SELECT count(*) FROM neon_auth."user" WHERE lower(btrim(email))=lower(btrim(u.email)))=1
 AND (EXISTS(SELECT 1 FROM public.app_admins d WHERE d.user_id=a.id)
 OR EXISTS(SELECT 1 FROM public.coach_subscriptions s JOIN public.slg_billing_prices p ON p.stripe_price_id=s.price_id AND p.status IN ('active','legacy')
 WHERE s.email=lower(btrim(a.email)) AND s.checkout_verified AND s.status IN ('active','trialing') AND s.current_period_end>now()))
 LIMIT 2`;
export const workoutMediaSql=`SELECT id::text,coach_id::text,kind,storage_provider,status,storage_verified_at::text,mime_type,size_bytes,sha256,file_name,r2_object_key
 FROM public.slg_coach_media_requests WHERE coach_id=$1::uuid AND action='upload' AND id::text IN (SELECT jsonb_array_elements_text($2::jsonb))`;
export const workoutReceiptsSql=`SELECT coach_id::text,workout_id,recipient,status,resend_id FROM slg_private.coach_email_deliveries WHERE coach_id=$1::uuid AND workout_id=$2`;
async function readBody(req){
 if(!req.body||!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")??""))return null;
 const reader=req.body.getReader();let n=0;const decoder=new TextDecoder();let s="";
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>2048){await reader.cancel();return null}s+=decoder.decode(value,{stream:true})}return JSON.parse(s+decoder.decode())}catch{return null}finally{reader.releaseLock()}
}
export async function handleCoachWorkoutRoute(req,env,{authenticate,query,deliver=deliverNativeWorkout,now=Date.now}={}){
 if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 if(env.SLG_APP_AUTH_RUNTIME!=="production"||env.STAGING_DATABASE_URL||env.ENABLE_COACH_WORKOUT_NATIVE_SEND!=="true"||env.SLG_COACH_WORKOUT_LEGACY_ISOLATED!=="true"||!env.RESEND_API_KEY||typeof env.COACH_MEDIA?.head!=="function"||typeof env.COACH_MEDIA?.get!=="function")return json({error:"Workout delivery unavailable"},503);
 try{
  const subject=await authenticate(req);
  if(!uuid.test(subject??""))return json({error:"Unauthorized"},401);
  const body=await readBody(req);
  if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).some(k=>!["expectedOwnerId","workoutId","revision","locale","confirm"].includes(k))||!uuid.test(body.expectedOwnerId??"")||typeof body.workoutId!=="string"||!body.workoutId.trim()||body.workoutId!==body.workoutId.trim()||body.workoutId.length>128||!Number.isSafeInteger(body.revision)||body.revision<1||!["en","es"].includes(body.locale)||body.confirm!==true)return json({error:"Invalid explicit send request"},400);
  const owners=await query(workoutOwnerSql,[subject]);
  if(owners.length!==1||owners[0].ownerId!==body.expectedOwnerId)return json({error:"Forbidden"},403);
  const owner=owners[0];
  if(owner.workspace?.revision!==body.revision)return json({error:"Workspace changed; refresh before sending"},409);
  const workouts=Array.isArray(owner.workspace?.workouts)?owner.workspace.workouts.filter(w=>w?.id===body.workoutId):[];
  if(workouts.length!==1)return json({error:"Workout not found or ambiguous"},404);
  const media=workouts[0].media??[];
  if(!Array.isArray(media)||media.length>20||media.some(m=>!uuid.test(m?.request_id??"")))return json({error:"Invalid workout media"},409);
  const [mediaRows,receipts]=await Promise.all([query(workoutMediaSql,[owner.ownerId,JSON.stringify(media.map(m=>m.request_id))]),query(workoutReceiptsSql,[owner.ownerId,body.workoutId])]);
  const plan=planCoachWorkoutDelivery({coachId:owner.ownerId,coachEmail:owner.replyTo,workspace:owner.workspace,workoutId:body.workoutId,locale:body.locale,mediaRows,receipts});
  if(!plan.ok)return json({error:"Workout not ready",code:plan.reason},409);
  const brand=typeof owner.profile?.name==="string"&&owner.profile.name.trim()?owner.profile.name.trim():body.locale==="es"?"Tu entrenadora":"Your Coach";
  const signature=typeof owner.profile?.signature==="string"?owner.profile.signature:"";
  const store=createWorkoutDeliveryStore(query),started=now();
  // Bounded explicit batch; no automatic continuation, and no repeat of any prior attempt.
  let attempted=0,blocked=null;
  for(const recipient of plan.recipients.slice(0,5)){
   if(attempted>0&&now()-started>8000)break;
   const result=await deliver(env,{plan,recipient,replyTo:owner.replyTo,brand,signature,revision:body.revision,store,persistLinks:(claim,links)=>persistWorkoutLinks(query,claim,links),head:key=>env.COACH_MEDIA.head(key),get:key=>env.COACH_MEDIA.get(key)});
   attempted++;
   if(!["sent","needs_review","not_claimed"].includes(result.status)){blocked=result.status;break}
  }
  const after=await query(workoutReceiptsSql,[owner.ownerId,body.workoutId]);
  const expected=[...plan.recipients,...plan.skipped],known=new Map();
  for(const row of after){if(row.coach_id!==owner.ownerId||row.workout_id!==body.workoutId||typeof row.recipient!=="string"||known.has(row.recipient.trim().toLowerCase()))throw Error("Ambiguous receipt");known.set(row.recipient.trim().toLowerCase(),row)}
  let sent=0,pending=0,review=0,remaining=0;
  for(const recipient of expected){const row=known.get(recipient);if(!row)remaining++;else if(row.status==="sent"&&uuid.test(row.resend_id??""))sent++;else if(["pending","processing","prepared"].includes(row.status))pending++;else review++}
  return json({ok:true,ownerId:owner.ownerId,workoutId:body.workoutId,total:expected.length,sent,pending,review,remaining,confirmed:sent===expected.length,blocked});
 }catch{return json({error:"Workout delivery outcome unavailable; check receipts before retrying"},503)}
}
