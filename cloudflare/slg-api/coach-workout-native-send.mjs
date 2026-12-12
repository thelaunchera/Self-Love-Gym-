// Isolated transport for explicit sends. No browser route and no cron integration.
import {createWorkoutLinks} from "./coach-workout-download.mjs";
import {verifyWorkoutObjects} from "./coach-workout-delivery-plan.mjs";
const email=v=>typeof v==="string"&&v===v.trim().toLowerCase()&&v.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const esc=v=>v.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
const base64=bytes=>{let binary="";for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(binary)};
const held={state:"needs_review"};
export async function deliverNativeWorkout(env,{plan,recipient,replyTo,brand,signature="",revision,store,head,get,persistLinks,send=fetch}={}){
 if(env.ENABLE_COACH_WORKOUT_NATIVE_SEND!=="true"||env.SLG_COACH_WORKOUT_LEGACY_ISOLATED!=="true"||env.SLG_APP_AUTH_RUNTIME!=="production"||env.STAGING_DATABASE_URL||!env.RESEND_API_KEY)return {status:"blocked"};
 if(!plan?.ok||!Array.isArray(plan.recipients)||!plan.recipients.includes(recipient)||!email(recipient)||!email(replyTo)||recipient===replyTo||!["en","es"].includes(plan.locale)||typeof brand!=="string"||!brand.trim()||brand.length>120||/[<>\x00-\x1f\x7f]/.test(brand)||typeof signature!=="string"||signature.length>1000||typeof plan.subject!=="string"||!plan.subject.trim()||plan.subject.length>120||/[\r\n]/.test(plan.subject)||typeof plan.body!=="string"||!plan.body.trim()||plan.body.length>20000||!Array.isArray(plan.files))return {status:"blocked"};
 // Conservative raw attachment cap for Worker memory and provider limits.
 // Larger media stays private and needs a separately authorized recipient-link flow.
 if(plan.files.some(f=>!Number.isSafeInteger(f.size)||f.size<12||f.size>104857600))return {status:"attachment_limit"};
 const inline=[],large=[];let total=0;
 for(const f of plan.files){if(total+f.size<=15*1024*1024){inline.push(f);total+=f.size;}else large.push(f);}
 if(large.length&&(env.ENABLE_COACH_WORKOUT_LINKS!=="true"||typeof persistLinks!=="function"))return {status:"attachment_limit"};
 if(!await verifyWorkoutObjects(plan,head))return {status:"media_unverified"};
 let attachments=[];
 try{
  for(const f of inline){
   const o=await get(f.key);
   if(!o||o.size!==f.size||o.httpMetadata?.contentType!==f.mime||typeof o.arrayBuffer!=="function")return {status:"media_unverified"};
   const bytes=new Uint8Array(await o.arrayBuffer());
   if(bytes.length!==f.size||await digest(bytes)!==f.sha256)return {status:"media_unverified"};
   attachments.push({filename:f.name,content:base64(bytes)});
  }
 }catch{return {status:"media_unverified"}}
 const video=plan.videoUrl||"";
 if(video&&!/^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/.test(video))return {status:"blocked"};
 const label=plan.locale==="es"?"Ver entrenamiento completo":"Watch full workout";
 const links=await createWorkoutLinks(large);
 const linkLabel=plan.locale==="es"?"Descargar video o archivo privado":"Download private video or file";
 const expiry=plan.locale==="es"?"Enlace válido por 7 días. No lo compartas.":"Link valid for 7 days. Do not share.";
 const text=[plan.body,video?label+": "+video:"",...links.map(l=>linkLabel+" · "+l.name+": "+l.url+"\n"+expiry),signature].filter(Boolean).join("\n\n");
 const html='<div lang="'+plan.locale+'" style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#392a38"><div style="background:#faedf4;padding:20px;text-align:center"><img src="https://gym.thelaunchera.com/self-love-gym/photos/0A23A1F3-5229-43C2-AECF-26A5D28A9E3F.png" width="140" alt="Self Love Gym"><p>'+esc(brand.trim())+'</p></div><h1>'+esc(plan.subject)+'</h1><div style="white-space:pre-wrap;line-height:1.7">'+esc(plan.body)+'</div>'+(video?'<p><a style="background:#eabbd4;padding:12px;color:#392a38" href="'+esc(video)+'">'+label+'</a></p>':'')+links.map(l=>'<p><a style="display:inline-block;background:#eabbd4;padding:14px;border-radius:8px;color:#392a38" href="'+esc(l.url)+'">'+esc(linkLabel)+' · '+esc(l.name)+'</a></p><p>'+esc(expiry)+'</p>').join("")+(signature?'<p style="white-space:pre-wrap">'+esc(signature)+'</p>':'')+'</div>';
 const payload={from:brand.trim()+" <hello@thelaunchera.com>",to:[recipient],reply_to:replyTo,subject:plan.subject,text,html,...(attachments.length?{attachments}:{})};
 const encoded=JSON.stringify(payload);
 const request={coachId:plan.coachId,workoutId:plan.workoutId,recipient,revision,replyTo,payloadSha256:await digest(new TextEncoder().encode(encoded))};
 const claim=await store.claim(request);
 if(!claim)return {status:"not_claimed"};
 let outcome=held;
 try{
  if(await store.revalidate(request,claim)===true&&(!links.length||await persistLinks(claim,links)===true)){
   const response=await send("https://api.resend.com/emails",{method:"POST",redirect:"manual",signal:AbortSignal.timeout(15000),headers:{Authorization:"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":claim.idempotency_key},body:encoded});
   const result=await response.json().catch(()=>null);
   if(response.ok&&uuid.test(result?.id??""))outcome={state:"accepted",providerMessageId:result.id};
  }
 }catch{/* Ambiguous acceptance is never retried automatically. */}
 return store.finish(request,claim,outcome);
}
