import { Miniflare } from 'miniflare';
import assert from 'node:assert/strict';
const origin='https://gym.thelaunchera.com';
const auth='https://ep-soft-rice-beei6dq0.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth';
for (const enabled of [false,true]) {
 const mf=new Miniflare({modules:true,scriptPath:new URL('./worker.mjs',import.meta.url).pathname,compatibilityDate:'2025-11-25',bindings:{ENABLE_PUBLIC_APP_AUTH:String(enabled),ENABLE_STUDIO_AUTH:String(enabled),ENABLE_STAGING_SESSION:'false',STRIPE_APPS_OAUTH_ENABLED:'false',STRIPE_APPS_LIVE_ENABLED:'false',NEON_AUTH_URL:auth,NEON_JWT_ISSUER:new URL(auth).origin,NEON_JWT_AUDIENCE:'isolated-qa'}});
 try {
  const base=await mf.ready;
  async function check(path,method,status,headers={Origin:origin}) {
   const r=await fetch(new URL(path,base),{method,headers,redirect:'manual'});
   assert.equal(r.status,status,method+' '+path);
   console.log(method,path,r.status);
  }
  await check('/','GET',200);
  await check('/stripe/oauth/callback','GET',503);
  await check('/stripe/oauth/refresh','POST',503);
  for(const path of ['/apps/access','/apps/preferences','/studio/session','/studio/products','/studio/overview','/studio/inquiries','/studio/freebies','/studio/notifications','/studio/editorial']){
   await check(path,'OPTIONS',204);
   await check(path,'GET',405);
   await check(path,'POST',403,{Origin:'https://invalid.example'});
   await check(path,'POST',enabled?401:503);
   await check(path,'POST',enabled?401:503,{Origin:origin,Authorization:'Bearer invalid'});
  }
 } finally {await mf.dispose();}
}
