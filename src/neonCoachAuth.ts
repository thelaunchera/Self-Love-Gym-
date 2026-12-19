// Production-only OTP transport. Never persist bearer tokens in browser storage.
import { COACH_AUTH as AUTH } from './coachAuthTransport';
const BRIDGE='https://br-round-fog-beqd3h4i-coachauthbridge.compute.c-9.us-east-2.aws.neon.tech/';
export class CoachAuthRequestError extends Error {
 constructor(readonly status:number){super('Authentication request failed');this.name='CoachAuthRequestError';}
}
export async function neonAuthRequest(path:string,body?:Record<string,unknown>){
 const response=await fetch(AUTH+path,{method:body?'POST':'GET',credentials:'include',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000),headers:{'X-SLG-Coach-Auth':'1',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 if(!response.ok && !(path==='/get-session' && body===undefined && response.status===401))throw new CoachAuthRequestError(response.status);
 return response;
}
export const neonCoachAuth={
 async sendCode(email:string){await neonAuthRequest('/email-otp/send-verification-otp',{email:email.trim().toLowerCase(),type:'sign-in'});},
 async verifyCode(email:string,otp:string){if(!/^\d{6,8}$/.test(otp))throw Error('Invalid verification code');await neonAuthRequest('/sign-in/email-otp',{email:email.trim().toLowerCase(),otp});return this.getUser();},
 async getUser(){
  const response=await neonAuthRequest('/get-session');
  if(response.status===401)return null;
  const session=await response.json();
  if(session===null || (session?.user===null && session?.session===null))return null;
  if(!session?.user||!session?.session)throw Error('Invalid session response');
  const token=response.headers.get('set-auth-jwt');
  if(typeof token!=='string'||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(token)||session.user.emailVerified!==true||session.session.userId!==session.user.id||!Number.isFinite(Date.parse(session.session.expiresAt))||Date.parse(session.session.expiresAt)<=Date.now())throw Error('Verified session required');
  const result=await fetch(BRIDGE,{method:'POST',headers:{Authorization:'Bearer '+token},credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
  if(!result.ok)throw Error(result.status===403?'No authorized Coach Desk membership or identity.':'Coach Desk authorization unavailable');
  const access=await result.json();
  if(access.ok!==true||access.canAccessCoachDesk!==true||!['admin','coach'].includes(access.role))throw Error('Coach Desk access denied');
  const workspace=await fetch(BRIDGE+'workspace',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action:'workspace-read'}),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
  if(!workspace.ok)throw Error('Workspace identity unavailable');
  const owner=await workspace.json();
  if(owner.ok!==true||! /^[0-9a-f-]{36}$/i.test(owner.ownerId))throw Error('Invalid workspace identity');
  return {userId:owner.ownerId,email:session.user.email,name:session.user.name, isAdmin:access.isAdmin===true};
 },
 async signOut(){await neonAuthRequest('/sign-out',{});}
};
