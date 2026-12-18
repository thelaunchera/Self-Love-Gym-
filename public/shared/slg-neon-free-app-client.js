/* Neon Auth bridge for the existing Workout / Better Eating login interface.
 * The bearer token comes from verified Neon session state, with a short in-memory reuse window for access checks only, and
 * never stored in localStorage, sessionStorage, URLs, or analytics.
 * This module is inert until a page explicitly selects data-auth-provider="neon".
 */
(() => {
 "use strict";
 const AUTH="https://ep-soft-rice-beei6dq0.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth";
 const allowedHosts=host=>host==="gym.thelaunchera.com"||host==="slg-api.thelaunchera.workers.dev";
 async function requestAuth(path,body){
  const response=await fetch(AUTH+path,{method:body?"POST":"GET",credentials:"include",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(15000),headers:body?{"Content-Type":"application/json"}:undefined,body:body?JSON.stringify(body):undefined});
  if(!response.ok && !(path==="/get-session" && body===undefined && response.status===401)){const error=Error("Neon authentication unavailable ("+response.status+")");error.status=response.status;throw error;}
  return response;
 }
 function createClient(apiBase){
  const base=new URL(apiBase);
  if(base.protocol!=="https:"||!allowedHosts(base.hostname)||base.username||base.password||base.search||base.hash||base.pathname!=="/")throw Error("Trusted Gym API endpoint required");
  const listeners=new Set();
  const notify=(event,session)=>{for(const fn of listeners)try{fn(event,session)}catch{}};
  let generation=0,pending=null,verified=null;
  const invalidate=()=>{generation++;pending=null;verified=null;};
  async function readSession(epoch){
    const response=await requestAuth("/get-session");
    if(epoch!==generation)throw Error("Session changed; please retry");
    if(response.status===401)return {data:{session:null},error:null};
    const result=await response.json();
    if(epoch!==generation)throw Error("Session changed; please retry");
    if(result===null || (result?.user===null && result?.session===null))return {data:{session:null},error:null};
    if(!result?.user||!result?.session)throw Error("Invalid Neon session response");
    if(result.user.emailVerified!==true||result.session.userId!==result.user.id||!Number.isFinite(Date.parse(result.session.expiresAt))||Date.parse(result.session.expiresAt)<=Date.now())throw Error("Verified Neon session required");
    const token=response.headers.get("set-auth-jwt");
    if(typeof token!=="string"||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(token))throw Error("Verified session token unavailable");
    const session={access_token:token,user:{id:result.user.id,email:result.user.email,email_confirmed_at:result.user.emailVerified?result.user.createdAt||new Date().toISOString():null,user_metadata:{full_name:result.user.name||""}}};
    const now=Date.now();verified={session,at:now,until:Math.min(now+5000,Date.parse(result.session.expiresAt))};
    return {data:{session},error:null};
  }
  const auth={
   async sendOtp(email){
    const normalized=String(email||"").trim().toLowerCase();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized))throw Error("Valid email required");
    await requestAuth("/email-otp/send-verification-otp",{email:normalized,type:"sign-in"});
   },
   async getSession(){
    if(pending)return pending;
    verified=null;
    const current=readSession(generation);pending=current;
    try{return await current;}finally{if(pending===current)pending=null;}
   },
   async verifyOtp({email,token}){
    if(!/^\d{6,8}$/.test(String(token||"")))throw Error("Invalid verification code");
    invalidate();
    await requestAuth("/sign-in/email-otp",{email:String(email).trim().toLowerCase(),otp:String(token)});
    invalidate();
    const result=await auth.getSession();
    if(!result.data.session)throw Error("Sign-in session unavailable");
    notify("SIGNED_IN",result.data.session);
    return result;
   },
   async getUser(){
    const result=await auth.getSession();
    return {data:{user:result.data.session?.user||null},error:null};
   },
   async updateUser({data}){
    const name=String(data?.full_name||"").trim().replace(/\s+/g," ");
    if(!name||name.length>80)throw Error("Invalid name");
    invalidate();
    await requestAuth("/update-user",{name});
    invalidate();
    const result=await auth.getSession();
    if(!result.data.session)throw Error("Session unavailable");
    return {data:{user:result.data.session.user},error:null};
   },
   async signOut(){
    invalidate();
    try{await requestAuth("/sign-out",{});}finally{invalidate();}
    notify("SIGNED_OUT",null);
    return {error:null};
   },
   onAuthStateChange(fn){
    listeners.add(fn);
    return {data:{subscription:{unsubscribe(){listeners.delete(fn)}}}};
   }
  };
  return {
   auth,
   async callWorker(path,payload,expectedOwner){
    if(!["/apps/access","/apps/preferences","/apps/progress"].includes(path))throw Error("Unsupported operation");
    if(path==="/apps/progress"&&(typeof expectedOwner!=="string"||!expectedOwner))throw Error("Verified progress owner required");
    const accessOnly=path==="/apps/access",now=Date.now();
    const send=async session=>{
      const token=session?.access_token;if(!token||expectedOwner&&session.user.id!==expectedOwner)throw Error("Sign in required");
      return fetch(base.origin+path,{method:"POST",credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify(payload)});
    };
    const session=accessOnly&&verified&&now>=verified.at&&now<verified.until?verified.session:(await auth.getSession()).data.session;
    let response=await send(session);
    if(response.status===401){
      invalidate();
      // Retry only the read-only access check, never preference or registration writes.
      if(accessOnly){
        const fresh=(await auth.getSession()).data.session;
        if(!fresh||fresh.user.id!==session.user.id)throw Error("Sign in required");
        response=await send(fresh);
        if(response.status===401)invalidate();
      }
    }
    const data=await response.json().catch(()=>({}));
    if(!response.ok||data.ok!==true){const error=Error(data.error||"Gym account request unavailable");error.status=response.status;throw error;}
    return data;
   }
  };
 }
 Object.defineProperty(window,"SLGNeonFreeApp",{value:Object.freeze({createClient}),configurable:false});
})();
