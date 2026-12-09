import { authorizeAutomation } from './automation-auth.js';
import { publicVisitAction } from './public-visit.js';
import { enrollCoach } from './enrollment.js';
import { coachDataAction } from './coach-data.js';
import { workspaceAction } from './workspace.js';
import { neon } from '@neondatabase/serverless';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const required = ['NEON_AUTH_JWKS_URL','NEON_AUTH_BASE_URL','DATABASE_URL'];
const env = (key) => process.env[key] || '';
const missing = required.filter((key) => !env(key));
const sql = env('DATABASE_URL') ? neon(env('DATABASE_URL')) : null;
const jwks = env('NEON_AUTH_JWKS_URL') ? createRemoteJWKSet(new URL(env('NEON_AUTH_JWKS_URL'))) : null;
const issuer = env('NEON_AUTH_BASE_URL') ? new URL(env('NEON_AUTH_BASE_URL')).origin : '';
const PRODUCTION_ISSUER = 'https://ep-soft-rice-beei6dq0.neonauth.c-9.us-east-2.aws.neon.tech';
const STAGING_ISSUER = 'https://ep-sweet-dream-be6npets.neonauth.c-9.us-east-2.aws.neon.tech';
const production = env('SLG_AUTH_BRIDGE_MODE') === 'production';
const expectedIssuer = production ? PRODUCTION_ISSUER : STAGING_ISSUER;
const expectedAuthBase = expectedIssuer + '/neondb/auth';
const validAuthConfig = env('NEON_AUTH_BASE_URL').replace(/\/$/,'') === expectedAuthBase
  && env('NEON_AUTH_JWKS_URL') === expectedAuthBase + '/.well-known/jwks.json';
const ALLOWED_ORIGINS = new Set(['https://gym.thelaunchera.com']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function response(request, status, body) {
  const origin = request.headers.get('origin') || '';
  const headers = { 'Content-Type':'application/json', 'Cache-Control':'no-store', 'Vary':'Origin' };
  if (ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Headers'] = 'authorization, content-type';
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
  }
  return new Response(JSON.stringify(body), { status, headers });
}

async function getCoachPermissions(legacyId, email, legacyEmailConfirmed) {
  // Match the historic coach_is_approved() authorization semantics.
  // Both access-control tables are already present in Neon staging.
  // The identity and email are obtained from a signed JWT + server-side mapping,
  // never from a request body or query string.
  const rows = await sql`
    select
      exists (
        select 1 from public.app_admins a where a.user_id = ${legacyId}::uuid
      ) as is_admin,
      (
        ${legacyEmailConfirmed}::boolean
        and exists (
          select 1
          from public.coach_subscriptions s
          join public.slg_billing_prices p
            on p.stripe_price_id = s.price_id
           and p.status in ('active','legacy')
          where s.email = lower(btrim(${email}))
            and s.status in ('active','trialing')
            and s.checkout_verified = true
            and s.current_period_end > now()
        )
      ) as has_active_subscription
  `;
  if (rows.length !== 1) throw new Error('permission_lookup_failed');
  const isAdmin = rows[0].is_admin === true;
  const coach = rows[0].has_active_subscription === true;
  return {
    role: isAdmin ? 'admin' : coach ? 'coach' : 'none',
    isAdmin,
    canAccessCoachDesk: isAdmin || coach,
  };
}

export default {
  async fetch(request) {
    // Readiness only: never claim queue items or contact Resend from this route.
    if(new URL(request.url).pathname==='/automation/email/readiness'){
      const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
      if(request.method!=='POST')return reply(405,{ok:false});
      if(request.headers.has('origin'))return reply(403,{ok:false});
      const secret=env('SLG_NEON_AUTOMATION_TOKEN');
      if(secret.length<32||secret.length>512)return reply(503,{ok:false});
      if(!(await authorizeAutomation(request,secret)))return reply(401,{ok:false});
      return reply(200,{ok:true,databaseConfigured:!!sql,deliveryEnabled:false});
    }
    if (request.method === 'OPTIONS') {
      const origin = request.headers.get('origin') || '';
      if (!ALLOWED_ORIGINS.has(origin)) return new Response(null,{status:403});
      return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'}});
    }
    if (request.method !== 'POST') return response(request,405,{ok:false,error:'method_not_allowed'});
    if (request.headers.get('origin') && !ALLOWED_ORIGINS.has(request.headers.get('origin'))) {
      return response(request,403,{ok:false,error:'origin_not_allowed'});
    }
    if (missing.length || !sql || !jwks || issuer !== expectedIssuer || !validAuthConfig) {
      return response(request,503,{ok:false,error:'auth_bridge_not_configured'});
    }
    // Only the explicitly enabled invitation capability route bypasses coach JWT auth.
    if(new URL(request.url).pathname==='/visit'){
      if(env('SLG_PUBLIC_VISITS_ENABLED')!=='true')return response(request,503,{ok:false,error:'visits_unavailable'});
      if(request.headers.get('origin')!=='https://gym.thelaunchera.com')return response(request,403,{ok:false,error:'origin_not_allowed'});
      if(request.headers.get('content-type')?.split(';')[0]!=='application/json')return response(request,415,{ok:false,error:'json_required'});
      try{
        const reader=request.body?.getReader();if(!reader)return response(request,400,{ok:false,error:'invalid_body'});
        let size=0;const chunks=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024){await reader.cancel();return response(request,413,{ok:false,error:'body_too_large'});}chunks.push(value);}
        let body;try{body=JSON.parse(await new Blob(chunks).text());}catch{return response(request,400,{ok:false,error:'invalid_json'});}
        const [status,result]=await publicVisitAction(sql,body);return response(request,status,result);
      }catch{return response(request,503,{ok:false,error:'visits_unavailable'});}
    }
    const auth = request.headers.get('authorization') || '';
    const bearer = /^Bearer ([^\s]+)$/i.exec(auth);
    if (!bearer) return response(request,401,{ok:false,error:'unauthorized'});
    let payload;
    try {
      ({ payload } = await jwtVerify(bearer[1], jwks, {
        issuer: expectedIssuer,
        audience: expectedIssuer,
        requiredClaims: ['iss','aud','sub','iat','exp'],
        algorithms:['EdDSA'],
        clockTolerance:5,
        maxTokenAge:'16m',
      }));
    } catch {
      return response(request,401,{ok:false,error:'unauthorized'});
    }
    try {
      const subject = payload.sub;
      if (typeof subject !== 'string' || !UUID.test(subject)) {
        return response(request,401,{ok:false,error:'invalid_subject'});
      }
      const lookupIdentity = () => sql`
        select m.legacy_user_id, m.mapping_status,
               u.email, u."emailVerified", a.email as legacy_email,
               a.email_confirmed_at as legacy_email_confirmed_at
        from slg_private.auth_identity_map m
        join neon_auth."user" u on u.id = m.neon_auth_user_id
        join auth.users a on a.id = m.legacy_user_id
        where m.neon_auth_user_id = ${subject}::uuid
          and lower(btrim(a.email)) = lower(btrim(u.email))
        limit 2
      `;
      let mapped = await lookupIdentity();
      if (mapped.length === 0 && new URL(request.url).pathname === '/' && env('SLG_NATIVE_ENROLLMENT_ENABLED') === 'true') {
        await enrollCoach(sql, subject);
        mapped = await lookupIdentity();
      }
      if (mapped.length !== 1) return response(request,403,{ok:false,error:'identity_mapping_not_found'});
      const identity = mapped[0];
      if (identity.mapping_status !== 'verified' || identity.emailVerified !== true) {
        return response(request,403,{ok:false,error:'identity_mapping_not_verified'});
      }
      if (!UUID.test(identity.legacy_user_id) || typeof identity.email !== 'string') {
        return response(request,403,{ok:false,error:'identity_mapping_invalid'});
      }
      // Preserve the source coach_is_approved() paid-subscription email verification gate.
      const permissions = await getCoachPermissions(
        identity.legacy_user_id, identity.email, identity.legacy_email_confirmed_at !== null
      );
      if (!permissions.canAccessCoachDesk) return response(request,403,{ok:false,error:'coach_access_not_active'});
      const route = new URL(request.url).pathname;
      if(route==='/stripe/oauth/start'){
        if(production || env('STRIPE_APPS_OAUTH_ENABLED')!=='true')return response(request,503,{ok:false,error:'oauth_unavailable'});
        const bytes=crypto.getRandomValues(new Uint8Array(32));
        const state=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
        const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(state))),b=>b.toString(16).padStart(2,'0')).join('');
        const rows=await sql`insert into slg_private.stripe_oauth_states(state_hash,coach_id,mode) values (${hash},${identity.legacy_user_id}::uuid,'test') returning state_hash`;
        if(rows.length!==1)return response(request,503,{ok:false,error:'oauth_unavailable'});
        return response(request,200,{ok:true,state,mode:'test'});
      }

      if(route==='/workspace'||route==='/coach-data'){
        if(request.headers.get('content-type')?.split(';')[0]!=='application/json')return response(request,415,{ok:false,error:'json_required'});
        const reader=request.body?.getReader(); if(!reader)return response(request,400,{ok:false,error:'invalid_body'});
        let size=0;const parts=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2*1024*1024){await reader.cancel();return response(request,413,{ok:false,error:'workspace_too_large'});}parts.push(value);}
        let body;try{body=JSON.parse(await new Blob(parts).text());}catch{return response(request,400,{ok:false,error:'invalid_json'});}
        if(route==='/coach-data'){
          if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['action','data','expectedLegacyId'].includes(k)))return response(request,400,{ok:false,error:'invalid_body'});
          if(body.expectedLegacyId!==identity.legacy_user_id)return response(request,403,{ok:false,error:'workspace_identity_mismatch'});
          const [status,result]=await coachDataAction(sql,identity.legacy_user_id,body.action,body.data);
          return response(request,status,status===200?{...result,ownerId:identity.legacy_user_id}:result);
        }
        if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['action','workspace','expectedLegacyId'].includes(k)))return response(request,400,{ok:false,error:'invalid_body'});
        // Writes must bind the authenticated canonical owner to the UI's expected workspace.
        // This value is only a consistency check, never the source of SQL authorization.
        if((body.action==='workspace-write'||body.expectedLegacyId!==undefined)&&body.expectedLegacyId!==identity.legacy_user_id)return response(request,403,{ok:false,error:'workspace_identity_mismatch'});
        const [status,result]=await workspaceAction(sql,identity.legacy_user_id,body.action,body.workspace);
        return response(request,status,status===200?{...result,ownerId:identity.legacy_user_id}:result);
      }
      if(route!=='/')return response(request,404,{ok:false,error:'not_found'});
      return response(request,200,{ok:true,role:permissions.role,isAdmin:permissions.isAdmin,canAccessCoachDesk:true});
    } catch {
      // Fail closed on invalid JWTs, unavailable database, or unexpected failures.
      // Never log bearer tokens, identity details, SQL, or upstream response bodies.
      return response(request,503,{ok:false,error:'auth_bridge_verification_unavailable'});
    }
  },
};
