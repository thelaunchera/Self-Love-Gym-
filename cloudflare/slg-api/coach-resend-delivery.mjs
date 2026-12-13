import {renderCoachEmail} from "./coach-email-render.mjs";
// Isolated direct delivery transport. No scheduling or database mutations here.
// The private dispatcher atomically claims and revalidates the exact approved
// draft. Automatic mode requires authoritative inbound lookup; independently
// released manual mode requires explicit owner approval, not a mailbox.
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const email=v=>typeof v==="string"&&v.length<=254&&v===v.trim().toLowerCase()&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v);
const time=v=>typeof v==="string"?Date.parse(v):NaN;
const esc=v=>v.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function validClaim(row){
 return row&&uuid.test(row.id??"")&&uuid.test(row.coach_id??"")&&row.event_type==="new_client"&&row.status==="sending"&&row.attempt_count===1&&row.approved_by===row.coach_id&&Number.isFinite(time(row.approved_at))&&Number.isFinite(time(row.locked_at))&&time(row.approved_at)<=time(row.locked_at)&&row.sent_at==null&&row.provider_message_id==null&&email(row.recipient)&&email(row.reply_to)&&row.recipient!==row.reply_to&&typeof row.brand==="string"&&row.brand.trim()&&row.brand.length<=120&&!/[<>\x00-\x1f\x7f]/.test(row.brand)&&typeof row.subject==="string"&&row.subject.trim()&&row.subject.length<=200&&!/[\r\n]/.test(row.subject)&&typeof row.body==="string"&&row.body.trim()&&row.body.length<=12000&&["en","es"].includes(row.locale)&&Number.isFinite(time(row.client_created_at))&&time(row.client_created_at)<=time(row.approved_at);
}
export function coachResendPayload(row){
 if(!validClaim(row))throw Error("Invalid coach delivery claim");
 return {from:row.brand.trim()+" <hello@thelaunchera.com>",to:[row.recipient],reply_to:row.reply_to,subject:row.subject,text:row.body,html:row.approved_design_snapshot!=null?renderCoachEmail(row,row.approved_design_snapshot):'<div lang="'+row.locale+'" style="font-family:Arial,sans-serif;color:#242321;max-width:580px;margin:auto"><p style="font-size:14px;font-weight:bold">'+esc(row.brand.trim())+'</p><div style="white-space:pre-wrap;line-height:1.7">'+esc(row.body)+'</div></div>'};
}
const hold=reason=>({state:"needs_review",reason});
export async function deliverCoachClaim(env,row,{verifyInbound,revalidate,send=fetch,now=Date.now}={}){
 const manual=env.ENABLE_COACH_EMAIL_DELIVERY==="manual-send";
 if(manual&&(env.COACH_EMAIL_MANUAL_DELIVERY_VERIFIED!=="true"||env.COACH_EMAIL_LEGACY_CLAIM_ISOLATED!=="true"||env.SLG_APP_AUTH_RUNTIME!=="production"))return {state:"blocked"};
 if((!manual&&env.ENABLE_COACH_EMAIL_DELIVERY!=="native-send")||env.COACH_EMAIL_DELIVERY_VERIFIED!=="true"||env.COACH_EMAIL_LEGACY_NEW_CLIENT_FROZEN!=="true"||env.STAGING_DATABASE_URL||env.SLG_APP_AUTH_RUNTIME&&env.SLG_APP_AUTH_RUNTIME!=="production")return {state:"blocked"};
 if(typeof env.RESEND_API_KEY!=="string"||!env.RESEND_API_KEY||!validClaim(row)||(!manual&&typeof verifyInbound!=="function")||typeof revalidate!=="function")return hold("delivery_preflight_unavailable");
 const start=time(env.COACH_EMAIL_DELIVERY_START_AT),at=now();
 if(!Number.isFinite(start)||!Number.isFinite(at)||start>at||time(row.client_created_at)<start||time(row.locked_at)>at||at-time(row.locked_at)>120000)return hold("claim_outside_delivery_boundary");
 try{
  // Manual approval is explicit per message, not proof of absence of replies.
  // Only the independently certified manual mode may omit inbox verification.
  let checked=null;
  if(!manual){
   const evidence=await verifyInbound({coachId:row.coach_id,recipient:row.recipient,since:row.client_created_at});
   checked=time(evidence?.checkedAt);
   if(evidence?.complete!==true||evidence?.hasReply!==false||evidence.coachId!==row.coach_id||evidence.recipient!==row.recipient||evidence.since!==row.client_created_at||!Number.isFinite(checked)||checked>now()||now()-checked>60000)return hold("inbound_reply_not_cleared");
  }
  if(await revalidate(row)!==true)return hold("claim_no_longer_eligible");
  if((!manual&&now()-checked>60000)||now()-time(row.locked_at)>120000)return hold("claim_expired");
  const response=await send("https://api.resend.com/emails",{method:"POST",redirect:"manual",signal:AbortSignal.timeout(15000),headers:{Authorization:"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":"slg-followup-"+row.id},body:JSON.stringify(coachResendPayload(row))});
  const result=await response.json().catch(()=>null);
  if(response.ok&&typeof result?.id==="string"&&result.id.trim()&&result.id.length<=200)return {state:"accepted",providerMessageId:result.id};
  return hold("provider_acceptance_unconfirmed");
 }catch{return hold("delivery_outcome_unconfirmed");}
}
