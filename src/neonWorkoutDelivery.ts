// Fixed production transport; caller must explicitly confirm a saved revision.
const AUTH="https://ep-soft-rice-beei6dq0.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth";
const SEND="https://slg-api.thelaunchera.workers.dev/coach/workout/send";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type NativeWorkoutReceipt={sent:number;confirmed:boolean;queued:number;remaining:number;review:number;blocked:string|null;native:true};
export async function sendNeonWorkout(expectedOwnerId:string,workoutId:string,revision:number,locale:'en'|'es',transport:typeof fetch=fetch):Promise<NativeWorkoutReceipt>{
 if(!uuid.test(expectedOwnerId)||!workoutId.trim()||workoutId!==workoutId.trim()||workoutId.length>128||!Number.isSafeInteger(revision)||revision<1||!['en','es'].includes(locale))throw Error('Save the workout before sending.');
 const session=await transport(AUTH+'/get-session',{credentials:'include',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000)});
 if(!session.ok)throw Error('Sign in required.');
 const token=session.headers.get('set-auth-jwt'),identity=await session.json();
 if(!token||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(token)||!uuid.test(identity?.user?.id??'')||identity.user.emailVerified!==true||identity.session?.userId!==identity.user.id||!(Date.parse(identity.session?.expiresAt)>Date.now()))throw Error('Verified session required.');
 const response=await transport(SEND,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({expectedOwnerId,workoutId,revision,locale,confirm:true}),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(45000)});
 if(!response.ok)throw Error('Workout delivery could not be confirmed.');
 const v=await response.json();
 if(v.ok!==true||v.ownerId!==expectedOwnerId||v.workoutId!==workoutId||![v.total,v.sent,v.pending,v.review,v.remaining].every(n=>Number.isSafeInteger(n)&&n>=0)||v.total<1||v.total>100||v.sent+v.pending+v.review+v.remaining!==v.total||v.confirmed!==(v.sent===v.total)||!(v.blocked===null||['blocked','attachment_limit','media_unverified'].includes(v.blocked)))throw Error('Invalid workout receipt.');
 return {native:true,sent:v.sent,confirmed:v.confirmed,queued:v.pending,remaining:v.remaining,review:v.review,blocked:v.blocked};
}
