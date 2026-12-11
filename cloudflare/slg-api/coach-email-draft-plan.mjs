// Pure draft planner: no DB, provider, or network calls. Caller must certify the owner,
// membership, current preferences and authoritative workspace before using these drafts.
// This module is intentionally not yet wired to the production Cron.
const validEmail=/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const email=v=>typeof v==="string"?v.trim().toLowerCase():"";
const time=v=>typeof v==="string"&&v.trim()?Date.parse(v):NaN;
const clean=v=>typeof v==="string"?v.trim():"";
const defaults={
 en:{subject:"A little check-in from {{coach_name}}",body:"Hi {{client_name}},\n\nI wanted to check in and see how you are feeling as you get started. You can reply whenever you have a question or need support. We are cheering you on.\n\n{{coach_name}}"},
 es:{subject:"Un pequeño seguimiento de {{coach_name}}",body:"Hola {{client_name}},\n\nQuería saber cómo te has sentido al comenzar. Puedes responder cuando tengas una pregunta o necesites apoyo. Estamos acompañándote.\n\n{{coach_name}}"}
};
export function planCoachNewClientDrafts({now,start,coach,preferences,workspace,existingKeys,logs}={}){
 const at=time(now),cutoff=time(start);
 if(!Number.isFinite(at)||!Number.isFinite(cutoff)||cutoff>at||coach?.verified!==true||coach?.activeMembership!==true||preferences?.new_client_followups!==true)return [];
 const ownerEmail=email(coach.email),brand=clean(coach.brand);
 if(!validEmail.test(ownerEmail)||!brand||brand.length>120||/[\r\n]/.test(brand)||!Array.isArray(workspace?.clients)||!Array.isArray(existingKeys)||!Array.isArray(logs))return [];
 const keys=new Set(existingKeys);
 const owners=new Map();
 for(const c of workspace.clients){const id=clean(c?.id);if(id)owners.set(id,(owners.get(id)||0)+1)}
 const drafts=[];
 for(const c of workspace.clients){
  const id=clean(c?.id),recipient=email(c?.email),created=time(c?.created_at);
  if(!id||id.length>180||owners.get(id)!==1||["paused","cancelled","canceled","inactive","archived"].includes(clean(c.status).toLowerCase())||!validEmail.test(recipient)||recipient.length>320||recipient===ownerEmail||recipient===email(coach.accountEmail)||!Number.isFinite(created)||created<cutoff||created+86400000>at)continue;
  const eventKey="new_client:"+id;
  if(keys.has(eventKey))continue;
  // Preserve historical deduplication: any other sent conversation since enrollment
  // means this automatic check-in must not be generated.
  if(logs.some(l=>l?.event_key===eventKey||(email(l?.recipient)===recipient&&time(l?.sent_at)>=created&&!String(l?.event_key??"").startsWith(eventKey))))continue;
  const locale=c.locale==="es"?"es":"en",custom=workspace.emailTemplates?.new_client?.[locale];
  const tpl=typeof custom?.subject==="string"&&typeof custom?.body==="string"?custom:defaults[locale];
  const name=clean(c.name)||(locale==="es"?"":"there");
  const render=v=>v.replaceAll("{{client_name}}",()=>name).replaceAll("{{coach_name}}",()=>brand);
  const subject=render(tpl.subject).trim(),body=render(tpl.body).trim();
  if(!subject||subject.length>200||/[\r\n]/.test(subject)||!body||body.length>12000||/\{\{[^}]+\}\}/.test(subject+" "+body))continue;
  // Approval is never implied by generation. No automatic outbound delivery.
  drafts.push({event_key:eventKey,event_type:"new_client",recipient,subject,body,locale,scheduled_at:new Date(created+86400000).toISOString(),status:"needs_review"});
  keys.add(eventKey);
 }
 return drafts;
}
