// Provider acceptance only. Never invoke without a freshly validated eligible queue claim.
// Keep the same sender and idempotency key as the legacy worker.
const address=v=>typeof v==='string'&&v.length<=320&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export async function sendApprovedEmail({item,brand,replyTo,html,apiKey,transport=fetch}){
 if(typeof apiKey!=='string'||!apiKey.trim())throw Error('provider_not_configured');
 if(!item||!uuid.test(item.id)||!['session_reminder','checkin_reminder'].includes(item.event_type))throw Error('invalid_queue_item');
 const to=typeof item.recipient==='string'?item.recipient.trim().toLowerCase():'';
 const reply=typeof replyTo==='string'?replyTo.trim().toLowerCase():'';
 if(!address(to)||!address(reply)||to===reply)throw Error('invalid_recipient');
 if(typeof item.subject!=='string'||!item.subject.trim()||item.subject.length>200||/[\r\n]/.test(item.subject)||typeof item.body!=='string'||!item.body.trim()||item.body.length>12000||typeof html!=='string'||!html.trim())throw Error('invalid_email_content');
 const name=String(brand||'').replace(/[\r\n<>\x00-\x1f\x7f]/g,' ').trim().slice(0,120);
 if(!name)throw Error('missing_coach_brand');
 const response=await transport('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json','Idempotency-Key':'slg-followup-'+item.id},body:JSON.stringify({from:name+' <hello@thelaunchera.com>',to:[to],reply_to:reply,subject:item.subject,text:item.body,html}),redirect:'error',credentials:'omit',signal:AbortSignal.timeout(20000)});
 // Never retry an ambiguous result automatically; callers must reconcile.
 if(!response.ok)throw Error('provider_acceptance_unconfirmed');
 const result=await response.json();
 if(typeof result?.id!=='string'||!result.id||result.id.length>200)throw Error('provider_acceptance_unconfirmed');
 return {id:result.id};
}
