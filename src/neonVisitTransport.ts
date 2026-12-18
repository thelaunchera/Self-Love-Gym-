import {coachSessionRequest} from './coachAuthTransport';
const base='https://slg-api.thelaunchera.workers.dev/coach/visit';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type Choice='Confirmed'|'CannotAttend';
type PublicVisit={firstName:string;type:string;date:string;startTime:string;minutes:number;status:'Pending'|Choice};
const request=(url:string,body:unknown,transport:typeof fetch,token?:string)=>transport(url,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000)});
export async function readNeonVisit(token:string,transport:typeof fetch=fetch):Promise<PublicVisit>{
 if(!/^[a-f0-9]{64}$/.test(token))throw Error('Invalid invitation.');
 const response=await request(base,{action:'get',token},transport);
 if(!response.ok)throw Error('This link is invalid, expired, or the session was rescheduled.');
 const r=await response.json(),v=r?.visit;
 if(r?.ok!==true||!v||typeof v.firstName!=='string'||typeof v.type!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v.date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(v.startTime)||!Number.isSafeInteger(v.minutes)||v.minutes<=0||!['Pending','Confirmed','CannotAttend'].includes(v.status))throw Error('Invalid invitation response.');
 return {firstName:v.firstName,type:v.type,date:v.date,startTime:v.startTime,minutes:v.minutes,status:v.status};
}
export async function respondNeonVisit(token:string,choice:Choice,transport:typeof fetch=fetch):Promise<void>{
 if(!/^[a-f0-9]{64}$/.test(token)||!['Confirmed','CannotAttend'].includes(choice))throw Error('Invalid invitation.');
 const response=await request(base,{action:'respond',token,choice},transport);
 if(!response.ok)throw Error('Could not confirm attendance.');
 const r=await response.json();if(r?.ok!==true||r.status!==choice)throw Error('Could not confirm attendance.');
}
export async function issueNeonVisit(expectedOwnerId:string,sessionId:string,transport:typeof fetch=fetch):Promise<string>{
 if(!uuid.test(expectedOwnerId)||typeof sessionId!=='string'||!sessionId.trim()||sessionId.trim()!==sessionId||sessionId.length>100)throw Error('Invalid session.');
 const session=await coachSessionRequest(transport);if(!session.ok)throw Error('Sign in required.');
 const jwt=session.headers.get('set-auth-jwt'),identity=await session.json();
 if(!jwt||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(jwt)||!uuid.test(identity?.user?.id??'')||identity.user.emailVerified!==true||identity.session?.userId!==identity.user.id||!(Date.parse(identity.session?.expiresAt)>Date.now()))throw Error('Verified session required.');
 const response=await request(base+'/issue',{expectedOwnerId,sessionId},transport,jwt);
 if(!response.ok)throw Error(response.status===409?'This session changed, is in the past, or already has an attendance response.':'Could not create this invitation.');
 const r=await response.json();if(r?.ok!==true||r.ownerId!==expectedOwnerId||typeof r.url!=='string'||!/^https:\/\/gym\.thelaunchera\.com\/apps\/self-love-gym\/\?visit=[a-f0-9]{64}$/.test(r.url))throw Error('Invalid invitation response.');
 return r.url;
}
