import { coachSessionRequest } from './coachAuthTransport';
// Staging adapter. Do not enable mixed-provider writes in the production app.
const AUTH='https://ep-sweet-dream-be6npets.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth';
const BRIDGE='https://br-young-shape-betnktlh-coachauthbridge.compute.c-9.us-east-2.aws.neon.tech/workspace';
const lists=['clients','sessions','payments','checkins','memberships','reminders'];
export function createNeonWorkspaceClient(expectedLegacyId:string, transport:typeof fetch=fetch, environment:'staging'|'production'='staging'){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(expectedLegacyId))throw new Error('Invalid workspace identity');
 async function call(action:'workspace-read'|'workspace-write',workspace?:Record<string,unknown>){
  const session=environment==='production'?await coachSessionRequest(transport):await transport(AUTH+'/get-session',{credentials:'include',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
  if(!session.ok)throw new Error('Neon sign-in required');
  const token=session.headers.get('set-auth-jwt'), identity=await session.json();
  if(!token||!identity?.user?.id||!identity?.session?.expiresAt)throw new Error('Neon sign-in required');
  const response=await transport(environment==='production'?BRIDGE.replace('br-young-shape-betnktlh','br-round-fog-beqd3h4i'):BRIDGE,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action,expectedLegacyId,...(workspace?{workspace}:{})}),credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'});
  if(response.status===409)throw new Error('409 Conflict');
  if(!response.ok)throw new Error('Neon workspace request failed ('+response.status+')');
  const result=await response.json();
  if(result.ok!==true||result.ownerId!==expectedLegacyId||!Number.isSafeInteger(result.data?.revision)||!lists.every(k=>Array.isArray(result.data[k])))throw new Error('Invalid Neon workspace response');
  return {data:result.data};
 }
 return {get:()=>call('workspace-read'),put:(next:Record<string,unknown>)=>call('workspace-write',next)};
}
