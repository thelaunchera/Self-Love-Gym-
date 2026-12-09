// Explicit staging transport; production services remain single-provider.
const AUTH='https://ep-sweet-dream-be6npets.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth';
const API='https://br-young-shape-betnktlh-coachauthbridge.compute.c-9.us-east-2.aws.neon.tech/coach-data';
type Profile={name:string;phone:string;coachName?:string;brandColor?:string;signature?:string};
type Templates=Record<string,Partial<Record<'en'|'es',{subject:string;body:string}>>>;
export function createNeonCoachDataClient(expectedLegacyId:string,transport:typeof fetch=fetch, environment:'staging'|'production'='staging'){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(expectedLegacyId))throw Error('Invalid coach identity');
 async function call(action:string,data?:unknown){
  const session=await transport((environment==='production'?AUTH.replace('ep-sweet-dream-be6npets','ep-soft-rice-beei6dq0'):AUTH)+'/get-session',{credentials:'include',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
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
  getBusinessProfile:async()=> (await call('profile-read')).data,
  saveBusinessProfile:async(profile:Profile)=>(await call('profile-write',profile)).data,
  getCoachTemplates:async()=>(await call('templates-read')).data,
  saveCoachTemplates:async(templates:Templates)=>(await call('templates-write',templates)).data,
  getEmailPreferences:async()=>(await call('email-preferences-read')).preferences,
  saveEmailPreferences:async(update:Record<string,boolean|string>)=>(await call('email-preferences-write',update)).preferences,
  editEmailDraft:async(draft:{id:string;recipient:string;subject:string;body:string;locale:'en'|'es'})=>call('email-queue-edit',draft),
  approveEmailDraft:async(id:string)=>{const r=await call('email-queue-approve',{id});if(r.id!==id||typeof r.approved_at!=='string'||!Number.isFinite(Date.parse(r.approved_at)))throw Error('Invalid approval response');return r;},
  cancelEmailDraft:async(id:string)=>call('email-queue-cancel',{id}),
  listEmailQueue:async()=>(await call('email-queue-list')).items,
  issueVisit:async(sessionId:string)=>{const r=await call('visit-issue',{sessionId});if(typeof r.url!=='string'||!/^https:\/\/gym\.thelaunchera\.com\/apps\/self-love-gym\/\?visit=[a-f0-9]{64}$/.test(r.url))throw Error('Invalid invitation URL');return r.url;},
  listVisits:async()=>(await call('visit-list')).items,
  markVisit:async(sessionId:string,status:'Scheduled'|'Attended'|'NoShow')=>call('visit-mark',{sessionId,status}),
  listPayments:async()=>{const {links,payments}=await call('payment-list');return {links,payments};}
 };
}
