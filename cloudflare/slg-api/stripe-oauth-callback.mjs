// Stripe Apps OAuth callback. Adapter must atomically consume state and persist
// encrypted credentials with exclusive account ownership. No production wiring here.
const headers = {'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Type':'text/plain; charset=utf-8','X-Content-Type-Options':'nosniff'};
const reply = (status, text) => new Response(text,{status,headers});
const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), b=>b.toString(16).padStart(2,'0')).join('');
export async function stripeOAuthCallback(request, env, repository, transport=fetch) {
  if (env.STRIPE_APPS_OAUTH_ENABLED !== 'true') return reply(503,'Connection unavailable');
  if (request.method !== 'GET') return reply(405,'Method not allowed');
  try {
    const url = new URL(request.url);
    const configured = new URL(env.STRIPE_APPS_CALLBACK_URL);
    if (configured.protocol !== 'https:' || configured.search || configured.hash || configured.username || configured.password || url.origin !== configured.origin || url.pathname !== configured.pathname) return reply(400,'Invalid callback');
    const states = url.searchParams.getAll('state');
    const codes = url.searchParams.getAll('code');
    if (states.length !== 1 || !/^[a-f0-9]{64}$/.test(states[0])) return reply(400,'Invalid authorization');
    if (codes.length !== 1 || !/^ac_[A-Za-z0-9_]{1,512}$/.test(codes[0]) || url.searchParams.has('error')) return reply(400,'Authorization not completed');
    const keyBytes = Uint8Array.from(atob(env.STRIPE_APPS_TOKEN_ENCRYPTION_KEY || ''), c=>c.charCodeAt(0));
    if (keyBytes.length !== 32) return reply(503,'Connection unavailable');
    const key = await crypto.subtle.importKey('raw',keyBytes,'AES-GCM',false,['encrypt']);
    const state = await repository.consumeState(hex(await crypto.subtle.digest('SHA-256',encoder.encode(states[0]))));
    if (!state || !['test','live'].includes(state.mode) || !state.coachId) return reply(400,'Invalid or expired authorization');
    if (!await repository.isCoachApproved(state.coachId)) return reply(403,'Connection unavailable');
    if (state.mode === 'live' && env.STRIPE_APPS_LIVE_ENABLED !== 'true') return reply(503,'Connection unavailable');
    const developerKey = state.mode === 'live' ? env.STRIPE_APPS_LIVE_KEY : env.STRIPE_APPS_TEST_KEY;
    if (!new RegExp('^(sk|rk)_'+state.mode+'_').test(developerKey || '')) return reply(503,'Connection unavailable');
    const result = await transport('https://api.stripe.com/v1/oauth/token',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Basic '+btoa(developerKey+':'),'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({code:codes[0],grant_type:'authorization_code'})
    });
    if (!result.ok) return reply(502,'Authorization exchange failed');
    const token = await result.json();
    if (token.scope !== 'stripe_apps' || token.token_type !== 'bearer' || token.livemode !== (state.mode === 'live') || !/^acct_[A-Za-z0-9]+$/.test(token.stripe_user_id || '') || typeof token.access_token !== 'string' || !token.access_token || typeof token.refresh_token !== 'string' || !token.refresh_token) return reply(502,'Invalid authorization response');
    const encrypt = async (value, purpose) => {
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const aad=encoder.encode(JSON.stringify([state.coachId,state.mode,token.stripe_user_id,purpose]));
      const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},key,encoder.encode(value));
      return {iv:hex(iv),ciphertext:hex(ciphertext),version:1};
    };
    const saved = await repository.saveExclusive({coachId:state.coachId,mode:state.mode,accountId:token.stripe_user_id,access:await encrypt(token.access_token,'access'),refresh:await encrypt(token.refresh_token,'refresh'),expiresAt:new Date(Date.now()+3600000).toISOString()});
    if (!saved) return reply(409,'Account connection unavailable');
    return new Response(null,{status:303,headers:{...headers,Location:'https://gym.thelaunchera.com/apps/self-love-gym/?stripe_oauth=connected'}});
  } catch { return reply(503,'Connection unavailable'); }
}
