import { neon } from '@neondatabase/serverless';
import worker from './worker.js';
const reply=(ok,status,code)=>Response.json({ok,...(code?{code}:{})},{status,headers:{'Cache-Control':'no-store'}});
export default {async fetch(req,env,ctx){
 if(new URL(req.url).pathname!=='/internal/staging-neon-health')return worker.fetch(req,env,ctx);
 if(req.method!=='POST'||!env.STAGING_HEALTH_KEY||req.headers.get('Authorization')!=='Bearer '+env.STAGING_HEALTH_KEY)return reply(false,404);
 let phase='guard';
 try{
  if(env.DATABASE_URL||env.RESEND_API_KEY||env.STRIPE_APPS_LIVE_KEY||env.STRIPE_APPS_LIVE_ENABLED!=='false')return reply(false,503,'isolation_guard');
  if(!env.STAGING_DATABASE_URL)return reply(false,503,'binding_missing');
  phase='parse';
  const u=new URL(env.STAGING_DATABASE_URL);
  if(!['postgres:','postgresql:'].includes(u.protocol)||u.hostname.replace('-pooler.','.')!=='ep-sweet-dream-be6npets.c-9.us-east-2.aws.neon.tech'||!u.username||!u.password)return reply(false,503,'binding_invalid');
  phase='fetch';
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),10000);
  let rows;
  try {
   const sql=neon(env.STAGING_DATABASE_URL,{fetchOptions:{signal:controller.signal,redirect:'error'}});
   rows=await sql.query("SELECT 1 AS probe, (SELECT count(*) FROM (SELECT state_hash FROM slg_private.stripe_oauth_states LIMIT 0) a)=0 AS states, (SELECT count(*) FROM (SELECT coach_id FROM slg_private.stripe_oauth_connections LIMIT 0) b)=0 AS connections, (SELECT count(*) FROM (SELECT legacy_user_id FROM slg_private.auth_identity_map LIMIT 0) c)=0 AS identities",[]);
  } catch(e) {
   if(controller.signal.aborted)return reply(false,503,'probe_fetch_AbortError');
   if(/^[0-9A-Z]{5}$/.test(e?.code||''))return reply(false,503,'neon_http_400_'+e.code);
   throw e;
  } finally {clearTimeout(timeout);}
  phase='response';
  const x=rows?.[0];const ok=rows?.length===1&&(x.probe===1||x.probe==='1')&&x.states===true&&x.connections===true&&x.identities===true;
  return reply(ok,ok?200:503,ok?undefined:'unexpected_result');
 }catch(e){const kind=['TypeError','AbortError','SyntaxError','RangeError','Error'].includes(e?.name)?e.name:'Other';return reply(false,503,'probe_'+phase+'_'+kind);}
}};
