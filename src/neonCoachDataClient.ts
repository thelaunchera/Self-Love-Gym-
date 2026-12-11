import { coachSessionRequest } from './coachAuthTransport';
// Explicit staging transport; production services remain single-provider.
const AUTH='https://ep-sweet-dream-be6npets.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth';
const API='https://br-young-shape-betnktlh-coachauthbridge.compute.c-9.us-east-2.aws.neon.tech/coach-data';
type Profile={name:string;phone:string;coachName?:string;brandColor?:string;signature?:string};
// Normalize optional legacy profile fields at the verified owner-scoped response boundary.
export function normalizeCoachProfile(value:unknown):Required<Profile>{
 if(value===null||typeof value!=='object'||Array.isArray(value))throw Error('Invalid coach profile response');
 const raw=value as Record<string,unknown>;
 const field=(key:string)=>typeof raw[key]==='string'?raw[key] as string:'';
 const color=field('brandColor');
 return {name:field('name'),phone:field('phone'),coachName:field('coachName'),signature:field('signature'),brandColor:/^#[0-9a-f]{6}$/i.test(color)?color:'#222222'};
}
type Templates=Record<string,Partial<Record<'en'|'es',{subject:string;body:string}>>>;
export function createNeonCoachDataClient(expectedLegacyId:string,transport:typeof fetch=fetch, environment:'staging'|'production'='staging'){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(expectedLegacyId))throw Error('Invalid coach identity');
 async function call(action:string,data?:unknown){
  const session=environment==='production'?await coachSessionRequest(transport):await transport(AUTH+'/get-session',{credentials:'include',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
  if(!session.ok)throw Error('Neon sign-in required');
  const token=session.headers.get('set-auth-jwt'),identity=await session.json();
  if(!token||!identity?.user?.id||!identity?.session?.expiresAt)throw Error('Neon sign-in required');
  const response=await transport(environment==='production'?API.replace('br-young-shape-betnktlh','br-round-fog-beqd3h4i'):API,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action,expectedLegacyId,...(data===undefined?{}:{data})}),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
  if(!response.ok)throw Error('Coach data request failed ('+response.status+')');
  const result=await response.json();
  if(result.ok!==true||result.ownerId!==expectedLegacyId)throw Error('Invalid coach data response');
  return result;
 }
 return {
  getBusinessProfile:async()=>normalizeCoachProfile((await call('profile-read')).data),
  saveBusinessProfile:async(profile:Profile)=>normalizeCoachProfile((await call('profile-write',profile)).data),
  getCoachTemplates:async()=>(await call('templates-read')).data,
  saveCoachTemplates:async(templates:Templates)=>(await call('templates-write',templates)).data,
  getEmailPreferences:async()=>(await call('email-preferences-read')).preferences,
  saveEmailPreferences:async(update:Record<string,boolean|string>)=>(await call('email-preferences-write',update)).preferences,
  editEmailDraft:async(draft:{id:string;recipient:string;subject:string;body:string;locale:'en'|'es'})=>call('email-queue-edit',draft),
  approveEmailDraft:async(draft:{id:string;recipient:string;subject:string;body:string;locale:'en'|'es'})=>{
   const result=await call('email-queue-approve',draft);
   if(result.id!==draft.id||result.status!=='pending'||typeof result.approved_at!=='string'||!result.approved_at)throw Error('Approval could not be confirmed');
   return result;
  },
  cancelEmailDraft:async(id:string)=>call('email-queue-cancel',{id}),
  listEmailQueue:async()=>(await call('email-queue-list')).items,
  getWorkoutDeliveryStatus:async(workoutId:string):Promise<'sent'|'pending'|'failed'|'unknown'>=>{
   const result=await call('workout-delivery-status',{workoutId});
   if(!['sent','pending','failed','unknown'].includes(result.status))throw Error('Invalid workout status');
   return result.status;
  },
  listVisits:async()=>(await call('visit-list')).items,
  markVisit:async(sessionId:string,status:'Scheduled'|'Attended'|'NoShow')=>call('visit-mark',{sessionId,status}),
  getPaymentStatus:async()=>{const {ownerId,ok,...status}=await call('payment-status');return status;},
  listPayments:async()=>{const {links,payments}=await call('payment-list');return {links,payments};}
 };
}
