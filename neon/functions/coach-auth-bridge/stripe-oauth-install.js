// Used only after the existing Coach Auth Bridge verifies identity and persists state.
const callback='https://slg-api-oauth-staging.thelaunchera.workers.dev/stripe/oauth/callback';
export function stripeExternalTestConfig(raw){
 if(typeof raw!=='string'||!raw)return null;
 try{
  const u=new URL(raw);
  if(u.origin!=='https://marketplace.stripe.com'||!(u.pathname==='/oauth/v2/authorize'||/^\/oauth\/v2\/chnlink_[A-Za-z0-9]{8,256}\/authorize$/.test(u.pathname))||u.username||u.password||u.hash)return null;
  const ids=u.searchParams.getAll('client_id'), redirects=u.searchParams.getAll('redirect_uri');
  if(ids.length!==1||!/^ca_[A-Za-z0-9_]{8,256}$/.test(ids[0]))return null;
  if(redirects.length>1||(redirects.length===1&&redirects[0]!==callback))return null;
  if(u.searchParams.has('state'))return null;
  return u.href;
 }catch{return null;}
}
export function stripeExternalTestAuthorization(config,state){
 const valid=stripeExternalTestConfig(config);
 if(!valid||!/^[a-f0-9]{64}$/.test(state))throw Error('OAuth authorization unavailable');
 const u=new URL(valid);
 u.searchParams.set('redirect_uri',callback);
 u.searchParams.set('state',state);
 return u.href;
}

// LIVE uses the explicitly registered production callback, never the staging host.
export function stripeLiveAuthorization(raw,state,callbackRaw){
 if(!/^[a-f0-9]{64}$/.test(state))return null;
 try{
  const u=new URL(raw), c=new URL(callbackRaw);
  if(u.origin!=='https://marketplace.stripe.com'||u.pathname!=='/oauth/v2/authorize'||u.username||u.password||u.hash||u.searchParams.has('state'))return null;
  if(c.protocol!=='https:'||c.username||c.password||c.search||c.hash||c.pathname!=='/stripe/oauth/callback'||/staging|preview|test/i.test(c.hostname))return null;
  if(!(c.hostname==='gym.thelaunchera.com'||c.hostname.endsWith('.thelaunchera.workers.dev')))return null;
  const ids=u.searchParams.getAll('client_id'), redirects=u.searchParams.getAll('redirect_uri');
  if(ids.length!==1||!/^ca_[A-Za-z0-9_]{8,256}$/.test(ids[0])||redirects.length>1||(redirects.length===1&&redirects[0]!==c.href))return null;
  u.searchParams.set('redirect_uri',c.href);u.searchParams.set('state',state);return u.href;
 }catch{return null;}
}
