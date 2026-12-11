import {createCoachDeliveryStore} from "./coach-delivery-store.mjs";
import {createCoachGrantResolver} from "./coach-mailbox-grant.mjs";
import {createCoachInboundVerifier,coachInboundAccountSql} from "./coach-inbound-reply.mjs";
import {deliverCoachClaim} from "./coach-resend-delivery.mjs";

// Audit counts are deliberately not a claim of sending eligibility or inbox coverage.
// No provider requests, grants, locks or writes in audit mode.
export const coachDeliveryAuditSql=`SELECT count(*)::int AS approved,
 count(*) FILTER (WHERE EXISTS (
 SELECT 1 FROM public.coach_email_accounts a JOIN auth.users u ON u.id=a.coach_id
 WHERE a.coach_id=q.coach_id AND a.grant_status='valid' AND lower(btrim(a.email))=lower(btrim(u.email))
 AND a.provider IN ('google','microsoft') AND a.refresh_token_encrypted IS NOT NULL
 ))::int AS with_mailbox
 FROM public.coach_email_queue q WHERE q.event_type='new_client'
 AND q.created_at >= $1::timestamptz AND q.status='pending' AND q.attempt_count=0
 AND q.approved_by=q.coach_id AND q.approved_at IS NOT NULL AND q.locked_at IS NULL
 AND q.sent_at IS NULL AND q.provider_message_id IS NULL`;
const stamp=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v)&&Number.isFinite(Date.parse(v));
const present=v=>typeof v==="string"&&v.trim().length>0;
export async function runCoachDelivery(env,query,{request=fetch,now=Date.now}={}){
 const mode=env.ENABLE_COACH_EMAIL_DELIVERY;
 if(!["audit","native-send","manual-send"].includes(mode))return {mode:"disabled"};
 const start=env.COACH_EMAIL_DELIVERY_START_AT,cutover=env.COACH_EMAIL_DRAFT_WRITE_START_AT;
 if(env.STAGING_DATABASE_URL||env.SLG_APP_AUTH_RUNTIME!=="production"||!stamp(start)||!stamp(cutover)||Date.parse(start)<Date.parse(cutover)||Date.parse(start)>now()||typeof query!=="function")return {mode:"blocked",reason:"runtime_or_boundary"};
 if(mode==="native-send"&&(env.COACH_EMAIL_DELIVERY_VERIFIED!=="true"||env.COACH_EMAIL_LEGACY_NEW_CLIENT_FROZEN!=="true"||env.COACH_EMAIL_LEGACY_CLAIM_ISOLATED!=="true"||env.COACH_MAILBOX_WRITERS_ISOLATED!=="true"||env.ENABLE_COACH_MAILBOX_REFRESH!=="true"||env.COACH_MAILBOX_LIVE_LOOKUP_VERIFIED!=="true"||!present(env.RESEND_API_KEY)||!present(env.SLG_EMAIL_TOKEN_ENCRYPTION_KEY)||env.SLG_EMAIL_TOKEN_ENCRYPTION_KEY.length<32))return {mode:"blocked",reason:"release_not_verified"};
 if(mode==="manual-send"&&(env.COACH_EMAIL_MANUAL_DELIVERY_VERIFIED!=="true"||env.COACH_EMAIL_DELIVERY_VERIFIED!=="true"||env.COACH_EMAIL_LEGACY_NEW_CLIENT_FROZEN!=="true"||env.COACH_EMAIL_LEGACY_CLAIM_ISOLATED!=="true"||!present(env.RESEND_API_KEY)))return {mode:"blocked",reason:"manual_release_not_verified"};
 const rows=await query(coachDeliveryAuditSql,[start]);
 const approved=Number(rows[0]?.approved),withMailbox=Number(rows[0]?.with_mailbox);
 if(rows.length!==1||!Number.isSafeInteger(approved)||approved<0||!Number.isSafeInteger(withMailbox)||withMailbox<0||withMailbox>approved)throw Error("Invalid coach delivery audit");
 if(mode==="audit")return {mode,approved,withMailbox,claimed:0,accepted:0,held:0};
 // Do not reserve rows without a confirmed mailbox. Incomplete grants are not
 // evidence of no reply. Avoid claiming any batch that mixes these populations.
 if(mode==="native-send"&&approved!==withMailbox)return {mode:"blocked",reason:"mailbox_coverage_incomplete",approved,withMailbox};
 const store=createCoachDeliveryStore(query,start);
 const expired=await store.holdExpired();
 if(!approved)return {mode,approved,withMailbox,expired,claimed:0,accepted:0,held:0};
 // One claim per Cron to bound provider work and avoid overlap. The DB is the
 // source of exclusivity; no second attempt after a provider ambiguity.
 const claim=await store.claim();
 if(!claim)return {mode,approved,withMailbox,expired,claimed:0,accepted:0,held:0};
 const row=await store.read(claim);
 let result={state:"needs_review",reason:"claim_no_longer_eligible"};
 if(row&&mode==="manual-send"){
  // All native rows must have explicit owner approval; store checks it at
  // claim and fresh read. No inbox query, token refresh or fabricated evidence.
  result=await deliverCoachClaim(env,row,{send:request,now,revalidate:store.revalidate});
 }else if(row){
  let grantVersion=null;
  const resolve=createCoachGrantResolver({env,query,request,now});
  const verifyInbound=createCoachInboundVerifier({query,request,now,resolveGrant:async input=>{
   const grant=await resolve(input);
   if(grant)grantVersion={coachId:grant.coachId,email:grant.email,provider:grant.provider,updatedAt:grant.updatedAt};
   return grant;
  }});
  result=await deliverCoachClaim(env,row,{verifyInbound,send:request,now,revalidate:async current=>{
   if(!grantVersion||grantVersion.coachId!==current.coach_id||grantVersion.email!==current.reply_to||!(await store.revalidate(current)))return false;
   const fresh=await query(coachInboundAccountSql,[current.coach_id]);
   return fresh.length===1&&fresh[0].coach_id===grantVersion.coachId&&fresh[0].email===grantVersion.email&&fresh[0].provider===grantVersion.provider&&fresh[0].grant_status==="valid"&&fresh[0].updated_at===grantVersion.updatedAt;
  }});
 }
 if(result.state==="blocked")result={state:"needs_review",reason:"delivery_preflight_unavailable"};
 const saved=await store.finish(claim,result);
 return {mode,approved,withMailbox,expired,claimed:1,accepted:saved.receipts,held:saved.receipts?0:1};
}
