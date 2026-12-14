import assert from "node:assert/strict";
import worker from "../cloudflare/slg-api/worker.js";

// All networking is intercepted. These tests NEVER touch Neon, Resend, Make,
// Stripe or customer mailboxes, and never send a real email.
const originalFetch = globalThis.fetch;
const originalConsoleError = console.error;
const origin = "https://gym.thelaunchera.com";
const hostname = "ep-soft-rice-beei6dq0.c-9.us-east-2.aws.neon.tech";
const env = {
  DATABASE_URL: `postgres://fake-test-user:fake-test-password@${hostname}/neondb?sslmode=require`,
  RESEND_API_KEY: "fake-test-only-key",
};
const body = {
  name: "QA Synthetic",
  email: "worker-qa@example.invalid",
  locale: "en",
  freebie_key: "better_eating",
  consent: true,
};
const makePost = (payload, targetOrigin = origin) =>
  new Request("https://worker.example.invalid/freebies", {
    method: "POST",
    headers: { Origin: targetOrigin, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
const inspect = async (request, values = env) => {
  const response = await worker.fetch(request, values);
  return { status: response.status, body: await response.json(), response };
};

let requests = [];
let deliveryLimit = false;
let commercialResult = 'applied';
globalThis.fetch = async (url, options) => {
  const address = String(url);
  requests.push({ address, options });
  if (address === `https://${hostname}/sql`) {
    const { query } = JSON.parse(options.body);
    if (query === "SELECT slg_private.apply_commercial_stripe_event($1::jsonb) AS result") {
      const {params}=JSON.parse(options.body);
      assert.equal(params.length,1);
      assert.equal(JSON.parse(params[0]).id,"evt_SyntheticQA123");
      return Response.json({rows:[{result:commercialResult}]});
    }
    if(query.includes("SELECT 1 AS found FROM public.slg_inquiries"))return Response.json({rows:[]});
    if(query.includes("INSERT INTO public.slg_inquiries"))return Response.json({rows:[{id:"11111111-1111-4111-8111-111111111111"}]});
    if(query.includes("UPDATE public.slg_inquiries SET ack_attempt_at"))return Response.json({rows:[{id:"11111111-1111-4111-8111-111111111111"}]});
    if(query.includes("UPDATE public.slg_inquiries SET ack_status"))return Response.json({rows:[]});
    if (query.includes("INSERT INTO public.slg_freebie_orders")) {
      return Response.json({ rows: deliveryLimit ? [] : [{ id: "synthetic-queue-row" }] });
    }
    if (query.includes("UPDATE public.slg_freebie_orders")) {
      return Response.json({ rows: [] });
    }
    throw new Error("Unexpected SQL: failed closed");
  }
  if (address === "https://api.resend.com/emails") {
    return Response.json({ id: "synthetic-resend-receipt" }, { status: 202 });
  }
  throw new Error("Unexpected destination: blocked by mock network");
};
console.error = () => {}; // An expected, simulated 503 should not dump mock URLs.
try {
  const ping = await inspect(new Request("https://worker.example.invalid/"));
  assert.equal(ping.status, 200);
  assert.equal(ping.body.service, "Self Love Gym API");

  const wrongOrigin = await inspect(makePost(body, "https://untrusted.example.invalid"));
  assert.equal(wrongOrigin.status, 403);
  assert.equal(requests.length, 0);

  const options = await worker.fetch(
    new Request("https://worker.example.invalid/freebies", { method: "OPTIONS", headers: { Origin: origin } }),
    env,
  );
  assert.equal(options.status, 204);

  const missingConsent = await inspect(makePost({ ...body, consent: false }));
  assert.equal(missingConsent.status, 422);
  assert.equal(requests.length, 0);

  const success = await inspect(makePost(body));
  assert.equal(success.status, 200);
  assert.equal(success.body.ok, true);
  assert.equal(requests.length, 3, "Exactly one queued DB insert, one mock Resend call and one DB receipt update");
  assert.equal(requests[0].address, `https://${hostname}/sql`);
  assert.match(requests[0].options.body, /slg_freebie_orders/);
  assert.equal(requests[1].address, "https://api.resend.com/emails");
  assert.match(requests[1].options.headers["Idempotency-Key"], /^slg-freebie-/);
  const payload = JSON.parse(requests[1].options.body);
  assert.deepEqual(payload.to, [body.email]);
  assert.match(payload.html, /Self Love Gym/);
  assert.match(payload.html, /https:\/\/gym\.thelaunchera\.com\/eating\//);
  assert.equal(requests[2].address, `https://${hostname}/sql`);
  assert.match(requests[2].options.body, /delivery_status='sent'/);

  requests = [];
  deliveryLimit = true;
  const limited = await inspect(makePost(body));
  assert.equal(limited.status, 429);
  assert.equal(requests.length, 1, "No mock Resend call after a rejected duplicate/rate limit");
  assert.equal(requests[0].address, `https://${hostname}/sql`);

  requests = [];
  const invalidOrigin = await inspect(makePost(body, "https://thelaunchera.com"));
  assert.equal(invalidOrigin.status, 403);
  assert.equal(requests.length, 0);


  {
    const inquiry={submission_id:"22222222-2222-4222-8222-222222222222",name:"QA <synthetic>",email:"qa@example.invalid",message:"Synthetic contact request",topic:"general",locale:"es"};
    const call=(payload,o=origin)=>inspect(new Request("https://worker.example.invalid/inquiries",{method:"POST",headers:{Origin:o,"Content-Type":"application/json"},body:JSON.stringify(payload)}),{...env,ENABLE_STUDIO_CORE_PRODUCTION:"true"});
    requests=[];
    assert.equal((await call(inquiry,"https://invalid.example")).status,403);
    assert.equal((await call({...inquiry,email:"bad"})).status,422);
    assert.equal((await call({...inquiry,website:"bot"})).status,200);
    assert.equal(requests.length,0);
    assert.equal((await call(inquiry)).body.ok,true);
    assert.equal(requests.length,5);
    const mail=requests.find(x=>x.address==="https://api.resend.com/emails");
    assert.match(mail.options.headers["Idempotency-Key"],/^slg-inquiry-/);
    assert.deepEqual(JSON.parse(mail.options.body).to,[inquiry.email]);
    assert.match(requests.at(-1).options.body,/ack_provider_id/);
    requests=[];
  }

  {
    const savedFetch=globalThis.fetch;
    let stripeCalls=0;
    const config={active_price_id:"price_Synthetic",currency:"usd",price_currency:"usd",trial_period_days:0,allow_promotion_codes:true,amount:499,billing_interval:"month",status:"active"};
    globalThis.fetch=async(url,options)=>{
      if(String(url)==="https://"+hostname+"/sql")return Response.json({rows:[config]});
      assert.equal(String(url),"https://api.stripe.com/v1/checkout/sessions");
      stripeCalls++;
      const params=new URLSearchParams(options.body);
      assert.equal(params.get("line_items[0][price]"),config.active_price_id);
      assert.equal(params.get("mode"),"subscription");
      assert.equal(params.get("automatic_tax[enabled]"),"true");
      assert.equal(options.headers["Idempotency-Key"],"slg-checkout-22222222-2222-4222-8222-222222222222");
      assert.equal(options.headers.Authorization,"Bearer sk_live_synthetic_only");
      return Response.json({id:"cs_live_Synthetic",livemode:true,url:"https://checkout.stripe.com/c/pay/cs_live_Synthetic"});
    };
    const billing={...env,SLG_APP_AUTH_RUNTIME:"production",SLG_COMMERCIAL_CHECKOUT_ENABLED:"true",SLG_COMMERCIAL_WEBHOOK_ENABLED:"true",SLG_BILLING_WEBHOOK_SECRETO:"whsec_synthetic",SLG_BILLING_STRIPE_SECRET_KEY:"sk_live_synthetic_only"};
    const call=(payload,e=billing,o=origin)=>inspect(new Request("https://worker.example.invalid/stripe/commercial/checkout",{method:"POST",headers:{Origin:o,"Content-Type":"application/json"},body:JSON.stringify(payload)}),e);
    try{
      assert.equal((await call({action:"config"})).body.amount,499);
      assert.equal((await call({action:"config"})).body.checkoutReady,true);
      assert.equal((await call({action:"config"},{...billing,SLG_COMMERCIAL_WEBHOOK_ENABLED:"false"})).body.checkoutReady,false);
      const create={action:"create",requestId:"22222222-2222-4222-8222-222222222222"};
      assert.equal((await call(create,{...billing,SLG_COMMERCIAL_WEBHOOK_ENABLED:"false"})).status,503);
      assert.equal((await call(create,{...billing,SLG_BILLING_STRIPE_SECRET_KEY:"sk_test_synthetic"})).status,503);
      assert.equal((await call(create,{...billing,SLG_COMMERCIAL_CHECKOUT_ENABLED:"false"})).status,503);
      assert.equal((await call(create,billing,"https://invalid.example")).status,403);
      assert.equal((await call({action:"create"})).status,422);
      assert.equal(stripeCalls,0);
      assert.equal((await call(create)).body.ok,true);
      assert.equal(stripeCalls,1);
    }finally{globalThis.fetch=savedFetch;}
  }

  // Real Ed25519 signatures, simulated SQL only; never call a real Auth/Stripe provider.
  {
    const savedFetch=globalThis.fetch;
    const issuer="https://ep-soft-rice-beei6dq0.neonauth.c-9.us-east-2.aws.neon.tech";
    const authEnv={...env,ENABLE_STUDIO_AUTH:"true",ENABLE_STUDIO_CORE_PRODUCTION:"true",NEON_AUTH_URL:issuer+"/neondb/auth",NEON_JWT_ISSUER:issuer,NEON_JWT_AUDIENCE:issuer};
    const kid="11111111-1111-4111-8111-111111111111",subject="22222222-2222-4222-8222-222222222222",owner="33333333-3333-4333-8333-333333333333";
    const signing=await crypto.subtle.generateKey("Ed25519",true,["sign","verify"]);
    const wrongSigning=await crypto.subtle.generateKey("Ed25519",true,["sign","verify"]);
    const publicKey=await crypto.subtle.exportKey("jwk",signing.publicKey);
    const deviceId="44444444-4444-4444-8444-444444444444",endpoint="https://web.push.apple.com/synthetic-no-send";
    const vapid=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
    const vapidPublic=Buffer.from(await crypto.subtle.exportKey("raw",vapid.publicKey)).toString("base64url");
    const vapidPrivate=(await crypto.subtle.exportKey("jwk",vapid.privateKey)).d;
    const receiver=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
    const receiverPublic=Buffer.from(await crypto.subtle.exportKey("raw",receiver.publicKey)).toString("base64url");
    const receiverAuth=Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");
    let keyMode="active",identity=true,admin=true,sqlCalls=[],providerCalls=0,claimed=false,receiptStatus=null;
    let emailAttempt=null,emailCalls=0,emailSaved=0,emailRetryAllowed=true,emailProviderStatus=202;
    const inquiryId="55555555-5555-4555-8555-555555555555",requestId="66666666-6666-4666-8666-666666666666";
    globalThis.fetch=async(url,options)=>{
      if(String(url)==="https://api.resend.com/emails"){emailCalls++;assert.equal(options.redirect,"manual");assert.equal(options.headers.Authorization,"Bearer synthetic-production-resend");assert.match(options.headers["Idempotency-Key"],/^slg-studio-[a-f0-9]{64}$/);assert.deepEqual(JSON.parse(options.body).to,["test@example.invalid"]);return Response.json(emailProviderStatus===202?{id:"synthetic-studio-receipt"}:{error:"rejected"},{status:emailProviderStatus});}
      if(String(url)===endpoint){providerCalls++;assert.equal(options.redirect,"manual");assert.equal(options.method,"POST");assert(options.body instanceof Uint8Array);return new Response(null,{status:201});}
      assert.equal(String(url),"https://"+hostname+"/sql","Production JWT must only read pinned Neon database");
      const {query,params}=JSON.parse(options.body);sqlCalls.push(query);
      if(query.includes("neon_auth.jwks")){
        assert.deepEqual(params,[kid]);assert.match(query,/"expiresAt">now\(\)/);assert.match(query,/"createdAt"<=now\(\)/);assert.match(query,/alg='EdDSA'/);assert(!/privateKey|SELECT\s+\*/i.test(query));
        if(keyMode==="offline")return Response.json({error:"unavailable"},{status:503});
        if(keyMode==="expired")return Response.json({rows:[]});
        return Response.json({rows:[{publicKey:JSON.stringify(keyMode==="invalid"?{...publicKey,d:"forbidden"}:publicKey)}]});
      }
      if(query.includes("SELECT id FROM neon_auth."))return Response.json({rows:identity&&params[0]===subject?[{id:subject}]:[]});
      if(query.includes("JOIN public.app_admins"))return Response.json({rows:admin&&params[0]===subject?[{ownerId:owner}]:[]});
      if(query.includes("SELECT count(*)::int AS devices FROM public.web_push_devices")){assert.deepEqual(params,[owner]);assert.match(query,/app_id=\x27slg-studio\x27/);return Response.json({rows:[{devices:2}]});}
      if(query.includes("SELECT id,endpoint,p256dh,auth_key FROM public.web_push_devices")){assert.deepEqual(params,[deviceId,owner]);assert.match(query,/app_id=\x27slg-studio\x27/);return Response.json({rows:[{id:deviceId,endpoint,p256dh:receiverPublic,auth_key:receiverAuth}]});}
      if(query.includes("INSERT INTO public.web_push_queue")){assert.deepEqual(params.slice(0,2),[deviceId,owner]);if(claimed)return Response.json({rows:[]});claimed=true;return Response.json({rows:[{id:deviceId}]});}
      if(query.includes("UPDATE public.web_push_queue SET status=$2")){assert.equal(params[0],deviceId);receiptStatus=params[1];return Response.json({rows:[]});}
      if(query.includes("SELECT id,email,full_name,locale,topic FROM public.slg_inquiries")){assert.deepEqual(params,[inquiryId]);return Response.json({rows:[{id:inquiryId,email:"test@example.invalid",full_name:"Synthetic Owner",locale:"en",topic:"Help"}]});}
      if(query.includes("SELECT template_key,settings FROM slg_private.studio_email_branding")){assert.deepEqual(params,[owner,"inquiry_reply"]);return Response.json({rows:[]});}
       if(query.includes("INSERT INTO slg_private.studio_email_attempts")){assert.deepEqual(params.slice(0,4),[owner,requestId,inquiryId,"reply"]);if(!emailAttempt)emailAttempt={payload_hash:params[4],provider_id:null};return Response.json({rows:[]});}
      if(query.includes("SELECT payload_hash,provider_id")){assert.deepEqual(params,[owner,requestId]);return Response.json({rows:[{...emailAttempt,retry_allowed:emailRetryAllowed}]});}
      if(query.includes("WITH accepted AS (UPDATE slg_private.studio_email_attempts")){assert.equal(params[0],owner);assert.equal(params[1],requestId);assert.equal(params[2],"synthetic-studio-receipt");assert.equal(params[3],emailAttempt.payload_hash);emailAttempt.provider_id=params[2];emailSaved++;return Response.json({rows:[{id:inquiryId}]});}
      throw Error("Unexpected query");
    };
    const encode=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
    const now=Math.floor(Date.now()/1000);
    const claims={iss:issuer,aud:issuer,sub:subject,iat:now,exp:now+300};
    async function token(overrides={},headerOverrides={},key=signing.privateKey){
      const data=encode({alg:"EdDSA",kid,...headerOverrides})+"."+encode({...claims,...overrides});
      return data+"."+Buffer.from(await crypto.subtle.sign("Ed25519",key,new TextEncoder().encode(data))).toString("base64url");
    }
    const call=async(t,o=origin)=>inspect(new Request("https://worker.example.invalid/studio/session",{method:"POST",headers:{Origin:o,Authorization:"Bearer "+t}}),authEnv);
    try{
      const good=await token();
      assert.equal((await call(good)).body.ownerId,owner);
      assert.equal(sqlCalls.length,3);
      assert.equal((await call(await token({aud:"wrong"}))).status,401);
      assert.equal((await call(await token({iss:"wrong"}))).status,401);
      assert.equal((await call(await token({exp:1}))).status,401);
      assert.equal((await call(await token({},{kid:"untrusted"}))).status,401);
      assert.equal((await call(good,"https://invalid.example")).status,403);
      assert.equal(sqlCalls.length,3,"Invalid claims and origin cannot access database");
      assert.equal((await call(await token({},{},wrongSigning.privateKey))).status,401);
      keyMode="expired";assert.equal((await call(good)).status,401);
      keyMode="invalid";assert.equal((await call(good)).status,503);
      keyMode="offline";assert.equal((await call(good)).status,503);
      keyMode="active";identity=false;assert.equal((await call(good)).status,401);
      identity=true;admin=false;assert.equal((await call(good)).status,403);
      admin=true;assert.equal((await call(good)).status,200);
      const push=(body,t=good,o=origin,e=authEnv)=>inspect(new Request("https://worker.example.invalid/studio/push",{method:"POST",headers:{Origin:o,Authorization:"Bearer "+t,"Content-Type":"application/json"},body:JSON.stringify(body)}),e);
      const status=await push({action:"status"});
      assert.equal(status.status,200);
      assert.equal(status.body.registeredDevices,2);
      assert.equal(status.body.ready,false);
      assert.equal(status.body.dispatchEnabled,false);
      assert.equal(status.body.registrationEnabled,false);
      const registrationEnv={...authEnv,ENABLE_STUDIO_PUSH_REGISTRATION:"true"};
      const noKeys=await push({action:"status"},good,origin,registrationEnv);
      assert.equal(noKeys.body.registrationEnabled,false);
      assert.equal(noKeys.body.publicKey,null);
      assert.equal((await push({action:"subscribe"},good,origin,registrationEnv)).body.code,"vapid_invalid");
      assert.equal((await push({action:"test_push"},good,origin,registrationEnv)).body.code,"push_production_disabled");
      assert.equal(status.body.publicKey,null);
      assert.equal(status.body.reason,"production_diagnostic_only");
      for(const action of ["subscribe","unsubscribe","test_push"]){
        const before=sqlCalls.length;
        const blocked=await push({action});
        assert.equal(blocked.status,503);
        assert.equal(blocked.body.code,"push_production_disabled");
        assert.equal(sqlCalls.length-before,3,"Only JWT and owner reads allowed; no device mutation or dispatch");
      }
      admin=false;assert.equal((await push({action:"status"})).status,403);admin=true;
      assert.equal((await push({action:"status"},good,"https://invalid.example")).status,403);
      assert.equal((await push({action:"status"},good,origin,{...authEnv,ENABLE_STUDIO_CORE_PRODUCTION:"false"})).status,503);
      const testEnv={...registrationEnv,ENABLE_STUDIO_PUSH_TEST:"true",WEB_PUSH_VAPID_PUBLIC_KEY:vapidPublic,WEB_PUSH_VAPID_PRIVATE_KEY:vapidPrivate,WEB_PUSH_VAPID_SUBJECT:"mailto:hello@thelaunchera.com"};
      const ready=await push({action:"status"},good,origin,testEnv);
      assert.equal(ready.status,200);assert.equal(ready.body.dispatchEnabled,true);
      const testRequest={action:"test_push",device_id:deviceId,endpoint,vapid_public_key:vapidPublic};
      assert.equal((await push({...testRequest,endpoint:"https://web.push.apple.com/other"},good,origin,testEnv)).status,409);
      assert.equal((await push({...testRequest,vapid_public_key:"wrong"},good,origin,testEnv)).status,409);
      admin=false;assert.equal((await push(testRequest,good,origin,testEnv)).status,403);admin=true;
      assert.equal(providerCalls,0);
      const accepted=await push(testRequest,good,origin,testEnv);
      assert.equal(accepted.status,200);assert.equal(accepted.body.provider_accepted,true);assert.equal(accepted.body.delivery_confirmed,false);assert.equal(receiptStatus,"sent");
      assert.equal((await push(testRequest,good,origin,testEnv)).status,429);
      assert.equal(providerCalls,1,"Only one synthetic provider call; repeat suppressed");
      console.log("Production push explicit test: current subscription, owner isolation, VAPID, rate limit and simulated acceptance verified; no real sends.");
      const emailEnv={...authEnv,ENABLE_STUDIO_EMAIL_PRODUCTION:"true",RESEND_API_KEY:"synthetic-production-resend"};
      const emailBody={inquiry_id:inquiryId,request_id:requestId,mode:"reply",subject:"Synthetic",message:"No real email"};
      const email=(body=emailBody,e=emailEnv,o=origin)=>inspect(new Request("https://worker.example.invalid/studio/email",{method:"POST",headers:{Origin:o,Authorization:"Bearer "+good,"Content-Type":"application/json"},body:JSON.stringify(body)}),e);
      assert.equal((await email(emailBody,authEnv)).status,503);
      assert.equal((await email(emailBody,emailEnv,"https://invalid.example")).status,403);
      admin=false;assert.equal((await email()).status,403);admin=true;
      assert.equal((await email({...emailBody,message:""})).status,422);
      assert.equal(emailCalls,0);
      emailProviderStatus=502;assert.equal((await email()).status,502);assert.equal(emailSaved,0);
      emailRetryAllowed=false;assert.equal((await email()).body.code,"request_expired");assert.equal(emailCalls,1);
      emailRetryAllowed=true;emailProviderStatus=202;
      const acceptedEmail=await email();assert.equal(acceptedEmail.status,200);assert.equal(acceptedEmail.body.delivery_confirmed,false);assert.equal(emailSaved,1);
      const replay=await email();assert.equal(replay.body.replayed,true);assert.equal(emailCalls,2);assert.equal(emailSaved,1);
      assert.equal((await email({...emailBody,message:"different"})).body.code,"request_conflict");assert.equal(emailCalls,2);
      console.log("Production Studio email: verified owner, private recipient lookup, stable retry, expiration, receipt and conflict checks; no real sends.");
      console.log("Production Studio JWT: exact active public key, Ed25519 signature, issuer/audience/expiry, verified identity, owner denial and database outage verified without external calls.");
    }finally{globalThis.fetch=savedFetch}
  }

  // Commercial Stripe uses a separate synthetic signing secret, never a LIVE key.
  const billingEnv={...env,SLG_APP_AUTH_RUNTIME:"production",SLG_COMMERCIAL_WEBHOOK_ENABLED:"true",SLG_BILLING_WEBHOOK_SECRET:"whsec_obsolete_qa_only",SLG_BILLING_WEBHOOK_SECRETO:"whsec_synthetic_qa_only"};
  const event={id:"evt_SyntheticQA123",created:Math.floor(Date.now()/1000),type:"invoice.paid",livemode:true,data:{object:{id:"in_SyntheticQA123"}}};
  const enc=new TextEncoder();
  const key=await crypto.subtle.importKey("raw",enc.encode(billingEnv.SLG_BILLING_WEBHOOK_SECRETO),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  async function billingRequest(payload=event,{timestamp=Math.floor(Date.now()/1000),invalid=false,method="POST",unsigned=false}={}){
    const raw=JSON.stringify(payload);
    const signed=await crypto.subtle.sign("HMAC",key,enc.encode(timestamp+"."+raw));
    const hex=Array.from(new Uint8Array(signed),x=>x.toString(16).padStart(2,"0")).join("");
    const headers=unsigned?{}:{"Stripe-Signature":"t="+timestamp+",v1="+(invalid?"0".repeat(64):hex)};
    return new Request("https://worker.example.invalid/stripe/commercial/webhook",{method,headers,...(method==="POST"?{body:raw}:{})});
  }
  requests=[];
  assert.equal((await inspect(await billingRequest(),env)).status,503,"Disabled commercial webhook must fail closed");
  assert.equal((await inspect(await billingRequest(),{...billingEnv,SLG_APP_AUTH_RUNTIME:"staging"})).status,503);
  assert.equal((await inspect(await billingRequest(),{...billingEnv,STAGING_DATABASE_URL:"isolated"})).status,503);
  assert.equal((await inspect(await billingRequest(event,{method:"GET"}),billingEnv)).status,405);
  assert.equal((await inspect(await billingRequest(event,{unsigned:true}),billingEnv)).status,400);
  assert.equal((await inspect(await billingRequest(event,{invalid:true}),billingEnv)).status,400);
  assert.equal((await inspect(await billingRequest(event,{timestamp:Math.floor(Date.now()/1000)-301}),billingEnv)).status,400);
  for(const ignored of [{...event,livemode:false},{...event,account:"acct_Synthetic"},{...event,context:"acct_Synthetic"},{...event,type:"payment_intent.created"}]){
    const result=await inspect(await billingRequest(ignored),billingEnv);
    assert.equal(result.status,200);
    assert.equal(result.body.ignored,true);
  }
  assert.equal(requests.length,0,"Rejected or ignored webhook events must never reach Neon");
  const diagnosticEnv={...billingEnv,SLG_COMMERCIAL_WEBHOOK_ENABLED:"false",SLG_COMMERCIAL_SIGNATURE_ONLY:"true",SLG_COMMERCIAL_SIGNATURE_EXPIRY:String(Math.floor(Date.now()/1000)+600)};
  const verified=await inspect(await billingRequest(),diagnosticEnv);
  assert.equal(verified.status,503,"Signature-only receiver must not acknowledge an unprocessed event");
  assert.equal(verified.body.signatureVerified,true);
  assert.equal(verified.body.processingDisabled,true);
  assert.equal((await inspect(await billingRequest(event,{invalid:true}),diagnosticEnv)).status,400);
  assert.equal((await inspect(await billingRequest(event,{unsigned:true}),diagnosticEnv)).status,400);
  assert.equal((await inspect(await billingRequest(),{...diagnosticEnv,SLG_COMMERCIAL_SIGNATURE_EXPIRY:"0"})).status,503);
  assert.equal((await inspect(await billingRequest(),{...diagnosticEnv,SLG_APP_AUTH_RUNTIME:"staging"})).status,503);
  assert.equal(requests.length,0,"Signature-only verification must not call any external service");
  for(const status of ["applied","duplicate","stale","ignored"]){
    commercialResult=status;
    const result=await inspect(await billingRequest(),billingEnv);
    assert.equal(result.status,200);
    assert.equal(result.body.result,status);
  }
  assert.equal(requests.length,4);
  assert(requests.every(r=>r.address==="https://"+hostname+"/sql"),"Commercial webhook may call only Neon");
  commercialResult="unexpected";
  assert.equal((await inspect(await billingRequest(),billingEnv)).status,503);
  console.log("Commercial webhook synthetic QA: signature, replay window, disabled/staging guards, account isolation, processor result contract, zero real network calls.");
  console.log("Worker synthetic QA: origin, consent, Neon routing, mock Resend receipt and idempotency path passed; zero real network calls.");
} finally {
  globalThis.fetch = originalFetch;
  console.error = originalConsoleError;
}
