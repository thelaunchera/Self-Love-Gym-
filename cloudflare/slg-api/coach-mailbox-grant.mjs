// Private OAuth refresh adapter. Reuse the existing encrypted grant row.
// Before release, all native grant writers must honor this version fence;
// no Supabase fallback, shared mailbox, or automatic ambiguous refresh retry.
// Temporarily mark the claimed grant invalid in the same atomic update.
// If interrupted or uncertain it stays invalid until the owner reconnects.
const owner=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const email=v=>typeof v==="string"&&v.length<=254&&v===v.trim().toLowerCase()&&/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$/.test(v);
const time=v=>typeof v==="string"?Date.parse(v):NaN;
const validToken=v=>typeof v==="string"&&v.length>0&&v.length<=16384&&!/[\r\n\x00]/.test(v);
const eligibility=`EXISTS(SELECT 1 FROM auth.users u JOIN slg_private.auth_identity_map m ON m.legacy_user_id=u.id AND m.mapping_status='verified'
 JOIN neon_auth."user" n ON n.id=m.neon_auth_user_id AND n."emailVerified"=true AND COALESCE(n.banned,false)=false
 WHERE u.id=a.coach_id AND u.email_confirmed_at IS NOT NULL AND lower(btrim(n.email))=lower(btrim(u.email)) AND lower(btrim(a.email))=lower(btrim(u.email))
 AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.legacy_user_id=u.id)=1
 AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.neon_auth_user_id=n.id)=1
 AND (SELECT count(*) FROM neon_auth."user" x WHERE lower(btrim(x.email))=lower(btrim(n.email)))=1
 AND EXISTS(SELECT 1 FROM public.coach_subscriptions s JOIN public.slg_billing_prices bp ON bp.stripe_price_id=s.price_id AND bp.status IN ('active','legacy')
 WHERE s.email=lower(btrim(u.email)) AND s.checkout_verified=true AND s.status IN ('active','trialing') AND s.current_period_end>now()))`;
export const coachGrantClaimSql=`UPDATE public.coach_email_accounts a SET grant_status='invalid',updated_at=clock_timestamp()
 WHERE a.coach_id=$1::uuid AND lower(btrim(a.email))=$2 AND a.provider=$3 AND a.updated_at=$4::timestamptz
 AND a.grant_status='valid' AND a.refresh_token_encrypted IS NOT NULL AND ${eligibility}
 RETURNING a.coach_id::text AS coach_id,lower(btrim(a.email)) AS email,a.provider,a.updated_at::text AS updated_at,a.refresh_token_encrypted`;
export const coachGrantFinishSql=`UPDATE public.coach_email_accounts a SET grant_status='valid',refresh_token_encrypted=$7,
 token_expires_at=$8::timestamptz,updated_at=clock_timestamp()
 WHERE a.coach_id=$1::uuid AND lower(btrim(a.email))=$2 AND a.provider=$3 AND a.updated_at=$4::timestamptz
 AND a.grant_status='invalid' AND a.refresh_token_encrypted=$5 AND a.updated_at>$6::timestamptz
 AND ${eligibility} RETURNING a.coach_id::text AS coach_id,lower(btrim(a.email)) AS email,a.provider,a.updated_at::text AS updated_at`;
async function key(secret){
 if(typeof secret!=="string"||secret.length<32)throw Error("mailbox_encryption_unavailable");
 return crypto.subtle.importKey("raw",await crypto.subtle.digest("SHA-256",new TextEncoder().encode(secret)),{name:"AES-GCM"},false,["encrypt","decrypt"]);
}
async function unseal(k,v){
 if(typeof v!=="string"||v.length>30000)throw Error("invalid_grant_encoding");
 const bytes=Uint8Array.from(atob(v),c=>c.charCodeAt(0));
 if(bytes.length<=28)throw Error("invalid_grant_encoding");
 return new TextDecoder("utf-8",{fatal:true}).decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(0,12)},k,bytes.slice(12)));
}
async function seal(k,v){
 const iv=crypto.getRandomValues(new Uint8Array(12)),cipher=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv},k,new TextEncoder().encode(v)));
 return btoa(String.fromCharCode(...iv,...cipher));
}
function config(env,provider){
 if(provider==="google")return {url:"https://oauth2.googleapis.com/token",id:env.GOOGLE_CLIENT_ID,secret:env.GOOGLE_CLIENT_SECRET};
 if(provider==="microsoft")return {url:"https://login.microsoftonline.com/common/oauth2/v2.0/token",id:env.MICROSOFT_CLIENT_ID,secret:env.MICROSOFT_CLIENT_SECRET,scope:"https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read offline_access"};
 return null;
}
function readScope(provider,scope){
 if(typeof scope!=="string")return false;
 const scopes=new Set(scope.split(/\s+/).map(s=>s.toLowerCase()));
 if(provider==="google")return ["https://www.googleapis.com/auth/gmail.readonly","https://www.googleapis.com/auth/gmail.modify","https://mail.google.com/"].some(s=>scopes.has(s));
 const has=s=>scopes.has(s)||scopes.has("https://graph.microsoft.com/"+s);
 return has("user.read")&&(has("mail.read")||has("mail.readwrite"));
}
export function createCoachGrantResolver({env,query,request=fetch,now=Date.now}={}){
 return async function resolve(input={}){
  const {coachId,email:address,provider,updatedAt}=input;
  if(env?.ENABLE_COACH_MAILBOX_REFRESH!=="true"||env?.COACH_MAILBOX_WRITERS_ISOLATED!=="true"||env.STAGING_DATABASE_URL||env.SLG_APP_AUTH_RUNTIME!=="production"||typeof query!=="function"||!owner.test(coachId??"")||!email(address)||!Number.isFinite(time(updatedAt)))return null;
  try{
   const cfg=config(env,provider);if(!cfg||!validToken(cfg.id)||!validToken(cfg.secret))return null;
   const k=await key(env.SLG_EMAIL_TOKEN_ENCRYPTION_KEY);
   const rows=await query(coachGrantClaimSql,[coachId,address,provider,updatedAt]),a=rows[0];
   if(rows.length!==1||a.coach_id!==coachId||a.email!==address||a.provider!==provider||!Number.isFinite(time(a.updated_at))||a.updated_at===updatedAt)return null;
   const refresh=await unseal(k,a.refresh_token_encrypted);
   if(!validToken(refresh))return null;
   const form=new URLSearchParams({grant_type:"refresh_token",refresh_token:refresh,client_id:cfg.id,client_secret:cfg.secret});
   if(cfg.scope)form.set("scope",cfg.scope);
   const response=await request(cfg.url,{method:"POST",redirect:"error",headers:{"Content-Type":"application/x-www-form-urlencoded",Accept:"application/json"},body:form,signal:AbortSignal.timeout(12000)});
   if(!response.ok)return null;
   const data=await response.json();
   if(!validToken(data?.access_token)||String(data.token_type).toLowerCase()!=="bearer"||!readScope(provider,data.scope)||typeof data.expires_in!=="number"||!Number.isFinite(data.expires_in)||data.expires_in<60||data.expires_in>86400||data.refresh_token!==undefined&&!validToken(data.refresh_token))return null;
   const expiry=new Date(now()+data.expires_in*1000).toISOString();
   const encrypted=data.refresh_token&&data.refresh_token!==refresh?await seal(k,data.refresh_token):a.refresh_token_encrypted;
   const finished=await query(coachGrantFinishSql,[coachId,address,provider,a.updated_at,a.refresh_token_encrypted,updatedAt,encrypted,expiry]);
   const fresh=finished[0];
   if(finished.length!==1||fresh.coach_id!==coachId||fresh.email!==address||fresh.provider!==provider||!Number.isFinite(time(fresh.updated_at))||fresh.updated_at===a.updated_at)return null;
   return {delegated:true,coachId,email:address,provider,previousUpdatedAt:updatedAt,updatedAt:fresh.updated_at,accessToken:data.access_token,expiresAt:expiry};
  }catch{return null;}
 };
}
