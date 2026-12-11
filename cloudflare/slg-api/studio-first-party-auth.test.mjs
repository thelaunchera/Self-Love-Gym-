import {test} from "node:test";
import assert from "node:assert/strict";
import {handleStudioFirstPartyAuth,handleCoachFirstPartyAuth} from "./studio-first-party-auth.mjs";
const gym="https://gym.thelaunchera.com",auth="https://ep-soft-rice-beei6dq0.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth";
const env={ENABLE_STUDIO_FIRST_PARTY_AUTH:"true",NEON_AUTH_URL:auth};
const email="owner@example.invalid",token="synthetic.signed%3D",local="__Secure-slg-studio-session",up="__Secure-neon-auth.session_token";
const id="11111111-1111-4111-8111-111111111111";
function request(path,{method="GET",origin=gym,site="same-origin",header="1",cookie="",body,host=gym}={}){
 return new Request(host+"/studio-auth"+path,{method,headers:{Origin:origin,"Sec-Fetch-Site":site,"X-SLG-Studio-Auth":header,Cookie:cookie,"Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
test("same-domain OTP, safe cookie transport, session restoration and logout without real network",async()=>{
 const calls=[];
 const io={isOwnerEmail:async e=>e===email,fetcher:async(url,opts)=>{
  calls.push({url,opts});assert(url.startsWith(auth+"/"));assert.equal(opts.headers.get("Origin"),gym);assert.equal(opts.redirect,"manual");
  if(url.endsWith("/email-otp/send-verification-otp"))return Response.json({success:true});
  if(url.endsWith("/sign-in/email-otp"))return Response.json({token:"must-not-leak"},{headers:{"Set-Cookie":up+"="+token+"; Domain=neon.tech; Path=/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=604800"}});
  assert.equal(opts.headers.get("Cookie"),up+"="+token);
  if(url.endsWith("/sign-out"))return Response.json({success:true});
  return Response.json({user:{id,email,emailVerified:true},session:{userId:id,expiresAt:new Date(Date.now()+60000).toISOString(),token:"must-not-leak"}},{headers:{"set-auth-jwt":"abc.def.ghi"}});
 }};
 const call=(req,e=env)=>handleStudioFirstPartyAuth(req,e,io);
 assert.equal((await call(request("/get-session"))).status,200);assert.equal(calls.length,0);
 assert.equal((await call(request("/get-session",{host:"https://slg-api.thelaunchera.workers.dev"}))).status,404);
 assert.equal((await call(request("/get-session"),{...env,ENABLE_STUDIO_FIRST_PARTY_AUTH:"false"})).status,404);
 assert.equal((await call(request("/get-session",{origin:"https://thelaunchera.com",site:"same-site"}))).status,403);
 assert.equal((await call(request("/get-session",{header:""}))).status,403);
 assert.equal((await call(request("/sign-up/email",{method:"POST",body:{}}))).status,404);
 assert.equal(calls.length,0);
 const send=(e)=>request("/email-otp/send-verification-otp",{method:"POST",body:{email:e,type:"sign-in"}});
 assert.equal((await call(send("other@example.invalid"))).status,200);assert.equal(calls.length,0);
 assert.equal((await call(send(email))).status,200);
 const signed=await call(request("/sign-in/email-otp",{method:"POST",body:{email,otp:"123456"}}));
 assert.equal(signed.status,200);assert.deepEqual(await signed.json(),{ok:true});
 const cookie=signed.headers.get("Set-Cookie");
 assert(cookie.startsWith(local+"="+token+";"));assert.match(cookie,/Path=\/studio-auth\/; HttpOnly; Secure; SameSite=Lax/);assert(!/Domain=|Partitioned|SameSite=None/i.test(cookie));
 const existing=await call(request("/get-session",{cookie:local+"="+token+"; unrelated=secret"}));
 assert.equal(existing.status,200);assert.equal(existing.headers.get("set-auth-jwt"),"abc.def.ghi");
 assert(!JSON.stringify(await existing.json()).includes("must-not-leak"));
 const logout=await call(request("/sign-out",{method:"POST",body:{},cookie:local+"="+token}));
 assert.equal(logout.status,200);assert.match(logout.headers.get("Set-Cookie"),/Max-Age=0/);
 assert.equal(calls.length,4);
});

test("never follow upstream redirects or forward cookies to another origin",async()=>{
 const req=request("/get-session",{cookie:local+"="+token});
 let calls=0;
 const result=await handleStudioFirstPartyAuth(req,env,{isOwnerEmail:async()=>false,fetcher:async(url,opts)=>{
  calls++;assert.equal(url,auth+"/get-session");assert.equal(opts.redirect,"manual");
  return new Response(null,{status:302,headers:{Location:"https://invalid.example/","Set-Cookie":up+"=must-not-leak"}});
 }});
 assert.equal(calls,1);assert.equal(result.status,503);assert.equal(result.headers.get("Set-Cookie"),null);assert.equal(result.headers.get("Location"),null);
});

test("Coach Desk first-party cookie remains separate from Studio and supports restore/logout",async()=>{
 const coach="__Secure-slg-coach-session",calls=[],ce={...env,ENABLE_COACH_FIRST_PARTY_AUTH:"true",SLG_APP_AUTH_RUNTIME:"production"};
 const req=(path,{method="GET",cookie="",body,header="1",site="same-origin"}={})=>new Request(gym+"/studio-auth/coach"+path,{method,headers:{Origin:gym,"Sec-Fetch-Site":site,"X-SLG-Coach-Auth":header,Cookie:cookie,"Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const io={isCoachEmail:async e=>e===email,fetcher:async(url,opts)=>{
  calls.push({url,opts});
  if(url.endsWith("/email-otp/send-verification-otp"))return Response.json({success:true});
  if(url.endsWith("/sign-in/email-otp"))return Response.json({token:"secret"},{headers:{"Set-Cookie":up+"="+token+"; Domain=neon.tech; Path=/; Secure; HttpOnly; Max-Age=604800"}});
  assert.equal(opts.headers.get("Cookie"),up+"="+token);
  if(url.endsWith("/sign-out"))return Response.json({success:true});
  return Response.json({user:{id,email,emailVerified:true,name:"Synthetic coach"},session:{userId:id,expiresAt:new Date(Date.now()+60000).toISOString(),token:"secret"}},{headers:{"set-auth-jwt":"abc.def.ghi"}});
 }};
 const call=(r,e=ce)=>handleCoachFirstPartyAuth(r,e,io);
 assert.equal((await call(req("/get-session",{cookie:local+"="+token}))).status,200);assert.equal(calls.length,0);
 assert.equal((await call(req("/get-session"),{...ce,ENABLE_COACH_FIRST_PARTY_AUTH:"false"})).status,404);
 assert.equal((await call(req("/get-session",{header:""}))).status,403);
 assert.equal((await call(req("/get-session",{site:"cross-site"}))).status,403);
 assert.equal((await call(req("/email-otp/send-verification-otp",{method:"POST",body:{email:"other@example.invalid",type:"sign-in"}}))).status,200);assert.equal(calls.length,0);
 assert.equal((await call(req("/sign-in/email-otp",{method:"POST",body:{email:"other@example.invalid",otp:"123456"}}))).status,401);
 const result=await call(req("/sign-in/email-otp",{method:"POST",body:{email,otp:"123456"}}));
 assert.equal(result.status,200);assert.deepEqual(await result.json(),{ok:true});assert.match(result.headers.get("Set-Cookie"),/^__Secure-slg-coach-session=.*Path=\/studio-auth\/coach\/; HttpOnly; Secure; SameSite=Lax/);
 const restore=await call(req("/get-session",{cookie:local+"=ignored; "+coach+"="+token}));
 assert.equal(restore.status,200);assert.equal(restore.headers.get("set-auth-jwt"),"abc.def.ghi");
 const identity=await restore.json();assert.equal(identity.user.name,"Synthetic coach");assert.equal(identity.session.userId,id);assert.equal(identity.session.token,undefined);
 const out=await call(req("/sign-out",{method:"POST",cookie:coach+"="+token,body:{}}));
 assert.match(out.headers.get("Set-Cookie"),/^__Secure-slg-coach-session=.*Max-Age=0/);
 assert.equal(calls.length,3);
});
