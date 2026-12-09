import {claimApprovedEmails,recordAcceptedEmail,holdEmailForReview} from './email-queue-worker.js';
import {eligibleEmail,loadEmailTarget} from './email-eligibility.js';
import {sendApprovedEmail} from './resend-transport.js';

// No route invokes delivery until consent, rendering and cutover are certified.
// Explicit dependencies let CI exercise the whole pipeline without provider calls.
export async function processApprovedEmails({sql,apiKey,deliveryEnabled=false,render,verifyConsent,transport=fetch,limit=5}){
 if(deliveryEnabled!==true)return {ok:false,deliveryEnabled:false};
 if(!apiKey||typeof render!=='function'||typeof verifyConsent!=='function')throw Error('delivery_not_configured');
 const items=await claimApprovedEmails(sql,limit);
 const result={ok:true,claimed:items.length,accepted:0,needsReview:0};
 for(const item of items){
  try{
   const target=await loadEmailTarget(sql,item);
   if(!eligibleEmail(item,target)||await verifyConsent(item,target)!==true){
    await holdEmailForReview(sql,item);result.needsReview++;continue;
   }
   const html=await render(item,target);
   // Recheck the current lock, eligibility and consent after rendering.
   const current=await loadEmailTarget(sql,item);
   if(!eligibleEmail(item,current)||current.brand!==target.brand||current.email!==target.email||await verifyConsent(item,current)!==true){
    await holdEmailForReview(sql,item);result.needsReview++;continue;
   }
   const receipt=await sendApprovedEmail({item,brand:current.brand,replyTo:current.email,html,apiKey,transport});
   await recordAcceptedEmail(sql,item,receipt.id);
   result.accepted++;
  }catch{
   // Includes ambiguous provider responses and failures persisting acceptance.
   // Never issue a second provider request from this execution.
   await holdEmailForReview(sql,item);result.needsReview++;
  }
 }
 return result;
}
