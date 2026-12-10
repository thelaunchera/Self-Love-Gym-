import { neon } from '@neondatabase/serverless';
import worker from './worker.js';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import studioHtml from '../../public/self-love-gym/studio/index.html';
import { checkJwtLocally } from '../../public/auth-staging/jwt-verifier.js';
import pushWorkerSource from '../../public/self-love-gym/studio/push-sw.txt';
const previewOrigin='https://slg-api-oauth-staging.thelaunchera.workers.dev';
const previewHeaders={'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store, max-age=0','X-Robots-Tag':'noindex, nofollow, noarchive','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer'};

const issuer='https://ep-sweet-dream-be6npets.neonauth.c-9.us-east-2.aws.neon.tech';
const jwks=createRemoteJWKSet(new URL(issuer+'/neondb/auth/.well-known/jwks.json'));
async function verifyStagingJwt(token){
 try{const {payload}=await jwtVerify(token,jwks,{issuer,audience:issuer,requiredClaims:['iss','aud','sub','iat','exp'],algorithms:['EdDSA'],clockTolerance:5,maxTokenAge:'16m'});return payload.sub;}catch(e){if(['ERR_JWKS_TIMEOUT','ERR_JWKS_INVALID','ERR_JWKS_MULTIPLE_MATCHING_KEYS'].includes(e?.code)||e instanceof TypeError)throw Error('Staging JWT verifier unavailable');return null;}
}
const reply=(ok,status,code)=>Response.json({ok,...(code?{code}:{})},{status,headers:{'Cache-Control':'no-store'}});
export default {async fetch(req,env,ctx){
 const target=new URL(req.url);
 if(target.origin===previewOrigin&&target.pathname==='/studio-preview/'&&req.method==='GET'){
  const exact='const STUDIO_STAGING=location.pathname.startsWith("/studio-preview/");';
  if(studioHtml.split(exact).length!==2||!studioHtml.includes('const STUDIO_NEON_ENABLED=true;'))return new Response('Preview build mismatch',{status:503,headers:previewHeaders});
  // Only the exact, isolated preview origin and path above can force staging.
  const html=studioHtml.replace(exact,'const STUDIO_STAGING=true;');
  return new Response(html,{status:200,headers:previewHeaders});
 }
 if(target.origin===previewOrigin&&target.pathname==='/studio-preview/push-sw.js'&&req.method==='GET'){
  // Give the preview an independent SW scope; never overwrite the live Gym Studio registration.
  return new Response(pushWorkerSource,{status:200,headers:{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Service-Worker-Allowed':'/studio-preview/'}});
 }
 if(target.origin===previewOrigin&&target.pathname==='/auth-staging/jwt-verifier.js'&&req.method==='GET'){
  const source='export const checkJwtLocally='+checkJwtLocally.toString()+';\n';
  return new Response(source,{status:200,headers:{...previewHeaders,'Content-Type':'text/javascript; charset=utf-8'}});
 }
 if(target.origin===previewOrigin&&target.pathname.startsWith('/studio/')&&req.headers.get('Origin')===previewOrigin){
  // Only the existing staging Worker origin can enter this preview pathway.
  // The underlying admin handler still validates signed JWTs and the owner mapping.
  const headers=new Headers(req.headers);headers.set('Origin','https://gym.thelaunchera.com');
  req=new Request(req,{headers});
 }
 if(new URL(req.url).pathname!=='/internal/staging-neon-health'){
  const guardedEnv=Object.create(env);
  guardedEnv.STAGING_JWT_VERIFIER=verifyStagingJwt;
  guardedEnv.STAGING_SQL_DRIVER=async(query,params)=>{
   if(env.DATABASE_URL||env.RESEND_API_KEY||env.STRIPE_APPS_LIVE_KEY||env.STRIPE_APPS_LIVE_ENABLED!=='false')throw Error('Staging isolation guard');
   const u=new URL(env.STAGING_DATABASE_URL);
   if(!['postgres:','postgresql:'].includes(u.protocol)||u.hostname.replace('-pooler.','.')!=='ep-sweet-dream-be6npets.c-9.us-east-2.aws.neon.tech'||u.pathname!=='/neondb'||!u.username||!u.password)throw Error('Staging database unavailable');
   const controller=new AbortController();
   const timer=setTimeout(()=>controller.abort(),15000);
   try{return await neon(env.STAGING_DATABASE_URL).query(query,params,{fetchOptions:{signal:controller.signal}});}finally{clearTimeout(timer);}
  };
  return worker.fetch(req,guardedEnv,ctx);
 }
 if(req.method!=='POST'||!env.STAGING_HEALTH_KEY||req.headers.get('Authorization')!=='Bearer '+env.STAGING_HEALTH_KEY)return reply(false,404);
 let phase='guard';
 try{
  if(env.DATABASE_URL||env.RESEND_API_KEY||env.STRIPE_APPS_LIVE_KEY||env.STRIPE_APPS_LIVE_ENABLED!=='false')return reply(false,503,'isolation_guard');
  if(!env.STAGING_DATABASE_URL)return reply(false,503,'binding_missing');
  phase='parse';
  const u=new URL(env.STAGING_DATABASE_URL);
  if(!['postgres:','postgresql:'].includes(u.protocol)||u.hostname.replace('-pooler.','.')!=='ep-sweet-dream-be6npets.c-9.us-east-2.aws.neon.tech'||!u.username||!u.password)return reply(false,503,'binding_invalid');
  phase='crypto';
  const keys=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
  const data=new TextEncoder().encode('slg-staging-health');
  const signature=await crypto.subtle.sign('Ed25519',keys.privateKey,data);
  const jwk=await crypto.subtle.exportKey('jwk',keys.publicKey);
  const imported=await crypto.subtle.importKey('jwk',jwk,{name:'Ed25519'},false,['verify']);
  if(!await crypto.subtle.verify('Ed25519',imported,signature,data))return reply(false,503,'crypto_verification_failed');
  phase='fetch';
  const sql=neon(env.STAGING_DATABASE_URL);
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),15000);
  let rows;
  try{
   rows=await sql.query("SELECT 1 AS probe, (SELECT count(*) FROM (SELECT state_hash FROM slg_private.stripe_oauth_states LIMIT 0) a)=0 AS states, (SELECT count(*) FROM (SELECT coach_id FROM slg_private.stripe_oauth_connections LIMIT 0) b)=0 AS connections, (SELECT count(*) FROM (SELECT legacy_user_id FROM slg_private.auth_identity_map LIMIT 0) c)=0 AS identities, (SELECT count(*) FROM (SELECT id FROM neon_auth.\"user\" WHERE \"emailVerified\"=true LIMIT 0) d)=0 AS auth_users, (SELECT count(*) FROM (SELECT user_id FROM public.app_admins LIMIT 0) e)=0 AS admins",[],{fetchOptions:{signal:controller.signal}});
  }finally{clearTimeout(timeout);}
  phase='response';
  const x=rows?.[0];const ok=rows?.length===1&&(x.probe===1||x.probe==='1')&&x.states===true&&x.connections===true&&x.identities===true&&x.auth_users===true&&x.admins===true;
  return reply(ok,ok?200:503,ok?undefined:'unexpected_result');
 }catch(e){if(/^[0-9A-Z]{5}$/.test(e?.code||''))return reply(false,503,'neon_sql_'+e.code);const kind=['TypeError','AbortError','SyntaxError','RangeError','Error'].includes(e?.name)?e.name:'Other';return reply(false,503,'probe_'+phase+'_'+kind);}
}};
