import { neon } from '@neondatabase/serverless';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const required = ['NEON_AUTH_JWKS_URL','NEON_AUTH_BASE_URL','DATABASE_URL','SLG_SUPABASE_URL','SLG_SUPABASE_SERVICE_ROLE_KEY'];
const env = (key) => process.env[key] || '';
const missing = required.filter((key) => !env(key));
const sql = env('DATABASE_URL') ? neon(env('DATABASE_URL')) : null;
const jwks = env('NEON_AUTH_JWKS_URL') ? createRemoteJWKSet(new URL(env('NEON_AUTH_JWKS_URL'))) : null;
const issuer = env('NEON_AUTH_BASE_URL') ? new URL(env('NEON_AUTH_BASE_URL')).origin : '';
const permittedSupabaseOrigin = 'https://atrkarecooxkzmpkxrdu.supabase.co';
const supabaseConfiguredForGym = (() => {
  try { const u = new URL(env('SLG_SUPABASE_URL')); return u.origin === permittedSupabaseOrigin && (u.pathname === '/' || u.pathname === ''); }
  catch { return false; }
})();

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

async function supabaseRows(path) {
  const base = env('SLG_SUPABASE_URL').replace(/\/$/, '');
  const res = await fetch(base + '/rest/v1/' + path, {
    headers: {
      apikey: env('SLG_SUPABASE_SERVICE_ROLE_KEY'),
      Authorization: 'Bearer ' + env('SLG_SUPABASE_SERVICE_ROLE_KEY'),
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error('permission_lookup_failed');
  return await res.json();
}

async function getCoachPermissions(legacyId, email, legacyEmailConfirmed) {
  const admins = await supabaseRows('app_admins?user_id=eq.' + encodeURIComponent(legacyId) + '&select=user_id&limit=2');
  if (admins.length > 1) throw new Error('ambiguous_admin_record');
  if (admins.length === 1) return { role:'admin', isAdmin:true, canAccessCoachDesk:true };

  if (!legacyEmailConfirmed) return { role:'none', isAdmin:false, canAccessCoachDesk:false };
  const subscriptions = await supabaseRows(
    'coach_subscriptions?email=eq.' + encodeURIComponent(email.toLowerCase()) +
    '&select=status,price_id,checkout_verified,current_period_end&limit=10'
  );
  const now = Date.now();
  const valid = [];
  for (const item of subscriptions) {
    if (!['active','trialing'].includes(item.status) || item.checkout_verified !== true ||
        !item.current_period_end || Date.parse(item.current_period_end) <= now) continue;
    const prices = await supabaseRows(
      'slg_billing_prices?stripe_price_id=eq.' + encodeURIComponent(item.price_id) +
      '&status=in.(active,legacy)&select=stripe_price_id&limit=2'
    );
    if (prices.length === 1) valid.push(item);
  }
  if (valid.length > 1) throw new Error('ambiguous_active_subscription');
  return { role: valid.length ? 'coach' : 'none', isAdmin:false, canAccessCoachDesk:valid.length === 1 };
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      const origin = request.headers.get('origin') || '';
      if (!ALLOWED_ORIGINS.has(origin)) return new Response(null,{status:403});
      return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'}});
    }
    if (request.method !== 'POST') return response(request,405,{ok:false,error:'method_not_allowed'});
    if (request.headers.get('origin') && !ALLOWED_ORIGINS.has(request.headers.get('origin'))) {
      return response(request,403,{ok:false,error:'origin_not_allowed'});
    }
    if (missing.length || !sql || !jwks || !issuer || !supabaseConfiguredForGym) {
      return response(request,503,{ok:false,error:'auth_bridge_not_configured'});
    }
    const auth = request.headers.get('authorization') || '';
    const bearer = /^Bearer ([^\s]+)$/i.exec(auth);
    if (!bearer) return response(request,401,{ok:false,error:'unauthorized'});
    try {
      const { payload } = await jwtVerify(bearer[1], jwks, {
        issuer,
        algorithms:['EdDSA'],
        clockTolerance:5,
        maxTokenAge:'16m',
      });
      const subject = payload.sub;
      if (typeof subject !== 'string' || !UUID.test(subject)) {
        return response(request,401,{ok:false,error:'invalid_subject'});
      }
      const mapped = await sql`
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
      return response(request,200,{ok:true,role:permissions.role,isAdmin:permissions.isAdmin,canAccessCoachDesk:true});
    } catch (error) {
      // Never log bearer tokens, email addresses, UUIDs, SQL, or upstream response bodies.
      const message = error instanceof Error ? error.message : 'unknown';
      const status = ['permission_lookup_failed','ambiguous_admin_record','ambiguous_active_subscription'].includes(message) ? 503 : 401;
      return response(request,status,{ok:false,error:status===503?'permission_check_unavailable':'unauthorized'});
    }
  },
};
