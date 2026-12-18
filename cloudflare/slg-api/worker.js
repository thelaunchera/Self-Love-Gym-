import {runInquiryAudit} from "./coach-email-inquiry-audit.mjs";
import {runSessionDrafts} from "./coach-email-session-drafts.mjs";
import {handleCoachVisitIssue} from "./coach-visit-issue.mjs";
import {handlePublicCoachVisit} from "./coach-public-visit.mjs";
import {runCheckinDrafts} from "./coach-email-checkin-drafts.mjs";
import {runCheckoutArchive} from "./checkout-archive-cron.mjs";
import {readStudioAnalytics} from "./studio-analytics.mjs";
import {handleAnalytics} from "./analytics-route.mjs";
import {coachEmailDesignRoute,coachEmailAsset} from "./coach-email-design-route.mjs";
import {studioEmailAsset,studioEmailDesignAction,studioEmailStatusAction,readDesign,renderInquiryEmail} from "./studio-email-design.mjs";
import {handleWorkoutDownload} from "./coach-workout-download.mjs";
import { handleCoachPrivateMedia } from "./coach-private-media-route.mjs";
import { handleLegacyMediaImport } from "./legacy-media-import-route.mjs";
import { handleCoachWorkoutRoute } from "./coach-workout-route.mjs";
import {runCoachDelivery} from "./coach-delivery-cron.mjs";
import {runCoachDraftAudit} from "./coach-email-draft-cron.mjs";
import {nativeStart} from "./native-app-email.mjs";
import { runAppEmailCron } from './app-email-cron.mjs';
import { handleAppEmailUnsubscribe } from './app-email-unsubscribe.mjs';
import { sendStudioTestPush } from './studio-web-push.mjs';
import { refreshStripeOAuth } from './stripe-oauth-refresh.mjs';
import { stripeOAuthCallback } from './stripe-oauth-callback.mjs';
import { stripeOAuthRepository } from './stripe-oauth-neon.mjs';
import { handleFreeAppPreferences } from './free-app-preferences.mjs';
import { handleFreeAppProgress } from './free-app-progress.mjs';
import { handleStudioFirstPartyAuth, handleCoachFirstPartyAuth } from './studio-first-party-auth.mjs';
const origin="https://gym.thelaunchera.com";
function productionDatabase(env){
 const u=new URL(env.DATABASE_URL);
 if(!["postgres:","postgresql:"].includes(u.protocol)||u.hostname.replace("-pooler.",".")!=="ep-soft-rice-beei6dq0.c-9.us-east-2.aws.neon.tech"||!u.username||!u.password)throw Error("Database environment unavailable");
 return u;
}
async function sql(env,query,params=[]){
 const u=productionDatabase(env);
 const r=await fetch("https://"+u.hostname.replace("-pooler.","." )+"/sql",{method:"POST",headers:{"Content-Type":"application/json","Neon-Connection-String":env.DATABASE_URL,"Neon-Raw-Text-Output":"false","Neon-Array-Mode":"false"},body:JSON.stringify({query,params})});
 if(!r.ok) throw Error("database "+r.status);
 return (await r.json()).rows;
}
async function stagingSql(env,query,params=[]){
 const u=new URL(env.STAGING_DATABASE_URL);
 if(!["postgres:","postgresql:"].includes(u.protocol)||u.hostname.replace("-pooler.",".")!=="ep-sweet-dream-be6npets.c-9.us-east-2.aws.neon.tech"||!u.username||!u.password||typeof env.STAGING_SQL_DRIVER!=="function")throw Error("Staging database unavailable");
 return env.STAGING_SQL_DRIVER(query,params);
}
async function validateSession(req,env){
 if(req.headers.get("Origin")!==origin||!env.NEON_AUTH_URL)return null;
 const cookie=req.headers.get("Cookie");
 if(!cookie)return null;
 // Only forward the explicitly configured Neon session cookie.
 const name=env.NEON_SESSION_COOKIE_NAME;
 if(!name||!/^[a-zA-Z0-9_.-]+$/.test(name))return null;
 const selected=cookie.split(";").map(x=>x.trim()).filter(x=>x.startsWith(name+"="));
 if(selected.length!==1)return null;
 const base=new URL(env.NEON_AUTH_URL);
 if(base.protocol!=="https:"||!base.hostname.endsWith(".neon.tech")||base.username||base.password||base.search||base.hash)return null;
 const r=await fetch(base.href.replace(/\/$/,"")+"/get-session",{headers:{Cookie:selected[0],Origin:origin},redirect:"error",cache:"no-store"});
 if(!r.ok)return null;
 const d=await r.json();const id=d?.user?.id;
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id||"")||d.session?.userId!==id||!(Date.parse(d.session.expiresAt)>Date.now())||d.user.emailVerified!==true)return null;
 return id;
}

// Staging only: explicit issuer, audience and signing algorithm; never trust token URLs.
let jwtKeys;
async function validateJwt(req,env,production=false){
 const auth=req.headers.get("Authorization")||"";
 const m=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(auth);
 if(!m||m[1].length>8192||!env.NEON_JWT_ISSUER||!env.NEON_JWT_AUDIENCE||!env.NEON_AUTH_URL)return null;
 const base=new URL(env.NEON_AUTH_URL);
 if(base.protocol!=="https:"||!base.hostname.endsWith(".neon.tech")||base.username||base.password||base.search||base.hash)return null;
 if(!production&&env.SLG_APP_AUTH_RUNTIME==="staging"&&typeof env.STAGING_JWT_VERIFIER==="function"){
  const subject=await env.STAGING_JWT_VERIFIER(m[1]);
  if(typeof subject!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(subject))return null;
  let rows;try{rows=await stagingSql(env,'SELECT id FROM neon_auth."user" WHERE id=$1::uuid AND "emailVerified"=true',[subject]);}catch{throw Error("Identity query failed");}
  return rows.length===1&&rows[0].id===subject?subject:null;
 }
 const decode=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
 const [h,p,s]=m[1].split(".");let header,claims,signature;
 try{header=JSON.parse(new TextDecoder().decode(decode(h)));claims=JSON.parse(new TextDecoder().decode(decode(p)));signature=decode(s)}catch{return null}
 if(!header||!claims||header.alg!=="EdDSA"||typeof header.kid!=="string"||header.crit!==undefined)return null;
 const now=Date.now()/1000;
 if(claims.iss!==env.NEON_JWT_ISSUER||!(claims.aud===env.NEON_JWT_AUDIENCE||Array.isArray(claims.aud)&&claims.aud.includes(env.NEON_JWT_AUDIENCE))||!Number.isFinite(claims.exp)||claims.exp<=now||claims.nbf!==undefined&&(!Number.isFinite(claims.nbf)||claims.nbf>now)||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claims.sub||""))return null;
 let key;
 if(production){
  // The production database is pinned independently of the JWT. Read only the
  // public key for the requested kid, never privateKey or client-supplied JWKs.
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(header.kid))return null;
  let rows;
  try{rows=await sql(env,'SELECT "publicKey" AS "publicKey" FROM neon_auth.jwks WHERE id=$1::uuid AND alg=\'EdDSA\' AND crv=\'Ed25519\' AND "createdAt"<=now() AND ("expiresAt" IS NULL OR "expiresAt">now())',[header.kid]);}catch{throw Error("JWKS unavailable");}
  if(!Array.isArray(rows)||rows.length!==1)return null;
  let jwk;try{jwk=JSON.parse(rows[0].publicKey)}catch{throw Error("Invalid JWKS");}
  if(!jwk||jwk.kty!=="OKP"||jwk.crv!=="Ed25519"||typeof jwk.x!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(jwk.x)||jwk.d!==undefined||(jwk.alg&&jwk.alg!=="EdDSA"&&jwk.alg!=="Ed25519")||(jwk.use&&jwk.use!=="sig")||(jwk.kid&&jwk.kid!==header.kid))throw Error("Invalid JWKS");
  key={kty:"OKP",crv:"Ed25519",x:jwk.x};
 }else{
  const url=base.href.replace(/\/$/,"")+"/.well-known/jwks.json";
  if(!jwtKeys||jwtKeys.url!==url||jwtKeys.until<Date.now()){
   const r=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(5000)});
   if(!r.ok)throw Error("JWKS unavailable");
   const d=await r.json();if(!Array.isArray(d.keys))throw Error("Invalid JWKS");
   jwtKeys={url,keys:d.keys,until:Date.now()+60000};
  }
  key=jwtKeys.keys.find(k=>k.kid===header.kid&&k.kty==="OKP"&&k.crv==="Ed25519"&&(!k.alg||k.alg==="EdDSA"||k.alg==="Ed25519")&&(!k.use||k.use==="sig"));
 
 }
 if(!key)return null;
 let imported;try{imported=await crypto.subtle.importKey("jwk",key,{name:"Ed25519"},false,["verify"]);}catch{throw Error("JWKS import failed");}
 if(!await crypto.subtle.verify("Ed25519",imported,signature,new TextEncoder().encode(h+"."+p)))return null;
 // Confirm current verified identity in the existing database; no client-supplied owner.
 let rows;try{rows=await (production?sql:stagingSql)(env,'SELECT id FROM neon_auth."user" WHERE id=$1::uuid AND "emailVerified"=true',[claims.sub]);}catch{throw Error("Identity query failed");}
 return rows.length===1&&rows[0].id===claims.sub?claims.sub:null;
}

function appAuthRuntime(env){
 const staging=env.SLG_APP_AUTH_RUNTIME==="staging";
 if(staging){
  if(env.DATABASE_URL||env.RESEND_API_KEY||env.STRIPE_APPS_LIVE_KEY||env.STRIPE_APPS_LIVE_ENABLED!=="false"||env.STRIPE_APPS_OAUTH_ENABLED!=="false")throw Error("Staging isolation guard");
  const u=new URL(env.STAGING_DATABASE_URL);
  if(!["postgres:","postgresql:"].includes(u.protocol)||u.hostname.replace("-pooler.",".")!=="ep-sweet-dream-be6npets.c-9.us-east-2.aws.neon.tech"||u.pathname!=="/neondb"||typeof env.STAGING_SQL_DRIVER!=="function")throw Error("Staging database unavailable");
  return {authBase:"https://ep-sweet-dream-be6npets.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth",queryDb:(q,p)=>stagingSql(env,q,p),production:false};
 }
 if(env.STAGING_DATABASE_URL||env.SLG_APP_AUTH_RUNTIME&&env.SLG_APP_AUTH_RUNTIME!=="production")throw Error("Invalid application runtime");
 return {authBase:"https://ep-soft-rice-beei6dq0.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth",queryDb:(q,p)=>sql(env,q,p),production:true};
}

export default {async scheduled(controller,env){
 // Isolated archive task: never block existing application and coach email work.
 try{
  const archive=await runCheckoutArchive(controller,env,(query,params)=>sql(env,query,params));
  if(archive.mode!=="skipped")console.log("SLG checkout archive",JSON.stringify(archive));
 }catch{console.log("SLG checkout archive",JSON.stringify({mode:"error",code:"archive_query_failed"}));}

 const result=await runAppEmailCron(env,(query,params)=>sql(env,query,params));
 // Only aggregate counts; no customer addresses, unsubscribe tokens or payloads.
 console.log("SLG app email cron",JSON.stringify(result));
 // Coach draft audit must never prevent delivery of free-app mail or write data.
 try {
  const coachAudit=await runCoachDraftAudit(env,(query,params)=>sql(env,query,params));
  if(coachAudit.mode!=="disabled")console.log("SLG coach draft audit",JSON.stringify(coachAudit));
 }catch{console.log("SLG coach draft audit",JSON.stringify({mode:"error",code:"audit_query_failed"}));}
 // Check-in planning is read-only until separately enabled. No implicit approval or provider call.
 try{
  const checkins=await runCheckinDrafts(env,(query,params)=>sql(env,query,params));
  if(checkins.mode!=="disabled")console.log("SLG check-in drafts",JSON.stringify(checkins));
 }catch{console.log("SLG check-in drafts",JSON.stringify({mode:"error",code:"checkin_query_failed"}));}
 // Session reminders remain isolated review-only drafts.
 try{
  const sessions=await runSessionDrafts(env,(query,params)=>sql(env,query,params));
  if(sessions.mode!=="disabled")console.log("SLG session drafts",JSON.stringify(sessions));
 }catch{console.log("SLG session drafts",JSON.stringify({mode:"error",code:"session_query_failed"}));}
 try{
  const inquiries=await runInquiryAudit(env,(query,params)=>sql(env,query,params));
  if(inquiries.mode!=="disabled")console.log("SLG inquiry audit",JSON.stringify(inquiries));
 }catch{console.log("SLG inquiry audit",JSON.stringify({mode:"error",code:"inquiry_query_failed"}));}
 // Independently gated delivery; failure cannot interrupt free-app email.
 try{
  const delivery=await runCoachDelivery(env,(query,params)=>sql(env,query,params));
  if(delivery.mode!=="disabled")console.log("SLG coach delivery",JSON.stringify(delivery));
 }catch{console.log("SLG coach delivery",JSON.stringify({mode:"error",code:"delivery_outcome_requires_review"}));}
},async fetch(req,env){
 const path=new URL(req.url).pathname;
 if(path==="/coach/visit")return handlePublicCoachVisit(req,env,(q,p)=>sql(env,q,p));
 if(path==="/coach/visit/issue")return handleCoachVisitIssue(req,env,{
  authenticate:async request=>{
   const {authBase,production}=appAuthRuntime(env);
   if(!production||env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return null;
   return validateJwt(request,env,true);
  },
  query:(q,p)=>sql(env,q,p)
 });
 if(path==="/analytics/events"){
  if(env.SLG_APP_AUTH_RUNTIME==="staging"||env.STAGING_DATABASE_URL)return new Response(null,{status:503});
  return handleAnalytics(req,(q,p)=>sql(env,q,p));
 }
 if(path==="/apps/email/unsubscribe")return handleAppEmailUnsubscribe(req,env,(q,p)=>sql(env,q,p));
 if(path==="/apps/email/unsubscribe-native")return handleAppEmailUnsubscribe(req,env,(q,p)=>sql(env,q,p),{nativeOnly:true});
 if(path==="/studio-auth/coach"||path.startsWith("/studio-auth/coach/"))return handleCoachFirstPartyAuth(req,env,{isCoachEmail:async email=>{
  const rows=await sql(env,`SELECT (
    EXISTS(SELECT 1 FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins d ON d.user_id=a.id WHERE m.mapping_status='verified' AND u."emailVerified"=true AND coalesce(u.banned,false)=false AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email)) AND lower(btrim(u.email))=$1)
    OR EXISTS(SELECT 1 FROM public.coach_subscriptions s JOIN public.slg_billing_prices p ON p.stripe_price_id=s.price_id AND p.status IN ('active','legacy') WHERE lower(btrim(s.email))=$1 AND s.checkout_verified=true AND s.status IN ('active','trialing') AND s.current_period_end>now())
  ) AS eligible`,[email]);
  return rows.length===1&&rows[0].eligible===true;
 }});
 if(path==="/studio-auth"||path.startsWith("/studio-auth/"))return handleStudioFirstPartyAuth(req,env,{isOwnerEmail:async email=>{
  const rows=await sql(env,`SELECT 1 AS verified FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email)) AND lower(btrim(u.email))=$1`,[email]);
  return rows.length===1;
 }});

 const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"content-type, apikey, authorization","Cache-Control":"no-store","Vary":"Origin"};
 const json=(body,status=200)=>Response.json(body,{status,headers});
 if(path==="/"&&req.method==="GET")return json({service:"Self Love Gym API",version:"1.1.1"});
 // Commercial checkout is deliberately fail-closed until the live receiver and dedicated key are certified.
 if(path==="/stripe/commercial/checkout"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  let body;
  try{const raw=await req.text();if(raw.length>4096)return json({error:"Request too large"},413);body=JSON.parse(raw);}catch{return json({error:"Invalid request"},400);}
  if(!body||typeof body!=="object"||Array.isArray(body)||!["config","create"].includes(body.action))return json({error:"Invalid request"},422);
  if(body.action==="create"&&!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(body.requestId||""))return json({error:"Invalid request"},422);
  try{
   const runtime=appAuthRuntime(env);
   if(!runtime.production)return json({error:"Billing unavailable"},503);
   const rows=await runtime.queryDb("SELECT s.active_price_id,s.currency,s.trial_period_days,s.allow_promotion_codes,p.amount,p.currency AS price_currency,p.billing_interval,p.status FROM public.slg_billing_settings s JOIN public.slg_billing_prices p ON p.stripe_price_id=s.active_price_id WHERE s.singleton=true",[]);
   if(rows.length!==1)return json({error:"Billing unavailable"},503);
   const s=rows[0],amount=Number(s.amount),trial=Number(s.trial_period_days);
   if(s.status!=="active"||s.billing_interval!=="month"||s.currency!=="usd"||s.price_currency!=="usd"||!Number.isSafeInteger(amount)||amount<=0||!Number.isSafeInteger(trial)||trial<0||trial>730||typeof s.allow_promotion_codes!=="boolean"||!/^price_[A-Za-z0-9]+$/.test(s.active_price_id))return json({error:"Billing unavailable"},503);
   const ready=env.SLG_COMMERCIAL_CHECKOUT_ENABLED==="true"&&env.SLG_COMMERCIAL_WEBHOOK_ENABLED==="true"&&env.SLG_BILLING_WEBHOOK_SECRETO?.startsWith("whsec_")&&env.SLG_BILLING_STRIPE_SECRET_KEY?.startsWith("sk_live_");
   if(body.action==="config")return json({ok:true,amount,currency:s.currency,interval:s.billing_interval,trialPeriodDays:trial,allowPromotionCodes:s.allow_promotion_codes,checkoutReady:!!ready});
   if(!ready)return json({error:"Secure checkout temporarily unavailable"},503);
   const price=s.active_price_id,base="https://gym.thelaunchera.com/self-love-gym/";
   const p=new URLSearchParams({"mode":"subscription","line_items[0][price]":price,"line_items[0][quantity]":"1","success_url":base+"thanks.html?session_id={CHECKOUT_SESSION_ID}","cancel_url":base+"#coach","automatic_tax[enabled]":"true","allow_promotion_codes":String(s.allow_promotion_codes),"payment_method_collection":"always","metadata[product_code]":"slg_coach_desk_monthly","metadata[price_id]":price,"metadata[trial_period_days]":String(trial),"subscription_data[metadata][product_code]":"slg_coach_desk_monthly","subscription_data[metadata][price_id]":price,"subscription_data[trial_settings][end_behavior][missing_payment_method]":"create_invoice"});
   if(trial>0)p.set("subscription_data[trial_period_days]",String(trial));
   const response=await fetch("https://api.stripe.com/v1/checkout/sessions",{method:"POST",redirect:"error",signal:AbortSignal.timeout(15000),headers:{Authorization:"Bearer "+env.SLG_BILLING_STRIPE_SECRET_KEY,"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":"slg-checkout-"+body.requestId.toLowerCase()},body:p.toString()});
   if(!response.ok)return json({error:"Secure checkout temporarily unavailable"},503);
   const session=await response.json();
   if(!/^cs_live_[A-Za-z0-9]+$/.test(session.id||"")||session.livemode!==true||typeof session.url!=="string")return json({error:"Secure checkout temporarily unavailable"},503);
   const url=new URL(session.url);
   if(url.origin!=="https://checkout.stripe.com"||url.username||url.password)return json({error:"Secure checkout temporarily unavailable"},503);
   return json({ok:true,url:url.href,sessionId:session.id});
  }catch{return json({error:"Secure checkout temporarily unavailable"},503);}
 }
 // Commercial Stripe webhook: independent from coach Stripe Apps OAuth.
 // Read-only, authenticated operational probe. Never expose role names or credentials.
 if(path==="/internal/commercial-readiness"){
  if(req.method!=="POST"||env.SLG_APP_AUTH_RUNTIME==="staging"||env.STAGING_DATABASE_URL||env.SLG_COMMERCIAL_WEBHOOK_ENABLED==="true"||!Number.isSafeInteger(Number(env.SLG_COMMERCIAL_READINESS_EXPIRY))||Number(env.SLG_COMMERCIAL_READINESS_EXPIRY)<=Math.floor(Date.now()/1000)||!env.SLG_COMMERCIAL_READINESS_KEY||env.SLG_COMMERCIAL_READINESS_KEY.length<32||req.headers.get("Authorization")!=="Bearer "+env.SLG_COMMERCIAL_READINESS_KEY)return json({error:"Not found"},404);
  try{
   const rows=await sql(env,`SELECT has_schema_privilege(current_user,'slg_private','USAGE') AS schema_ok, has_function_privilege(current_user,'slg_private.apply_commercial_stripe_event(jsonb)','EXECUTE') AS execute_ok, has_table_privilege(current_user,'slg_private.commercial_paid_invoices','SELECT,INSERT') AS invoices_ok, has_table_privilege(current_user,'slg_private.commercial_refunds','SELECT,INSERT,UPDATE') AS refunds_ok`);
   const v=rows[0];
   const ok=rows.length===1&&v.schema_ok===true&&v.execute_ok===true&&v.invoices_ok===true&&v.refunds_ok===true;
   return json({ok,webhookDisabled:true,signatureConfigured:!!env.SLG_BILLING_WEBHOOK_SECRETO?.startsWith("whsec_")},ok?200:503);
  }catch{return json({ok:false},503);}
 }
 // Explicit, temporary signature-only mode on the same receiver. No SQL,
 // email, entitlement or Stripe API call is permitted in this branch.
 if(path==="/stripe/commercial/webhook"){
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  const signatureOnly=env.SLG_COMMERCIAL_WEBHOOK_ENABLED!=="true"&&env.SLG_COMMERCIAL_SIGNATURE_ONLY==="true"&&/^\d{1,12}$/.test(env.SLG_COMMERCIAL_SIGNATURE_EXPIRY||"")&&Number(env.SLG_COMMERCIAL_SIGNATURE_EXPIRY)>Math.floor(Date.now()/1000);
  if((env.SLG_COMMERCIAL_WEBHOOK_ENABLED!=="true"&&!signatureOnly)||env.SLG_APP_AUTH_RUNTIME==="staging"||env.STAGING_DATABASE_URL||!env.SLG_BILLING_WEBHOOK_SECRETO?.startsWith("whsec_"))return json({error:"Billing unavailable"},503);
  try{
   const raw=await req.text();
   if(raw.length>1048576)return json({error:"Request too large"},413);
   const parts=(req.headers.get("stripe-signature")||"").split(",").map(x=>x.trim());
   const timestamps=parts.filter(x=>x.startsWith("t=")).map(x=>x.slice(2));
   const t=timestamps[0];
   if(timestamps.length!==1||!/^\d+$/.test(t)||Math.abs(Date.now()/1000-Number(t))>300)return json({error:"Invalid signature"},400);
   const enc=new TextEncoder();
   const key=await crypto.subtle.importKey("raw",enc.encode(env.SLG_BILLING_WEBHOOK_SECRETO),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
   let valid=false;
   for(const part of parts.filter(x=>/^v1=[0-9a-f]{64}$/i.test(x))){
    const bytes=Uint8Array.from(part.slice(3).match(/../g),h=>parseInt(h,16));
    if(await crypto.subtle.verify("HMAC",key,bytes,enc.encode(t+"."+raw)))valid=true;
   }
   if(!valid)return json({error:"Invalid signature"},400);
   let event;try{event=JSON.parse(raw)}catch{return json({error:"Invalid event"},400);}
   if(!event||!/^evt_[A-Za-z0-9]+$/.test(event.id||"")||!Number.isSafeInteger(event.created)||event.created<=0||typeof event.type!=="string"||!event.data?.object)return json({error:"Invalid event"},400);
   if(event.livemode!==true||event.account||event.context)return json({received:true,ignored:true});
   // Return non-2xx intentionally: Stripe retains the real event for retry;
   // a diagnostic must never acknowledge an unprocessed payment event.
   if(signatureOnly)return json({received:false,signatureVerified:true,processingDisabled:true},503);
   const allowed=["checkout.session.completed","checkout.session.async_payment_succeeded","customer.subscription.created","customer.subscription.updated","customer.subscription.deleted","invoice.paid","invoice.payment_failed","charge.refunded"];
   if(!allowed.includes(event.type))return json({received:true,ignored:true});
   const rows=await sql(env,"SELECT slg_private.apply_commercial_stripe_event($1::jsonb) AS result",[JSON.stringify(event)]);
   if(rows.length!==1||!["applied","duplicate","stale","ignored"].includes(rows[0].result))return json({error:"Billing unavailable"},503);
   return json({received:true,result:rows[0].result});
  }catch{return json({error:"Billing unavailable"},503);}
 }
 if(path==="/session"&&env.ENABLE_STAGING_SESSION==="true"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  const h={...headers,"Access-Control-Allow-Credentials":"true"};
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:h});
  if(req.method!=="POST")return Response.json({error:"Method not allowed"},{status:405,headers:h});
  try{const id=req.headers.has("Authorization")?await validateJwt(req,env):await validateSession(req,env);return Response.json(id?{authenticated:true}:{authenticated:false},{status:id?200:401,headers:h});}catch{return Response.json({error:"Session unavailable"},{status:503,headers:h});}
 }
 if(path==="/stripe/oauth/callback"||path==="/stripe/oauth/refresh"){
  const live=env.SLG_OAUTH_RUNTIME==="production";
  if(env.STRIPE_APPS_OAUTH_ENABLED!=="true"||env.STRIPE_APPS_LIVE_ENABLED!==(live?"true":"false")||(!live&&env.ENABLE_STAGING_SESSION!=="true"))return json({error:"Connection unavailable"},503);
  if(live){
   if(env.STAGING_DATABASE_URL||env.ENABLE_STAGING_SESSION==="true"||env.STRIPE_APPS_CALLBACK_URL!=="https://slg-api.thelaunchera.workers.dev/stripe/oauth/callback"||new URL(req.url).origin!=="https://slg-api.thelaunchera.workers.dev")return json({error:"Connection unavailable"},503);
   try{productionDatabase(env);}catch{return json({error:"Connection unavailable"},503);}
   if(path!=="/stripe/oauth/callback")return json({error:"Connection unavailable"},503);
  }
  const queryDb=(query,params)=>live?sql(env,query,params):stagingSql(env,query,params);
  const repository=stripeOAuthRepository(queryDb,async coachId=>{
   const rows=await queryDb(`SELECT EXISTS (
    SELECT 1 FROM slg_private.auth_identity_map m
    JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id
    JOIN auth.users a ON a.id=m.legacy_user_id
    WHERE m.legacy_user_id=$1::uuid AND m.mapping_status='verified'
    AND u."emailVerified"=true AND lower(btrim(a.email))=lower(btrim(u.email))
    AND (EXISTS (SELECT 1 FROM public.app_admins x WHERE x.user_id=a.id)
    OR (a.email_confirmed_at IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.coach_subscriptions s JOIN public.slg_billing_prices p ON p.stripe_price_id=s.price_id AND p.status IN ('active','legacy')
    WHERE s.email=lower(btrim(u.email)) AND s.status IN ('active','trialing') AND s.checkout_verified=true AND s.current_period_end>now())))
   ) AS approved`,[coachId]);
   return rows.length===1&&rows[0].approved===true;
  },{mode:live?"live":"test"});
  if(path==="/stripe/oauth/callback")return stripeOAuthCallback(req,env,repository);
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  try{
   const id=await validateJwt(req,env);
   if(!id)return json({error:"Unauthorized"},401);
   const rows=await stagingSql(env,`SELECT m.legacy_user_id AS "coachId" FROM slg_private.auth_identity_map m
    JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id
    JOIN auth.users a ON a.id=m.legacy_user_id
    WHERE m.neon_auth_user_id=$1 AND m.mapping_status='verified' AND u."emailVerified"=true
    AND lower(btrim(a.email))=lower(btrim(u.email))`,[id]);
   if(rows.length!==1||!await repository.isCoachApproved(rows[0].coachId))return json({error:"Forbidden"},403);
   const result=await refreshStripeOAuth({coachId:rows[0].coachId,env,repository});
   return json(result,result.status==="refreshed"?200:result.status==="not_claimed"?409:result.status==="reauthorize"?409:503);
  }catch{return json({error:"Connection unavailable"},503);}
 }
 if(path==="/api/private-media"||path.startsWith("/api/private-media/"))return handleCoachPrivateMedia(req,env,{
  authenticate:async request=>{
   const {authBase,production}=appAuthRuntime(env);
   if(!production||env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return null;
   return validateJwt(request,env,true);
  },
  query:(q,p)=>sql(env,q,p)
 });
 if(path==="/coach/media/legacy-import"||path.startsWith("/coach/media/legacy-import/"))return handleLegacyMediaImport(req,env,{
  authenticate:async request=>{
   const {authBase,production}=appAuthRuntime(env);
   if(!production||env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return null;
   return validateJwt(request,env,true);
  },
  query:(q,p)=>sql(env,q,p)
 });
 if(path.startsWith("/coach/email/asset/"))return coachEmailAsset(req,env,(q,p)=>sql(env,q,p));
 if(path==="/coach/email/branding")return coachEmailDesignRoute(req,env,{
  authenticate:async request=>{
   const {authBase,production}=appAuthRuntime(env);
   if(!production||env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return null;
   return validateJwt(request,env,true);
  },
  query:(q,p)=>sql(env,q,p)
 });
 if(path.startsWith("/coach/workout/download/"))return handleWorkoutDownload(req,env,(q,p)=>sql(env,q,p));
 if(path==="/coach/workout/send")return handleCoachWorkoutRoute(req,env,{
  authenticate:async request=>{
   const {authBase,production}=appAuthRuntime(env);
   if(!production||env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return null;
   return validateJwt(request,env,true);
  },
  query:(q,p)=>sql(env,q,p)
 });
 if(path==="/studio/session"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_STUDIO_AUTH!=="true")return json({error:"Studio unavailable"},503);
  let stage="runtime";
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Studio unavailable"},503);
   stage="identity_verification";
   const id=await validateJwt(req,env,production);
   if(!id)return json({error:"Unauthorized"},401);
   stage="admin_lookup";
   const rows=await queryDb(`SELECT m.legacy_user_id AS "ownerId" FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))`,[id]);
   if(rows.length!==1)return json({error:"Forbidden"},403);
   return json({ok:true,ownerId:rows[0].ownerId});
  }catch(e){const code=stage==="identity_verification"&&e?.message==="JWKS unavailable"?"jwks_unavailable":stage==="identity_verification"&&e?.message==="Invalid JWKS"?"jwks_invalid":stage==="identity_verification"&&e?.message==="JWKS import failed"?"jwks_import_failed":stage==="identity_verification"&&e?.message==="Identity query failed"?"identity_query_failed":stage;return json({error:"Studio unavailable",...(env.SLG_APP_AUTH_RUNTIME==="staging"?{code}:{})},503);}
 }
 if(path==="/studio/editorial"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_STUDIO_AUTH!=="true")return json({error:"Studio unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Studio unavailable"},503);
   const id=await validateJwt(req,env,production);
   if(!id)return json({error:"Unauthorized"},401);
   const rows=await queryDb(`SELECT m.legacy_user_id AS "ownerId" FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))`,[id]);
   if(rows.length!==1)return json({error:"Forbidden"},403);
   if(production&&env.ENABLE_STUDIO_CORE_PRODUCTION!=="true")return json({error:"Studio core production unavailable"},503);
   const editorial=await queryDb("SELECT posts,refreshed_at FROM public.slg_editorial_snapshot WHERE id=$1",[1]);
   return editorial.length===1?json({ok:true,editorial:editorial[0]}):json({error:"Editorial snapshot unavailable"},404);
  }catch{return json({error:"Studio editorial unavailable"},503);}
 }
 if(path.startsWith("/studio/email/asset/"))return studioEmailAsset(req,env,(q,p)=>sql(env,q,p));
 if(path==="/studio/email/branding"||path==="/studio/email/status"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_STUDIO_AUTH!=="true")return json({error:"Studio unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Studio unavailable"},503);
   const subject=await validateJwt(req,env,production);
   if(!subject)return json({error:"Unauthorized"},401);
   const admin=await queryDb(`SELECT m.legacy_user_id AS "ownerId" FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))`,[subject]);
   if(admin.length!==1)return json({error:"Forbidden"},403);
   if(production&&env.ENABLE_STUDIO_CORE_PRODUCTION!=="true")return json({error:"Studio core unavailable"},503);
   const args={request:req,env,query:queryDb,ownerId:admin[0].ownerId};
   return path==="/studio/email/branding"?studioEmailDesignAction(args):studioEmailStatusAction(args);
  }catch{return json({error:"Studio email settings unavailable"},503)}
 }
 if(path==="/studio/email"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_STUDIO_AUTH!=="true")return json({error:"Studio unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Studio unavailable"},503);
   const subject=await validateJwt(req,env,production);
   if(!subject)return json({error:"Unauthorized"},401);
   const admin=await queryDb(`SELECT m.legacy_user_id AS "ownerId" FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))`,[subject]);
   if(admin.length!==1)return json({error:"Forbidden"},403);
   if(production&&(env.ENABLE_STUDIO_CORE_PRODUCTION!=="true"||env.ENABLE_STUDIO_EMAIL_PRODUCTION!=="true"))return json({error:"Studio email production unavailable",code:"email_disabled"},503);
   const resendKey=production?env.RESEND_API_KEY:env.STUDIO_RESEND_API_KEY;
   if((!production&&env.ENABLE_STUDIO_EMAIL_SEND!=="true")||!resendKey)return json({error:"Studio email delivery not enabled",code:"email_disabled"},503);
   const raw=await req.text();
   if(raw.length>32000)return json({error:"Request too large"},413);
   let body;try{body=JSON.parse(raw)}catch{return json({error:"Invalid request"},400)}

   const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
   const inquiryId=body?.inquiry_id,requestId=body?.request_id,mode=body?.mode;
   const mailSubject=typeof body?.subject==="string"?body.subject.trim():"";
   const message=typeof body?.message==="string"?body.message.trim():"";
   if(!uuid.test(inquiryId||"")||!uuid.test(requestId||"")||!["reply","follow_up"].includes(mode)||!message||message.length>5000||mailSubject.length>180||/[\r\n]/.test(mailSubject))return json({error:"Invalid email request"},422);
   const rows=await queryDb("SELECT id,email,full_name,locale,topic FROM public.slg_inquiries WHERE id=$1::uuid LIMIT 1",[inquiryId]);
   if(rows.length!==1)return json({error:"Inquiry not found"},404);
   const row=rows[0],to=String(row.email||"").trim().toLowerCase();
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to))return json({error:"Invalid inquiry email"},422);
   const esc=(v)=>v.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
   const displayName=String(row.full_name||"there").split(/\s+/)[0];
   const safeName=esc(displayName),safeMessage=esc(message).replaceAll("\n","<br>");
   const emailSubject=mailSubject||(mode==="follow_up"?"Following up — Self Love Gym":"Re: "+String(row.topic||"Self Love Gym inquiry"));
   const locale=String(row.locale||"en")==="es"?"es":"en";
   const design=await readDesign(queryDb,admin[0].ownerId,mode==="follow_up"?"inquiry_follow_up":"inquiry_reply");
   const html=renderInquiryEmail({design,mode,locale,safeName,safeMessage});

   const mail={from:"Self Love Gym <hello@thelaunchera.com>",to:[to],reply_to:"hello@thelaunchera.com",subject:emailSubject,html,text:message+"\n\nSelf Love Gym"};
   const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)))),b=>b.toString(16).padStart(2,"0")).join("");
   const ownerId=admin[0].ownerId;
   const fingerprint=await hash([inquiryId,mode,mail]);
   const eventKey="slg-studio-"+await hash(production?[ownerId,requestId]:[ownerId,inquiryId,mode,to,emailSubject,message,requestId]);
   if(production){
    // A stable, private receipt survives browser reloads and provider idempotency expiry.
    await queryDb("INSERT INTO slg_private.studio_email_attempts(owner_id,request_id,inquiry_id,mode,payload_hash) VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5) ON CONFLICT(owner_id,request_id) DO NOTHING",[ownerId,requestId,inquiryId,mode,fingerprint]);
    const attempts=await queryDb("SELECT payload_hash,provider_id, (created_at>now()-interval '23 hours') AS retry_allowed FROM slg_private.studio_email_attempts WHERE owner_id=$1::uuid AND request_id=$2::uuid",[ownerId,requestId]);
    if(attempts.length!==1)return json({error:"Email attempt unavailable"},503);
    const attempt=attempts[0];
    if(attempt.payload_hash!==fingerprint)return json({error:"Request already used for a different message",code:"request_conflict"},409);
    if(attempt.provider_id)return json({ok:true,email_id:attempt.provider_id,provider_accepted:true,delivery_confirmed:false,replayed:true});
    if(attempt.retry_allowed!==true)return json({error:"Unconfirmed request expired; reconcile before retrying",code:"request_expired"},409);
   }
   const sent=await fetch("https://api.resend.com/emails",{method:"POST",redirect:"manual",signal:AbortSignal.timeout(15000),headers:{Authorization:"Bearer "+resendKey,"Content-Type":"application/json","Idempotency-Key":eventKey},body:JSON.stringify(mail)});
   const receipt=await sent.json().catch(()=>null);
   if(!sent.ok||typeof receipt?.id!=="string"||!receipt.id.trim()||receipt.id.length>200)return json({error:"Email acceptance not confirmed"},502);
   if(production){
    const saved=await queryDb(`WITH accepted AS (UPDATE slg_private.studio_email_attempts SET provider_id=$3,accepted_at=now() WHERE owner_id=$1::uuid AND request_id=$2::uuid AND provider_id IS NULL AND payload_hash=$4 RETURNING inquiry_id,mode), updated AS (UPDATE public.slg_inquiries i SET follow_up_at=CASE WHEN a.mode='follow_up' THEN now() ELSE i.follow_up_at END,last_response_at=CASE WHEN a.mode='reply' THEN now() ELSE i.last_response_at END,status=CASE WHEN a.mode='follow_up' THEN 'in_progress' ELSE 'contacted' END,updated_at=now() FROM accepted a WHERE i.id=a.inquiry_id RETURNING i.id) SELECT id FROM updated`,[ownerId,requestId,receipt.id,fingerprint]);
    if(saved.length!==1){
     const existing=await queryDb("SELECT provider_id FROM slg_private.studio_email_attempts WHERE owner_id=$1::uuid AND request_id=$2::uuid AND payload_hash=$3",[ownerId,requestId,fingerprint]);
     if(existing.length!==1||existing[0].provider_id!==receipt.id)return json({error:"Email accepted; receipt update not confirmed"},503);
    }
   }else{
    const updated=await queryDb(mode==="follow_up"?"UPDATE public.slg_inquiries SET follow_up_at=now(),status='in_progress',updated_at=now() WHERE id=$1::uuid RETURNING id":"UPDATE public.slg_inquiries SET last_response_at=now(),status='contacted',updated_at=now() WHERE id=$1::uuid RETURNING id",[inquiryId]);
    if(updated.length!==1)return json({error:"Email accepted; inquiry update not confirmed"},503);
   }
   return json({ok:true,email_id:receipt.id,provider_accepted:true,delivery_confirmed:false});
  }catch{return json({error:"Studio email unavailable"},503)}
 }
 if(path==="/studio/push"){
  // Studio staging push registration reuses the existing Neon web_push_devices schema.
  // Only an authenticated owner may request a single-device test; no automatic or bulk sends.
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_STUDIO_AUTH!=="true")return json({error:"Studio unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Studio unavailable"},503);
   const subject=await validateJwt(req,env,production);
   if(!subject)return json({error:"Unauthorized"},401);
   const admin=await queryDb(`SELECT m.legacy_user_id AS "ownerId" FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))`,[subject]);
   if(admin.length!==1)return json({error:"Forbidden"},403);
   if(production&&env.ENABLE_STUDIO_CORE_PRODUCTION!=="true")return json({error:"Studio push production unavailable"},503);
   const raw=await req.text();
   if(raw.length>8192)return json({error:"Request too large"},413);
   let body;try{body=JSON.parse(raw)}catch{return json({error:"Invalid request"},400)}
   const action=body?.action;
   // Production registration and explicit single-device tests are independently gated.
   const registrationEnabled=!production||env.ENABLE_STUDIO_PUSH_REGISTRATION==="true";
   const dispatchEnabled=registrationEnabled&&(!production||env.ENABLE_STUDIO_PUSH_TEST==="true");
   if(production&&action!=="status"&&(!registrationEnabled||(action==="test_push"&&!dispatchEnabled)))return json({error:"Push registration or dispatch pending production certification",code:"push_production_disabled"},503);
   if(production&&action==="subscribe"&&!(await studioVapidStatus(env)).configured)return json({error:"Push VAPID unavailable",code:"vapid_invalid"},503);
   if(action==="status"){
    const count=await queryDb("SELECT count(*)::int AS devices FROM public.web_push_devices WHERE user_id=$1::uuid AND app_id='slg-studio'",[admin[0].ownerId]);
    const vapid=await studioVapidStatus(env);
    return json({ok:true,ready:dispatchEnabled&&vapid.configured,registrationEnabled:registrationEnabled&&vapid.configured,dispatchEnabled:dispatchEnabled&&vapid.configured,reason:production&&!registrationEnabled?"production_diagnostic_only":vapid.configured?null:"vapid_invalid",vapid:{configured:vapid.configured},publicKey:registrationEnabled&&vapid.configured?env.WEB_PUSH_VAPID_PUBLIC_KEY:null,registeredDevices:Number(count[0]?.devices||0)});
   }
   if(action==="test_push"){
    const vapid=await studioVapidStatus(env);
    if(!vapid.configured)return json({error:"Push VAPID unavailable",code:"dispatch_not_enabled"},503);
    if(typeof body.device_id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.device_id))return json({error:"Select a registered device",code:"invalid_device"},400);
    const devices=await queryDb("SELECT id,endpoint,p256dh,auth_key FROM public.web_push_devices WHERE id=$1::uuid AND user_id=$2::uuid AND app_id='slg-studio' LIMIT 1",[body.device_id,admin[0].ownerId]);
    if(devices.length!==1)return json({error:"Device not registered",code:"device_not_found"},404);
    // Production accepts only the subscription held by the current browser, not a stale device ID alone.
    if(production&&(body.endpoint!==devices[0].endpoint||body.vapid_public_key!==env.WEB_PUSH_VAPID_PUBLIC_KEY))return json({error:"Current subscription does not match; enable notifications on this device again",code:"subscription_mismatch"},409);
    // Reuse the existing Neon queue: one explicit test per minute and device,
    // with a unique event key to reject concurrent double-taps across Workers.
    const minute=new Date().toISOString().slice(0,16).replace(/[-:T]/g,"");
    const eventKey="studio-test-"+minute;
    const claimed=await queryDb("INSERT INTO public.web_push_queue(device_id,user_id,app_id,event_key,due_at,status) VALUES($1::uuid,$2::uuid,'slg-studio',$3,now(),'processing') ON CONFLICT(device_id,event_key) DO NOTHING RETURNING id",[body.device_id,admin[0].ownerId,eventKey]);
    if(claimed.length!==1)return json({error:"A test was already requested this minute",code:"test_rate_limited"},429);
    let result;
    try{result=await sendStudioTestPush(env,devices[0]);}
    catch{
     await queryDb("UPDATE public.web_push_queue SET status='failed' WHERE id=$1::uuid AND status='processing'",[claimed[0].id]);
     return json({error:"Push provider could not be reached",code:"provider_unavailable"},502);
    }
    await queryDb("UPDATE public.web_push_queue SET status=$2 WHERE id=$1::uuid AND status='processing'",[claimed[0].id,result.accepted?"sent":"failed"]);
    return result.accepted?json({ok:true,provider_accepted:true,provider_status:result.code,device_id:devices[0].id,delivery_confirmed:false}):json({error:"Push provider rejected delivery",code:"provider_rejected",provider_status:result.code},502);
   }
   if(action==="subscribe"){
    const sub=body.subscription;
    if(typeof sub?.endpoint!=="string"||sub.endpoint.length>2048||typeof sub.keys?.p256dh!=="string"||typeof sub.keys?.auth!=="string"||!/^B[A-Za-z0-9_-]{86}$/.test(sub.keys.p256dh)||!/^[A-Za-z0-9_-]{22}$/.test(sub.keys.auth))return json({error:"Invalid subscription"},400);
    let endpoint;try{endpoint=new URL(sub.endpoint)}catch{return json({error:"Invalid subscription"},400)}
    if(endpoint.protocol!=="https:"||endpoint.username||endpoint.password||endpoint.port||endpoint.hash||!["web.push.apple.com","fcm.googleapis.com","updates.push.services.mozilla.com"].includes(endpoint.hostname)&&!endpoint.hostname.endsWith(".push.apple.com"))return json({error:"Invalid subscription"},400);
    const owner=admin[0].ownerId;
    const device=await queryDb(`INSERT INTO public.web_push_devices(user_id,app_id,endpoint,p256dh,auth_key) VALUES($1::uuid,'slg-studio',$2,$3,$4) ON CONFLICT(endpoint) DO UPDATE SET p256dh=EXCLUDED.p256dh,auth_key=EXCLUDED.auth_key WHERE web_push_devices.user_id=EXCLUDED.user_id AND web_push_devices.app_id=EXCLUDED.app_id RETURNING id`,[owner,sub.endpoint,sub.keys.p256dh,sub.keys.auth]);
    return device.length===1?json({ok:true,device_id:device[0].id,delivery_enabled:dispatchEnabled&&(await studioVapidStatus(env)).configured}):json({error:"Endpoint already registered to a different user or app"},409);
   }
   if(action==="unsubscribe"){
    if(typeof body.device_id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.device_id))return json({error:"Invalid device"},400);
    const removed=await queryDb("DELETE FROM public.web_push_devices WHERE id=$1::uuid AND user_id=$2::uuid AND app_id='slg-studio' RETURNING id",[body.device_id,admin[0].ownerId]);
    return removed.length===1?json({ok:true}):json({error:"Device not found"},404);
   }
   return json({error:"Invalid push action"},400);
  }catch{return json({error:"Studio push unavailable"},503)}
 }
 if(path==="/studio/notifications/read"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_STUDIO_AUTH!=="true")return json({error:"Studio unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Studio unavailable"},503);
   const id=await validateJwt(req,env,production);
   if(!id)return json({error:"Unauthorized"},401);
   const rows=await queryDb(`SELECT m.legacy_user_id AS "ownerId" FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))`,[id]);
   if(rows.length!==1)return json({error:"Forbidden"},403);
   if(production&&env.ENABLE_STUDIO_CORE_PRODUCTION!=="true")return json({error:"Studio core production unavailable"},503);
   const raw=await req.text();if(raw.length>512)return json({error:"Request too large"},413);
   let body;try{body=JSON.parse(raw)}catch{return json({error:"Invalid request"},400);}
   if(typeof body?.id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id))return json({error:"Invalid notification"},400);
   const updated=await queryDb("UPDATE public.slg_studio_notifications SET read_at=COALESCE(read_at,now()) WHERE id::text=$1 RETURNING id,read_at",[body.id.toLowerCase()]);
   return updated.length===1?json({ok:true,notification:updated[0]}):json({error:"Notification not found"},404);
  }catch{return json({error:"Studio notification update unavailable"},503);}
 }
 if(path==="/studio/notifications"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_STUDIO_AUTH!=="true")return json({error:"Studio unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Studio unavailable"},503);
   const id=await validateJwt(req,env,production);
   if(!id)return json({error:"Unauthorized"},401);
   const rows=await queryDb(`SELECT m.legacy_user_id AS "ownerId" FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))`,[id]);
   if(rows.length!==1)return json({error:"Forbidden"},403);
   if(production&&env.ENABLE_STUDIO_CORE_PRODUCTION!=="true")return json({error:"Studio core production unavailable"},503);
   const notifications=await queryDb("SELECT id,kind,title,body,read_at,created_at FROM public.slg_studio_notifications ORDER BY created_at DESC LIMIT 100",[]);
   return json({ok:true,notifications});
  }catch{return json({error:"Studio notifications unavailable"},503);}
 }
 if(path==="/studio/freebies"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_STUDIO_AUTH!=="true")return json({error:"Studio unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Studio unavailable"},503);
   const id=await validateJwt(req,env,production);
   if(!id)return json({error:"Unauthorized"},401);
   const rows=await queryDb(`SELECT m.legacy_user_id AS "ownerId" FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))`,[id]);
   if(rows.length!==1)return json({error:"Forbidden"},403);
   if(production&&env.ENABLE_STUDIO_CORE_PRODUCTION!=="true")return json({error:"Studio core production unavailable"},503);
   const freebies=await queryDb("SELECT id,email,full_name,locale,freebie_key,delivery_status,created_at,delivered_at FROM public.slg_freebie_orders ORDER BY created_at DESC LIMIT 500",[]);
   return json({ok:true,freebies});
  }catch{return json({error:"Studio freebies unavailable"},503);}
 }
 if(path==="/inquiries"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  let body;
  try{
   const raw=await req.text();if(new TextEncoder().encode(raw).length>9000)return json({error:"Payload too large"},413);
   body=JSON.parse(raw);
  }catch{return json({error:"Invalid input"},400);}
  if(!body||typeof body!=="object"||Array.isArray(body))return json({error:"Invalid input"},400);
  if(typeof body.website==="string"&&body.website.trim())return json({ok:true});
  const str=k=>typeof body[k]==="string"?body[k].trim():"";
  const name=str("name"),email=str("email").toLowerCase(),phone=str("phone"),topic=str("topic")||"general",message=str("message"),locale=body.locale==="es"?"es":"en",submission=str("submission_id");
  if(name.length<2||name.length>120||email.length<6||email.length>180||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||phone.length>50||message.length<10||message.length>2500||!["general","free_workout","coach_desk","billing","other"].includes(topic)||!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(submission))return json({error:"Invalid inquiry"},422);
  try{
   const runtime=appAuthRuntime(env);
   if(!runtime.production||env.ENABLE_STUDIO_CORE_PRODUCTION!=="true")return json({error:"Intake unavailable"},503);
   const query=runtime.queryDb;
   const existing=await query("SELECT 1 AS found FROM public.slg_inquiries WHERE submission_id=$1::uuid AND email=$2",[submission,email]);
   if(existing.length)return json({ok:true});
   const rows=await query("INSERT INTO public.slg_inquiries(submission_id,full_name,email,phone,topic,message,locale,source,ack_status) SELECT $1::uuid,$2,$3,NULLIF($4,''),$5,$6,$7,'self-love-gym-landing','pending' WHERE (SELECT count(*) FROM public.slg_inquiries WHERE email=$3 AND created_at>now()-interval '10 minutes')<3 ON CONFLICT(submission_id) DO NOTHING RETURNING id",[submission,name,email,phone,topic,message,locale]);
   if(!rows.length){
    const duplicate=await query("SELECT 1 AS found FROM public.slg_inquiries WHERE submission_id=$1::uuid AND email=$2",[submission,email]);
    return duplicate.length?json({ok:true}):json({error:"Too many requests"},429);
   }
   const id=rows[0].id,es=locale==="es";
   // Never resend automatically after ambiguous acknowledgement. The inquiry is already saved.
   if(env.RESEND_API_KEY){
    try{
     const claimed=await query("UPDATE public.slg_inquiries SET ack_attempt_at=now() WHERE id=$1::uuid AND ack_status='pending' AND ack_attempt_at IS NULL RETURNING id",[id]);
     if(claimed.length===1){
      const safeName=name.split(/\s+/)[0].replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
      const subject=es?"Recibimos tu mensaje — Self Love Gym":"We received your inquiry — Self Love Gym";
      const messageText=es?"Recibimos tu consulta. La revisaremos y te responderemos por correo.":"We received your inquiry. We’ll review it and reply by email.";
      const html=renderInquiryEmail({design:{},mode:"acknowledgement",locale,safeName,safeMessage:messageText});
      const response=await fetch("https://api.resend.com/emails",{method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),headers:{Authorization:"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":"slg-inquiry-"+id},body:JSON.stringify({from:"Self Love Gym <hello@thelaunchera.com>",to:[email],reply_to:"hello@thelaunchera.com",subject,html,text:messageText})});
      if(response.ok){
       const receipt=await response.json();
       if(typeof receipt.id==="string"&&receipt.id.length>0&&receipt.id.length<=180)await query("UPDATE public.slg_inquiries SET ack_status='accepted',ack_provider_id=$2,updated_at=now() WHERE id=$1::uuid AND ack_provider_id IS NULL",[id,receipt.id]);
      }
     }
    }catch{console.log("SLG inquiry acknowledgement unavailable");}
   }
   return json({ok:true});
  }catch{return json({error:"Contact form unavailable"},503);}
 }
 if(path==="/studio/inquiries/update"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_STUDIO_AUTH!=="true")return json({error:"Studio unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Studio unavailable"},503);
   const id=await validateJwt(req,env,production);
   if(!id)return json({error:"Unauthorized"},401);
   const rows=await queryDb(`SELECT m.legacy_user_id AS "ownerId" FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))`,[id]);
   if(rows.length!==1)return json({error:"Forbidden"},403);
   if(production&&env.ENABLE_STUDIO_CORE_PRODUCTION!=="true")return json({error:"Studio core production unavailable"},503);
   const raw=await req.text();if(raw.length>24000)return json({error:"Request too large"},413);
   let body;try{body=JSON.parse(raw)}catch{return json({error:"Invalid request"},400);}
   if(typeof body?.id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id)||!["new","contacted","in_progress","resolved"].includes(body.status)||typeof body.admin_notes!=="string"||body.admin_notes.length>4000)return json({error:"Invalid inquiry update"},400);
   const hasFollowUp=Object.prototype.hasOwnProperty.call(body,"follow_up_at");const followUp=body.follow_up_at;
   if(hasFollowUp&&followUp!==null&&(typeof followUp!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(followUp)||!Number.isFinite(Date.parse(followUp))||new Date(followUp).toISOString()!==followUp))return json({error:"Invalid follow-up date"},400);
   const updated=await queryDb("UPDATE public.slg_inquiries SET status=$2,admin_notes=$3,follow_up_at=CASE WHEN $4::boolean THEN $5::timestamptz ELSE follow_up_at END,updated_at=now() WHERE id::text=$1 RETURNING id,status,admin_notes,follow_up_at,updated_at",[body.id.toLowerCase(),body.status,body.admin_notes,hasFollowUp,followUp??null]);
   return updated.length===1?json({ok:true,inquiry:updated[0]}):json({error:"Inquiry not found"},404);
  }catch{return json({error:"Studio inquiry update unavailable"},503);}
 }
 if(path==="/studio/inquiries"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_STUDIO_AUTH!=="true")return json({error:"Studio unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Studio unavailable"},503);
   const id=await validateJwt(req,env,production);
   if(!id)return json({error:"Unauthorized"},401);
   const rows=await queryDb(`SELECT m.legacy_user_id AS "ownerId" FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))`,[id]);
   if(rows.length!==1)return json({error:"Forbidden"},403);
   if(production&&env.ENABLE_STUDIO_CORE_PRODUCTION!=="true")return json({error:"Studio core production unavailable"},503);
   const inquiries=await queryDb("SELECT id,full_name,email,phone,topic,message,locale,source,status,admin_notes,ack_status,follow_up_at,last_response_at,created_at,updated_at FROM public.slg_inquiries ORDER BY created_at DESC LIMIT 500",[]);
   return json({ok:true,inquiries});
  }catch{return json({error:"Studio inquiries unavailable"},503);}
 }
 if(path==="/studio/commercial-finance"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_STUDIO_AUTH!=="true")return json({error:"Studio unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Studio unavailable"},503);
   const id=await validateJwt(req,env,production);
   if(!id)return json({error:"Unauthorized"},401);
   const rows=await queryDb(`SELECT m.legacy_user_id AS "ownerId" FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))`,[id]);
   if(rows.length!==1)return json({error:"Forbidden"},403);
   if(production&&env.ENABLE_STUDIO_CORE_PRODUCTION!=="true")return json({error:"Studio finance production unavailable"},503);
   const totals=await queryDb("SELECT (SELECT coalesce(sum(amount_paid),0)::text FROM slg_private.commercial_paid_invoices WHERE currency='usd') AS \"grossCents\",(SELECT coalesce(sum(amount_refunded),0)::text FROM slg_private.commercial_refunds WHERE currency='usd' AND stripe_subscription_id IS NOT NULL) AS \"refundCents\",(SELECT count(*)::int FROM slg_private.commercial_refunds WHERE stripe_subscription_id IS NULL) AS \"pendingAttribution\",(SELECT count(*)::int FROM slg_private.commercial_paid_invoices WHERE currency='usd' AND amount_paid>0) AS \"paidInvoices\",(SELECT count(*)::int FROM public.coach_subscriptions s JOIN public.slg_billing_prices p ON p.stripe_price_id=s.price_id AND p.status IN ('active','legacy') WHERE s.checkout_verified AND s.status IN ('active','trialing') AND s.current_period_end>now()) AS \"activeSubscriptions\"",[]);
   if(totals.length!==1)return json({error:"Commercial finance unavailable"},503);
   const v=totals[0];const gross=BigInt(v.grossCents),refunds=BigInt(v.refundCents);
   return json({ok:true,summary:{...v,grossCents:String(gross),refundCents:String(refunds),netCents:String(gross-refunds),currency:"USD"}});
  }catch{return json({error:"Commercial finance unavailable"},503);}
 }
 if(path==="/studio/analytics"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_STUDIO_AUTH!=="true")return json({error:"Studio unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Studio unavailable"},503);
   const id=await validateJwt(req,env,production);
   if(!id)return json({error:"Unauthorized"},401);
   const rows=await queryDb(`SELECT m.legacy_user_id AS "ownerId" FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))`,[id]);
   if(rows.length!==1)return json({error:"Forbidden"},403);
   if(production&&env.ENABLE_STUDIO_CORE_PRODUCTION!=="true")return json({error:"Studio core production unavailable"},503);
   const result=await readStudioAnalytics(req,queryDb);
   return result.status===200?json({ok:true,data:result.data}):json({error:result.error},result.status);
  }catch{return json({error:"Studio analytics unavailable"},503);}
 }
 if(path==="/studio/overview"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_STUDIO_AUTH!=="true")return json({error:"Studio unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Studio unavailable"},503);
   const id=await validateJwt(req,env,production);
   if(!id)return json({error:"Unauthorized"},401);
   const rows=await queryDb(`SELECT m.legacy_user_id AS "ownerId" FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))`,[id]);
   if(rows.length!==1)return json({error:"Forbidden"},403);
   if(production&&env.ENABLE_STUDIO_CORE_PRODUCTION!=="true")return json({error:"Studio core production unavailable"},503);
   const counts=await queryDb("SELECT (SELECT count(*)::int FROM public.slg_inquiries) AS inquiries,(SELECT count(*)::int FROM public.slg_freebie_orders) AS freebies,(SELECT count(*)::int FROM public.slg_studio_notifications) AS notifications,(SELECT count(*)::int FROM public.slg_editorial_snapshot) AS editorial",[]);
   return json({ok:true,counts:counts[0]});
  }catch{return json({error:"Studio overview unavailable"},503);}
 }
 if(path==="/studio/products"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_STUDIO_AUTH!=="true")return json({error:"Studio unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Studio unavailable"},503);
   const id=await validateJwt(req,env,production);
   if(!id)return json({error:"Unauthorized"},401);
   const rows=await queryDb(`SELECT m.legacy_user_id AS "ownerId" FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins adm ON adm.user_id=a.id WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))`,[id]);
   if(rows.length!==1)return json({error:"Forbidden"},403);
   const raw=await req.text();
   if(raw.length>2048)return json({error:"Request too large"},413);
   let body;try{body=JSON.parse(raw)}catch{return json({error:"Invalid request"},400);}
   if(!["self-love-gym-free","better-eating","self-love-gym-coach-desk"].includes(body?.productId))return json({error:"Invalid product"},400);
   if(body.action==="read"){
    const products=await queryDb("SELECT id,name,price_usd,access_mode,billing_period,public_status,updated_at FROM public.slg_product_settings WHERE id=$1",[body.productId]);
    return products.length===1?json({ok:true,product:products[0]}):json({error:"Product unavailable"},404);
   }
   // Draft storage is isolated from active product settings and Stripe.
   if(production)return json({error:"Pricing drafts staging only"},503);
   if(!["better-eating","self-love-gym-coach-desk"].includes(body.productId))return json({error:"Product is not editable"},400);
   if(body.action==="read_draft"){
    const drafts=await queryDb("SELECT product_id,price_usd,access_mode,updated_at FROM slg_private.studio_price_drafts WHERE product_id=$1",[body.productId]);
    return json({ok:true,draft:drafts[0]??null});
   }
   if(body.action==="save_draft"){
    if(!Number.isSafeInteger(body.priceCents)||body.priceCents<0||body.priceCents>9999999999||!["free","paid"].includes(body.accessMode)||(body.accessMode==="free"?body.priceCents!==0:body.priceCents===0)||(body.productId==="self-love-gym-coach-desk"&&body.accessMode!=="paid"))return json({error:"Invalid draft price"},400);
    const drafts=await queryDb("INSERT INTO slg_private.studio_price_drafts(product_id,price_usd,access_mode,updated_by) VALUES($1,$2::numeric/100,$3,$4::uuid) ON CONFLICT(product_id) DO UPDATE SET price_usd=EXCLUDED.price_usd,access_mode=EXCLUDED.access_mode,updated_by=EXCLUDED.updated_by,updated_at=now() RETURNING product_id,price_usd,access_mode,updated_at",[body.productId,body.priceCents,body.accessMode,id]);
    return drafts.length===1?json({ok:true,draft:drafts[0]}):json({error:"Draft not saved"},503);
   }
   return json({error:"Invalid pricing action"},400);
  }catch{return json({error:"Studio unavailable"},503);}
 }
 if(path==="/apps/access"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_PUBLIC_APP_AUTH!=="true")return json({error:"Access unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Access unavailable"},503);
   const id=await validateJwt(req,env,production);
   if(!id)return json({error:"Unauthorized"},401);
   const body=await req.json(),appId=body?.appId;
   if(!["self-love-gym-free","better-eating"].includes(appId))return json({error:"Invalid app"},400);
   const products=await queryDb("SELECT access_mode FROM public.slg_product_settings WHERE id=$1 AND public_status='published' AND access_requires_auth=true",[appId]);
   if(products.length!==1)return json({error:"App unavailable"},404);
   const mode=products[0].access_mode;
   if(mode==="free")return json({ok:true,allowed:true,accessMode:"free"});
   if(mode!=="paid")return json({error:"App unavailable"},503);
   const rows=await queryDb(`SELECT e.status FROM public.slg_app_entitlements e JOIN slg_private.auth_identity_map m ON m.legacy_user_id=e.user_id JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND lower(btrim(a.email))=lower(btrim(u.email)) AND e.app_id=$2 AND e.status IN ('active','trialing') AND (e.current_period_end IS NULL OR e.current_period_end>now())`,[id,appId]);
   return json({ok:true,allowed:rows.length===1,accessMode:"paid",status:rows.length===1?rows[0].status:"inactive"});
  }catch{return json({error:"Access unavailable"},503);}
 }
 if(path==="/apps/progress"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_PUBLIC_APP_AUTH!=="true"||env.ENABLE_FREE_APP_PROGRESS_SYNC!=="true")return json({error:"Progress sync unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(!production||env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Progress sync unavailable"},503);
   const id=await validateJwt(req,env,production);
   if(!id)return json({error:"Unauthorized"},401);
   const result=await handleFreeAppProgress(req,id,(query,params)=>queryDb(query,params));
   return json(result.body,result.status);
  }catch{return json({error:"Progress sync unavailable"},503);}
 }
 if(path==="/apps/preferences"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(env.ENABLE_PUBLIC_APP_AUTH!=="true")return json({error:"Access unavailable"},503);
  try{
   const {authBase,queryDb,production}=appAuthRuntime(env);
   if(env.NEON_AUTH_URL?.replace(/\/$/,"")!==authBase||env.NEON_JWT_ISSUER!==new URL(authBase).origin)return json({error:"Access unavailable"},503);
   const id=await validateJwt(req,env,production);
   if(!id)return json({error:"Unauthorized"},401);
   const result=await handleFreeAppPreferences(req,id,(query,params)=>queryDb(query,params),{pairedCutover:production===true&&env.APP_EMAIL_LEGACY_RETIRED==="true"&&env.APP_EMAIL_NEON_UNSUBSCRIBE_VERIFIED==="true",nativeStart:production===true?nativeStart(env):null});
   return json(result.body,result.status);
  }catch{return json({error:"Preferences unavailable"},503);}
 }
 if(path!=="/freebies")return json({error:"Not found"},404);
 if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 try{
 productionDatabase(env);
 if(!env.RESEND_API_KEY)return json({error:"Delivery unavailable"},503);
 const raw=await req.text();if(raw.length>4096)return json({error:"Request too large"},413);
 const body=JSON.parse(raw);
 if(body.website)return json({ok:true});
 const email=typeof body.email==="string"?body.email.trim().toLowerCase():"";
 const name=typeof body.name==="string"?body.name.trim().slice(0,120):"";
 const locale=body.locale==="es"?"es":"en";
 const key=body.freebie_key;
 if(!["pink_sticker_collection","better_eating","free_workout_app"].includes(key)||!/^\S+@[^\s@]+\.\S+$/.test(email)||email.length>180||body.consent!==true)return json({error:"Invalid request"},422);
 const sticker=key==="pink_sticker_collection",meal=key==="better_eating";
 const id=crypto.randomUUID();
 const rows=await sql(env,`INSERT INTO public.slg_freebie_orders(id,email,full_name,locale,consent,freebie_key,source,delivery_status) SELECT $1,$2,$3,$4,true,$5,'self-love-gym-landing','pending' WHERE (SELECT count(*) FROM public.slg_freebie_orders WHERE email=$2 AND freebie_key=$5 AND delivery_status='sent')<5 AND (SELECT count(*) FROM public.slg_freebie_orders WHERE email=$2 AND freebie_key=$5 AND created_at>now()-interval '1 minute')<3 RETURNING id`,[id,email,name,locale,key]);
 if(!rows.length)return json({error:"Delivery limit reached"},429);
  const subject=sticker?(locale==="es"?"Tus 12 stickers Pink gratuitos":"Your 12 free Pink Stickers"):meal?(locale==="es"?"Tu planificador Better Eating gratuito":"Your free Better Eating planner"):locale==="es"?"Tu acceso gratuito a Self Love Gym":"Your free Self Love Gym workout access";
  const appUrl=meal?"https://gym.thelaunchera.com/eating/":"https://gym.thelaunchera.com/workout/";
  const photo=meal?"eating-2026.jpeg":"workouts-2026.jpeg";
  const brand='<div style="margin-bottom:18px"><img src="https://gym.thelaunchera.com/self-love-gym/photos/990BD99B-F843-400F-99A9-517D289B5070.png" width="180" height="165" alt="Self Love Gym" style="display:block;width:180px;max-width:100%;height:auto;border:0"></div>';
  const photoBlock='<img src="https://gym.thelaunchera.com/self-love-gym/photos/'+photo+'" width="560" alt="'+(meal?'Fresh meal planning inspiration':'Beginner-friendly workout inspiration')+'" style="display:block;width:100%;height:auto;max-height:280px;object-fit:cover;border-radius:14px;margin:0 0 22px">';
  const collectionUrl="https://gym.thelaunchera.com/self-love-gym/freebies/pink-sticker-collection/";
  const stickerLinks='<img src="https://gym.thelaunchera.com/self-love-gym/freebies/pink-sticker-collection-preview.jpg" width="560" alt="Pink Sticker Collection" style="display:block;width:100%;height:auto;border-radius:14px;margin:0 0 18px"><a href="'+collectionUrl+'" style="display:inline-block;background:#751d42;color:white;padding:14px 22px;border-radius:999px;text-decoration:none">'+(locale==="es"?"ABRIR MI COLECCIÓN":"OPEN MY COLLECTION")+'</a>';
  const html=sticker?'<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:24px;background:#fff5f8;color:#20171d;border-radius:18px">'+brand+'<h1 style="color:#a04c70">'+(locale==="es"?"¡Tu Pink Sticker Collection está aquí!":"Your Pink Sticker Collection is here!")+'</h1><p>'+(locale==="es"?"Gracias por solicitarla. Abre tu colección para descargar tus 12 stickers PNG originales. Conservan su fondo transparente.":"Thanks for requesting the collection. Open your collection to download your 12 original PNG stickers. Their transparent backgrounds are preserved.")+'</p><div style="padding:12px;background:#fff;border-radius:12px">'+stickerLinks+'</div><p>'+(locale==="es"?"Guarda este correo para volver a descargar tus stickers cuando quieras.":"Save this email so you can download your stickers again whenever you like.")+'</p><p>With love,<br>Self Love Gym</p></div>':'<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:24px;background:#fff9f7;color:#20171d;border-radius:18px">'+brand+photoBlock+(meal?'<h1>'+(locale==="es"?"Tu planificador gratuito":"Your free meal planner")+'</h1><p>'+(locale==="es"?"Organiza tus comidas a tu ritmo. Guarda este correo para volver cuando quieras.":"Plan meals at your own pace. Save this email to return anytime.")+'</p><a style="display:inline-block;background:#751d42;color:white;padding:14px 22px;border-radius:999px;text-decoration:none" href="'+appUrl+'">'+(locale==="es"?"ABRIR BETTER EATING":"OPEN BETTER EATING")+'</a>':(locale==="es"?'<h1>Tu próximo entrenamiento empieza aquí.</h1><p>Gracias por solicitar tu acceso gratuito. Ya puedes abrir la Free Workout App y comenzar a tu ritmo.</p><a style="display:inline-block;background:#751d42;color:white;padding:14px 22px;border-radius:999px;text-decoration:none" href="'+appUrl+'">ABRIR FREE WORKOUT APP</a><p>Guarda este correo para volver cuando quieras.</p><p>Con cariño,<br>Self Love Gym</p>':'<h1>Your next workout starts here.</h1><p>Thanks for requesting free access. You can now open the Free Workout App and get started at your own pace.</p><a style="display:inline-block;background:#751d42;color:white;padding:14px 22px;border-radius:999px;text-decoration:none" href="'+appUrl+'">OPEN FREE WORKOUT APP</a><p>Save this email so you can come back anytime.</p><p>With love,<br>Self Love Gym</p>'))+'</div>';
  const emailText=sticker?(locale==="es"?"Tu colección Pink Sticker Collection está lista: "+collectionUrl:"Your Pink Sticker Collection is ready: "+collectionUrl):meal?(locale==="es"?"Tu planificador Better Eating gratuito está listo: "+appUrl:"Your free Better Eating planner is ready: "+appUrl):(locale==="es"?"Tu acceso gratuito a Free Workout App está listo: "+appUrl:"Your free Workout App access is ready: "+appUrl);

 productionDatabase(env);
 const sent=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":"slg-freebie-"+id},body:JSON.stringify({from:"Self Love Gym <hello@thelaunchera.com>",to:[email],reply_to:"hello@thelaunchera.com",subject,html,text:emailText})});
 if(!sent.ok)throw Error("resend "+sent.status);
 const receipt=await sent.json();if(!receipt.id)throw Error("Missing receipt");
 await sql(env,"UPDATE public.slg_freebie_orders SET delivery_status='sent',delivered_at=now(),updated_at=now() WHERE id=$1",[id]);
 return json({ok:true,order_id:id});
 }catch(e){console.error("Freebie failure",e.message);return json({error:"Delivery unavailable"},503);}
}};

async function studioVapidStatus(env){
 const pub=env.WEB_PUSH_VAPID_PUBLIC_KEY||"",priv=env.WEB_PUSH_VAPID_PRIVATE_KEY||"",subject=env.WEB_PUSH_VAPID_SUBJECT||"";
 const decode=s=>{if(!/^[A-Za-z0-9_-]+$/.test(s))throw Error("encoding");return Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(s.length/4)*4,"=")),c=>c.charCodeAt(0));};
 const encode=b=>btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
 try{
  const raw=decode(pub),d=decode(priv),u=new URL(subject);
  if(raw.length!==65||raw[0]!==4||d.length!==32||!d.some(Boolean))return {configured:false};
  if(!((u.protocol==="mailto:"&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u.pathname)&&!u.search&&!u.hash)||(u.protocol==="https:"&&u.hostname&&!u.username&&!u.password)))return {configured:false};
  const publicKey=await crypto.subtle.importKey("raw",raw,{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
  const key=await crypto.subtle.importKey("jwk",{kty:"EC",crv:"P-256",x:encode(raw.slice(1,33)),y:encode(raw.slice(33)),d:encode(d),ext:false},{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
  const challenge=crypto.getRandomValues(new Uint8Array(32));
  const signature=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,challenge);
  return {configured:await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},publicKey,signature,challenge)};
 }catch{return {configured:false}}
}
