import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { Script } from "node:vm";

const auth = readFileSync("public/shared/slg-free-app-auth.js", "utf8");
const eating = readFileSync("public/eating/index.html", "utf8");
const workout = readFileSync("public/workout/index.html", "utf8");
const workoutApp = readFileSync("public/workout/app.js", "utf8");
const workoutWorker = readFileSync("public/workout/sw.js", "utf8");
const emailWorker = readFileSync("supabase/functions/slg-app-email-worker/index.ts", "utf8");
const authFunction = readFileSync("supabase/functions/slg-app-auth-link/index.ts", "utf8");
const supabaseConfig = readFileSync("supabase/config.toml", "utf8");

new Script(auth, { filename: "slg-free-app-auth.js" });
const neonClient=readFileSync("public/shared/slg-neon-free-app-client.js","utf8");
new Script(neonClient,{filename:"slg-neon-free-app-client.js"});
assert(auth.includes('script?.dataset.authProvider==="neon"') && auth.includes('state.client.auth.sendOtp(email)'),"Neon OTP must use explicit provider selection and fail closed for other providers");
assert(workout.includes("../shared/slg-neon-free-app-client.js?v=5") && workout.includes('data-auth-provider="neon"') && workout.includes('data-api-base="https://slg-api.thelaunchera.workers.dev/"'),"Workout must explicitly select Neon and the existing Gym Worker");
assert(eating.includes("../shared/slg-neon-free-app-client.js?v=5") && eating.includes('data-auth-provider="neon"') && eating.includes('data-api-base="https://slg-api.thelaunchera.workers.dev/"'),"Better Eating uses the existing Neon Auth Worker");
assert(workoutWorker.includes("slg-neon-free-app-client.js?v=5"),"Workout PWA must cache the current Neon client");
new Script(workoutApp, { filename: "self-love-gym-workout.js" });
assert(!/supabase\.co|SUPABASE_|window\.supabase|\/functions\/v1\//i.test(auth), "Free-app auth must have no legacy provider or Edge Function fallback");
assert(!auth.includes("signInWithOtp"), "Free-app sign-in must not use Supabase's built-in OTP email sender");
assert(!auth.includes("location.origin+location.pathname"), "Email redirect must not be derived from the current host or localhost");
assert(auth.includes("COOLDOWN_KEY"), "A per-app cooldown must persist across reloads");
assert(auth.includes("15*60*1000")&&auth.includes("err?.status===429")&&neonClient.includes("error.status=response.status"), "Neon HTTP 429 must activate the 15-minute cooldown");
assert(auth.includes("Date.now()+60000"), "Normal requests must activate a 60-second client cooldown");
assert(auth.includes("state.cooldownUntil-Date.now()+100"), "Persisted cooldown must expire after reload instead of leaving the button disabled");
assert(workout.includes("../shared/slg-free-app-auth.js?v=18"), "Workout must load the full-name enabled shared auth gate");
assert(workout.includes('data-app-id="self-love-gym-free"'), "Workout must retain its own free-app identity");
for (const page of [workout,eating]) assert(!/vendor\/supabase\.js/.test(page), "Neon free apps must not load the legacy Supabase SDK");
assert(workout.includes("./app.js?v=19") && workout.includes("./style.css?v=7") && workout.includes("./presentation.css?v=10"), "Workout must load its versioned app and visual assets");
assert(workout.includes("./manifest.webmanifest"), "Workout must retain its installable PWA manifest");
assert(workout.includes('rel="canonical" href="https://gym.thelaunchera.com/workout/"') && workout.includes('property="og:url" content="https://gym.thelaunchera.com/workout/"'), "Workout SEO metadata must identify its standalone route, not the marketing landing page");
assert(workoutApp.includes("const KEY = 'self-love-gym-v1'"), "Workout progress must retain its existing localStorage key");
assert(workoutApp.includes("new URL('/apps/self-love-gym/'"), "Coach Desk OAuth callbacks must return to the standalone Coach Desk route");
for (const asset of ["greeting-3d.webp","icon.svg","icon-192.png","icon-512.png","assets/moves/ankle-circle.webp","assets/moves/breathing.webp","assets/moves/calf-raise.webp","assets/moves/chair-stand.webp","assets/moves/heel-tap-clean.webp","assets/moves/hip-hinge.webp","assets/moves/knee-lift.webp","assets/moves/march.webp","assets/moves/reach-pull-clean.webp","assets/moves/shoulder-roll.webp","assets/moves/side-reach.webp","assets/moves/side-step.webp","assets/moves/slow-walk-clean.webp","assets/moves/step-touch-clean.webp","assets/moves/torso-turn.webp","assets/moves/wall-pushup.webp"]) {
  assert(existsSync("public/workout/"+asset), "Workout PWA asset is missing: "+asset);
  assert(workoutWorker.includes(`'./${asset}'`), `Workout offline cache is missing: ${asset}`);
}
assert(!/vendor\/supabase\.js/.test(workoutWorker), "Workout offline cache must not include the legacy SDK");
assert(eating.includes("../shared/slg-free-app-auth.js?v=18"), "Better Eating must load the full-name enabled shared auth gate");
assert(eating.includes('data-app-id="better-eating"'), "Better Eating must retain its own app ID");
assert(!eating.includes("localhost:3000"), "Better Eating must not contain a localhost auth destination");
assert(auth.includes('pattern="[0-9]{6,8}" maxlength="8" minlength="6"') && auth.includes("if(!/^\\d{6,8}$/.test(token))"), "Shared auth UI must accept six-to-eight digit codes");
assert(authFunction.includes("/^\\d{6,8}$/") && authFunction.includes("providerFailure?502:422"), "OTP backend must accept Supabase code lengths and classify email-provider failures as upstream errors");
assert(supabaseConfig.includes("[functions.slg-app-email-worker]") && /\[functions\.slg-app-email-worker\][\s\S]*?verify_jwt\s*=\s*false/.test(supabaseConfig), "Scheduled email worker must use its own token guard, not the Supabase JWT gateway");
assert(emailWorker.includes('x-slg-app-email-token') && emailWorker.includes("slg_verify_app_email_worker_token"), "Scheduled email worker must validate its private token internally");
assert(emailWorker.includes('const better=event.app_id==="better-eating"'), "Welcome email renderer must define the Better Eating brand branch in its own scope");
assert(emailWorker.includes('const accent=better?"#35634b":"#9b365b"') && emailWorker.includes("slg_app_email_preferences") && emailWorker.includes("marketing_consent"), "Free-app emails must keep app-specific branding and consent preferences");
assert(auth.includes("state.returning=true") && auth.includes("!fullName&&!state.returning"), "Returning users must be able to request a code without re-entering a name");
assert(auth.includes("slg-auth-visual"), "Free-app sign-in must render its photo-led visual");
assert(auth.includes('id="slg-auth-name"') && auth.includes('autocomplete="name"'), "Both free-app login pages must collect a full name");
assert(auth.includes("auth.updateUser({data:{full_name:profileName}})"), "Free-app sign-in must persist the submitted name in the authenticated account profile");
assert(auth.includes('id="slg-account-name"') && auth.includes("slg-save-name"), "The signed-in account panel must allow the name to be edited and saved");
assert(auth.includes("function showToast(message,kind=\"success\")"), "Free-app auth must show accessible popup confirmations");
assert(auth.includes("aria-live"), "Popup confirmations must be announced to assistive technology");
assert(auth.includes("showToast(msg.textContent,\"success\")"), "Successful code requests must show a confirmation banner");
assert(auth.includes("showToast(msg.textContent,\"error\")"), "Failed code requests and invalid codes must show an error banner");
assert(auth.includes("showToast(t(\"verified\"),\"success\")"), "Successful OTP verification must show a confirmation banner");
assert(auth.includes('id="slg-auth-resend"'), "The code step must provide a resend action");
assert(auth.includes("async function resendCode()"), "Resending must reuse the same app-specific OTP flow");
assert(auth.includes("q(\"slg-auth-resend\").disabled=state.busy||state.cooldownUntil>Date.now()"), "Resend must respect the active cooldown");
assert(auth.includes("Tu correo quedó verificado."), "OTP confirmation must be localized in Spanish");
assert(auth.includes("photo-1517836357463-d25dfeac3438"), "Workout must use its own fitness photo");
assert(auth.includes("photo-1490645935967-10de6ba17061"), "Better Eating must use its own food photo");
assert(auth.includes('data-app-id="self-love-gym-free"') && auth.includes('data-app-id="better-eating"'), "Both app-specific visual themes must remain isolated");

const account = readFileSync("public/eating/account.html", "utf8");
const accountScript = new Script(account.slice(account.indexOf("<script>(()=>") + 8, account.lastIndexOf("</script>")), {filename:"better-eating-account.js"});
let accountTarget;
accountScript.runInNewContext({location:{replace:target=>{accountTarget=target},search:"?followups=1&token=untrusted",hash:"#access_token=untrusted"}});
assert.equal(accountTarget,"/eating/?account=1","Legacy account route must retain the destination without forwarding token or consent");
assert(account.includes('href="/eating/?account=1"') && account.includes('name="referrer" content="no-referrer"'),"Provide a safe fallback account link");
assert(!/supabase\.co|signInWithOtp|verifyOtp|first_login|set_email_preferences/.test(account),"Legacy account route must not perform a second authentication or consent write");
assert(auth.includes('USE_NEON&&APP_ID==="better-eating"&&new URLSearchParams(location.search).get("account")==="1"')&&auth.includes('url.searchParams.delete("account")'),"Only verified Better Eating sessions may open the shared account panel");
console.log("Free-app auth QA passed: shared OTP endpoint, rate-limit cooldowns, migrated Workout PWA, Better Eating identity and account OTP flow, and JavaScript syntax.");

const reminderScript=readFileSync("public/shared/slg-free-notifications.js","utf8");
new Script(reminderScript,{filename:"slg-free-notifications.js"});
for(const page of [workout,eating])assert(page.includes("../shared/slg-free-notifications.js?v=3"),"Both free apps must load notification center");
assert(workoutWorker.includes("../shared/slg-free-notifications.js?v=3"),"Workout caches reminder center offline");

for (const page of [workout,eating]) assert(page.includes('id="slg-startup"'), "Free apps must have a branded initial loading screen");
assert(workout.includes('<img src="/self-love-gym/favicon-heart.svg?v=3"'), "Workout loader must use its own brand heart");
assert(eating.includes('<img src="/self-love-gym/photos/eating-icon-2026.jpeg?v=2"') && eating.includes('<strong>BETTER EATING</strong>'), "Better Eating loader must use its own favicon and name");
assert(auth.includes('id="slg-auth-overlay" hidden') && auth.includes('restoring:true') && auth.includes('function finishRestore()'), "Login must stay hidden until authentication restoration completes");

 
// Execute the shared Neon client in fresh browser-like contexts, with a
// simulated provider cookie. No network, real OTP, or persisted bearer token.
{
 const provider={signedIn:false,otpRequests:0,signouts:0,fail:false,malformed:false};
 const user={id:"fixture-user",email:"fixture@example.invalid",emailVerified:true,name:"Fixture"};
 const mockFetch=async(url,options)=>{
  assert.equal(options.credentials,"include","Auth must use provider session cookies");
  const route=new URL(url).pathname.replace("/neondb/auth","");
  if(provider.fail)throw Error("Temporary connection failure");
  const json=(body,headers={})=>new Response(JSON.stringify(body),{status:200,headers});
  if(route==="/get-session")return provider.malformed?json({unexpected:true}):provider.signedIn?json({user,session:{userId:user.id,expiresAt:new Date(Date.now()+3600000).toISOString()}},{"set-auth-jwt":"fixture.jwt.token"}):new Response(JSON.stringify({error:"Unauthorized"}),{status:401});
  if(route==="/email-otp/send-verification-otp"){provider.otpRequests++;return json({ok:true});}
  if(route==="/sign-in/email-otp"){assert.equal(JSON.parse(options.body).otp,"123456");provider.signedIn=true;return json({ok:true});}
  if(route==="/sign-out"){provider.signouts++;provider.signedIn=false;return json({ok:true});}
  throw Error("Unexpected simulated auth request: "+route);
 };
 const freshClient=()=>{
  const window={};
  new Script(neonClient).runInNewContext({window,fetch:mockFetch,URL,AbortSignal,Date,Number,Set,Object});
  return window.SLGNeonFreeApp.createClient("https://gym.thelaunchera.com/");
 };
 const first=freshClient();
 assert.equal((await first.auth.getSession()).data.session,null);
 await first.auth.sendOtp(user.email);
 await first.auth.verifyOtp({email:user.email,token:"123456"});
 for(const app of ["Workout","Better Eating","Workout reopened","Better Eating reopened"]){
  const reopened=freshClient();
  assert.equal((await reopened.auth.getSession()).data.session.user.id,user.id,app+" must restore provider session");
  assert.equal(provider.otpRequests,1,app+" must not trigger another OTP");
 }
 provider.malformed=true;
 await assert.rejects(freshClient().auth.getSession(),/Invalid Neon session response/);
 assert.equal(provider.otpRequests,1,"Malformed response must not request OTP");
 provider.malformed=false;
 provider.fail=true;
 await assert.rejects(freshClient().auth.getSession(),/Temporary connection failure/);
 assert.equal(provider.otpRequests,1,"Temporary outage must not request OTP");
 provider.fail=false;
 assert.equal((await freshClient().auth.getSession()).data.session.user.id,user.id);
 await freshClient().auth.signOut();
 assert.equal(provider.signouts,1);
 assert.equal((await freshClient().auth.getSession()).data.session,null,"Logout invalidates provider session");
 assert.equal(provider.otpRequests,1);
 assert(auth.includes("const existing=await state.client.auth.getSession()")&&auth.indexOf("const existing=await state.client.auth.getSession()")<auth.indexOf("await state.client.auth.sendOtp(email)"),"Shared gate must check existing session before sending OTP");
 console.log("Workout / Better Eating simulated session persistence, recovery, explicit logout and OTP count QA passed.");
}
const coachApp=readFileSync("src/App.tsx","utf8");
assert(coachApp.includes("if(neonLoginEnabled&&!missingSession)setNeonRestoreBlocked(true)")&&coachApp.includes("if(neonRestoreBlocked){await restore();return;}")&&coachApp.includes("const existing=await neonCoachAuth.getUser();if(existing){await restore();return;}"),"Coach Desk must retry verified session before requesting new OTP");
console.log("Coach Desk restore-before-OTP source contract verified (runtime browser test still required).");


 // Exercise the existing public bearer-link page without a real network or account.
 {
  const page=readFileSync("public/email-preferences/index.html","utf8");
  assert(page.includes('data-email-preferences-provider="neon"'),"Historical links must use Neon");
  assert(!/supabase\.co|sb_publishable_|apikey/i.test(page),"No legacy backend dependency in public preferences page");
  assert(page.includes('name="referrer" content="no-referrer"'));
  const source=page.match(/<script>([\s\S]*?)<\/script>/)[1];
  const token="00000000-0000-4000-8000-000000000000";
  async function simulate(provider,search,reply,language="en"){
   const requests=[],elements={title:{},description:{},unsubscribe:{addEventListener(_,fn){this.click=fn;}},message:{}};
   const document={documentElement:{dataset:{emailPreferencesProvider:provider}},getElementById:id=>elements[id]};
   new Script(source).runInNewContext({document,navigator:{language},location:{search},URLSearchParams,fetch:async(url,options)=>{requests.push({url,options});return reply();}});
   assert.equal(requests.length,0,"Opening a link must not revoke consent");
   if(elements.unsubscribe.click)await elements.unsubscribe.click();
   return {requests,elements};
  }
  const ok=()=>({ok:true,status:200,json:async()=>({ok:true})});
  const neon=await simulate("neon","?token="+token+"&provider=legacy",ok,"es");
  assert.equal(neon.requests.length,1);
  assert.equal(neon.requests[0].url,"https://slg-api.thelaunchera.workers.dev/apps/email/unsubscribe");
  assert.equal(neon.requests[0].options.headers.apikey,undefined);
  assert.equal(neon.requests[0].options.referrerPolicy,"no-referrer");
  assert.equal(neon.requests[0].options.redirect,"error");
  assert.equal(JSON.parse(neon.requests[0].options.body).token,token);
  assert.equal(neon.elements.unsubscribe.hidden,true);
  for(const reply of [()=>({ok:false,status:503,json:async()=>({error:"disabled"})}),()=>({ok:true,status:200,json:async()=>({})}),()=>{throw Error("ambiguous");}]){
   const failed=await simulate("neon","?token="+token,reply);
   assert.equal(failed.requests.length,1,"No automatic retry against legacy");
   assert.equal(failed.elements.unsubscribe.disabled,false);
   assert.notEqual(failed.elements.unsubscribe.hidden,true);
  }
  for(const [provider,search] of [["unknown","?token="+token],["neon","?token=invalid"],["legacy","?token="+token],["neon",""]]){
   const invalid=await simulate(provider,search,ok);
   assert.equal(invalid.requests.length,0);assert.equal(invalid.elements.unsubscribe.disabled,true);
  }
  console.log("Email preference page provider isolation, explicit revocation and failure handling QA passed.");
 }

// Analytics migration: prevent old public SDK credentials or ingestion endpoints from returning.
const analyticsSource=readFileSync("public/self-love-gym/analytics.js","utf8");
new Script(analyticsSource,{filename:"analytics.js"});
assert(analyticsSource.includes("https://slg-api.thelaunchera.workers.dev/analytics/events")&&!/supabase\.co|sb_publishable_|apikey/.test(analyticsSource),"Analytics must send only to the existing Gym Worker");
for(const page of [workout,eating,readFileSync("public/self-love-gym/index.html","utf8")])assert(page.includes("analytics.js?v=20261214-neon"),"Public Gym pages must load the new Analytics version");

// Mini Planner uses its existing protected issuer, never a duplicate Gym email delivery.
{
 const landing=readFileSync("public/self-love-gym/index.html","utf8");
 const link=landing.match(/<a\b[^>]*id="slg-mini-planner-link"[^>]*>/g)||[];
 assert.equal(link.length,1);
 assert(link[0].includes('href="https://thelaunchera.com/pop-and-peel/planners/mini/?lang=en"'));
 assert(!/target=|download=/.test(link[0]));
 assert(landing.includes('plannerLink.href="https://thelaunchera.com/pop-and-peel/planners/mini/?lang="+(v==="es"?"es":"en")'));
 assert(!landing.includes('freebie_key:"mini_planner"'));
}

// Public inquiry intake is now handled exclusively by the certified production Worker.
{
 const landing=readFileSync("public/self-love-gym/index.html","utf8");
 assert(!landing.includes("/functions/v1/slg-studio-inquiry"));
 assert(landing.includes('fetch("https://slg-api.thelaunchera.workers.dev/inquiries"'));
}

// Run the actual Workout view persistence functions using a synthetic clock and store.
{
 const start=workoutApp.indexOf("  const viewKey=KEY+'-resume-view';"),end=workoutApp.indexOf("  recoverView();",start);
 assert(start>=0&&end>start,"Workout view persistence helpers must exist");
 const now=1_000_000_000,values=new Map(),state={page:"plan"};
 const fixture={KEY:"fixture",state,Date:{now:()=>now},localStorage:{getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)}};
 const functions=new Script(workoutApp.slice(start,end)+"\n;({rememberView,recoverView})").runInNewContext(fixture);
 functions.rememberView();state.page="home";functions.recoverView();assert.equal(state.page,"plan");
 values.set("fixture-resume-view",JSON.stringify({page:"progress",at:now-3599000}));functions.recoverView();assert.equal(state.page,"progress");
 for(const saved of [{page:"settings",at:now-3600000},{page:"invalid",at:now},{page:"plan",at:now+1}]){values.set("fixture-resume-view",JSON.stringify(saved));functions.recoverView();assert.equal(state.page,"home");}
 assert(workoutApp.includes("visibilitychange',rememberView")&&!workoutApp.includes("else{recoverView();render();}"),"Returning to a live Workout tab must not rerender or reset its current screen");
 assert(workoutApp.includes("state.page=page;persist();rememberView();"),"Record navigation immediately, not just on browser exit");
 assert(workoutWorker.includes("./app.js?v=19"),"Installed Workout must cache the updated app");
}

 // Access checks reuse verified state briefly; concurrent checks coalesce, writes never retry.
 {
  let now=Date.now(),sessions=0,access=0,writes=0,rejectAccess=false,rejectWrite=false,signedIn=true;
  const user={id:"fixture-user",email:"fixture@example.invalid",emailVerified:true,name:"Fixture"};
  class Clock extends Date{static now(){return now}}
  const json=(body,status=200,headers={})=>new Response(JSON.stringify(body),{status,headers});
  const mock=async(url,options)=>{
   const path=new URL(url).pathname;
   if(path.endsWith("/get-session")){sessions++;return signedIn?json({user,session:{userId:user.id,expiresAt:new Date(now+3600000).toISOString()}},200,{"set-auth-jwt":"fixture.jwt.token"}):json({},401)}
   if(path==="/apps/access"){access++;if(rejectAccess){rejectAccess=false;return json({},401)}return json({ok:true,allowed:true})}
   if(path==="/apps/preferences"){writes++;return rejectWrite?json({},401):json({ok:true})}
   if(path.endsWith("/sign-out")){signedIn=false;return json({ok:true})}
   throw Error("Unexpected request "+path);
  };
  const window={};new Script(neonClient).runInNewContext({window,fetch:mock,URL,AbortSignal,Date:Clock,Number,Set,Object,Math});
  const client=window.SLGNeonFreeApp.createClient("https://gym.thelaunchera.com/");
  await Promise.all([client.auth.getSession(),client.auth.getSession()]);assert.equal(sessions,1);
  await client.callWorker("/apps/access",{appId:"better-eating"});assert.equal(sessions,1);
  now+=5001;await client.callWorker("/apps/access",{appId:"better-eating"});assert.equal(sessions,2);
  rejectAccess=true;await client.callWorker("/apps/access",{appId:"better-eating"});assert.equal(sessions,3);assert.equal(access,4);
  rejectWrite=true;await assert.rejects(client.callWorker("/apps/preferences",{action:"register"}));assert.equal(writes,1);assert.equal(sessions,4);
  await client.auth.signOut();await assert.rejects(client.callWorker("/apps/access",{}),/Sign in required/);assert.equal(access,4);
  console.log("Coalesced session reads, five-second access reuse, safe 401 retry and no write retry QA passed.");
 }

{
 const source=readFileSync("public/shared/slg-progress-sync.js","utf8");
 const win={addEventListener(){}},doc={addEventListener(){}};
 new Script(source).runInNewContext({window:win,document:doc});
 const decide=win.SLGProgressSync.decide;
 const base={localHash:"a",cloudHash:"a",baseHash:"a",revision:2,remoteRevision:2,empty:false};
 assert.equal(decide(base),"ack");
 assert.equal(decide({...base,localHash:"b"}),"push");
 assert.equal(decide({...base,cloudHash:"b",remoteRevision:3}),"pull");
 assert.equal(decide({...base,localHash:"b",cloudHash:"c",remoteRevision:3}),"conflict");
 assert.equal(decide({...base,baseHash:null,localHash:"b",empty:true}),"pull");
 assert.equal(decide({...base,baseHash:null,localHash:"b"}),"conflict");
 assert.equal(decide({...base,remoteRevision:0}),"conflict");
 assert.equal(decide({...base,remoteRevision:0,revision:0}),"push");
 assert(source.includes("expectedRevision:remote.revision")&&source.includes("status===409")&&source.includes("saved.owner!==owner"),"Must protect revision and account boundaries");
 assert(workout.includes("slg-progress-sync.js?v=2")&&eating.includes("slg-progress-sync.js?v=2")&&workoutWorker.includes("slg-progress-sync.js?v=2"),"Sync client must be versioned and cached");
}

{
 const source=readFileSync("public/shared/slg-progress-sync.js","utf8");
 const handlers={},win={addEventListener(type,fn){handlers[type]=fn}},doc={addEventListener(){},documentElement:{lang:"en"}};
 const storage=new Map(),localStorage={getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)};
 new Script(source).runInNewContext({window:win,document:doc,localStorage,clearTimeout(){},setTimeout(){return 1}});
 const sync=win.SLGProgressSync;
 sync.connect("better-eating","owner-a",{callWorker(){throw Error("Must not call network")}});
 handlers.storage({key:"better-eating-planner-v1"});
 // A different local tab invalidates the in-memory snapshot; even an enabled account must reload.
 assert(source.includes('event.key===progressKey')&&source.includes('ctx.blocked=true;clear();setStatus("otherTab")'));
 assert(source.includes('else schedule(30000,"dirty")'),"Foreground return must reschedule pending local edits");
}

{
 const source=readFileSync("public/shared/slg-free-notifications.js","utf8");
 const a=source.indexOf("let reminderTimer=null;"),b=source.indexOf("document.addEventListener('visibilitychange',startReminderClock);",a);
 assert(a>=0&&b>a);
 let refreshes=0,id=0,cleared=0;const pending=new Map(),doc={hidden:false};
 const clock=new Script(source.slice(a,b)+"\n;({startReminderClock,stopReminderClock})").runInNewContext({document:doc,Date:{now:()=>120001},refresh(){refreshes++},setTimeout(fn,ms){assert(ms>=0&&ms<=60050);pending.set(++id,fn);return id},clearTimeout(i){cleared++;pending.delete(i)}});
 clock.startReminderClock();assert.equal(refreshes,1);assert.equal(pending.size,1);
 clock.startReminderClock();assert.equal(pending.size,1);assert.equal(cleared,1);
 doc.hidden=true;clock.startReminderClock();assert.equal(pending.size,0);assert.equal(refreshes,2);
 doc.hidden=false;clock.startReminderClock();assert.equal(pending.size,1);assert.equal(refreshes,3);
 clock.stopReminderClock();assert.equal(pending.size,0);
 assert(!source.includes("setInterval(refresh,10000)")&&source.includes("if(document.hidden)return;restoreSeen()"),"No hidden reminder timer or hidden refresh");
 assert(source.includes("rememberSeen()")&&source.includes("key+'-seen'"),"Remember today's shown reminder locally");
 assert(workout.includes("slg-free-notifications.js?v=3")&&eating.includes("slg-free-notifications.js?v=3")&&workoutWorker.includes("slg-free-notifications.js?v=3"));
}
