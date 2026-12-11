// Same-origin transport for the private Gym Studio. Opt-in only; never a general Auth proxy.
const GYM="https://gym.thelaunchera.com";
const AUTH="https://ep-soft-rice-beei6dq0.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth";
const STUDIO=Object.freeze({prefix:"/studio-auth",local:"__Secure-slg-studio-session",flag:"ENABLE_STUDIO_FIRST_PARTY_AUTH",header:"X-SLG-Studio-Auth"});
const COACH=Object.freeze({prefix:"/studio-auth/coach",local:"__Secure-slg-coach-session",flag:"ENABLE_COACH_FIRST_PARTY_AUTH",header:"X-SLG-Coach-Auth"});
const UPSTREAM="__Secure-neon-auth.session_token";
const routes=new Map([["/get-session","GET"],["/email-otp/send-verification-otp","POST"],["/sign-in/email-otp","POST"],["/sign-out","POST"]]);
const cookieValue=/^[\x21-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]{1,4096}$/;
const baseHeaders={"Cache-Control":"no-store, private","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Vary":"Cookie"};
function reply(data,status=200,headers=new Headers(baseHeaders)){return Response.json(data,{status,headers})}
function readCookie(req,LOCAL){
 const found=(req.headers.get("Cookie")||"").split(";").map(s=>s.trim()).filter(s=>s.startsWith(LOCAL+"="));
 if(found.length>1)throw Error("Duplicate session");
 if(!found.length)return null;
 const value=found[0].slice(LOCAL.length+1);
 if(!cookieValue.test(value))throw Error("Invalid session");
 return value;
}
function setCookieLines(headers){
 if(typeof headers.getSetCookie==="function")return headers.getSetCookie();
 if(typeof headers.getAll==="function")return headers.getAll("Set-Cookie");
 if(headers.has("Set-Cookie"))throw Error("Cookie parser unavailable");
 return [];
}
function localCookie(line,scope){
 const LOCAL=scope.local;
 const [pair,...attrs]=line.split(";").map(v=>v.trim());
 if(!pair.startsWith(UPSTREAM+"="))return null;
 const value=pair.slice(UPSTREAM.length+1);
 if(value&&!cookieValue.test(value))throw Error("Invalid upstream cookie");
 const max=attrs.find(a=>/^max-age=-?\d+$/i.test(a));
 const expires=attrs.find(a=>/^expires=/i.test(a));
 const age=max?Number(max.split("=")[1]):null;
 const date=expires?Date.parse(expires.slice(8)):NaN;
 const clear=!value||age!==null&&age<=0||Number.isFinite(date)&&date<=Date.now();
 const lifetime=clear?"; Max-Age=0":age!==null&&Number.isFinite(age)?"; Max-Age="+Math.min(age,604800):Number.isFinite(date)?"; Expires="+new Date(Math.min(date,Date.now()+604800000)).toUTCString():"";
 return LOCAL+"="+(clear?"":value)+"; Path="+scope.prefix+"/; HttpOnly; Secure; SameSite=Lax"+lifetime;
}
export function handleStudioFirstPartyAuth(req,env,{isOwnerEmail,fetcher=fetch}){
 return handleFirstPartyAuth(req,env,{eligibleEmail:isOwnerEmail,fetcher},STUDIO);
}
export function handleCoachFirstPartyAuth(req,env,{isCoachEmail,fetcher=fetch}){
 return handleFirstPartyAuth(req,env,{eligibleEmail:isCoachEmail,fetcher},COACH);
}
async function handleFirstPartyAuth(req,env,{eligibleEmail,fetcher},scope){
 const LOCAL=scope.local;
 const target=new URL(req.url),path=target.pathname.slice(scope.prefix.length);
 const clearCookie=()=>LOCAL+"=; Path="+scope.prefix+"/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
 if(target.origin!==GYM||target.search||target.hash||env[scope.flag]!=="true"||env.SLG_APP_AUTH_RUNTIME==="staging"||env.STAGING_DATABASE_URL||env.NEON_AUTH_URL?.replace(/\/$/,"")!==AUTH)return reply({error:"Not found"},404);
 // No CORS headers or cross-site OPTIONS. A same-origin custom header is
 // mandatory even for GET; normal HTML forms cannot call these endpoints.
 const origin=req.headers.get("Origin"),site=req.headers.get("Sec-Fetch-Site");
 if(req.headers.get(scope.header)!=="1"||(origin&&origin!==GYM)||(site&&site!=="same-origin")||(req.method==="POST"&&origin!==GYM))return reply({error:"Forbidden"},403);
 if(!routes.has(path))return reply({error:"Not found"},404);
 if(routes.get(path)!==req.method)return reply({error:"Method not allowed"},405);
 try{
  const cookie=readCookie(req,LOCAL);
  if(path==="/get-session"&&!cookie)return reply(null);
  if(path==="/sign-out"&&!cookie)return reply({ok:true});
  let body;
  if(req.method==="POST"){
   if(!/^application\/json(?:;|$)/i.test(req.headers.get("Content-Type")||""))return reply({error:"Invalid request"},415);
   const raw=await req.text();if(raw.length>2048)return reply({error:"Invalid request"},413);
   let data;try{data=JSON.parse(raw)}catch{return reply({error:"Invalid request"},400)}
   if(!data||Array.isArray(data)||typeof data!=="object")return reply({error:"Invalid request"},400);
   if(path==="/sign-out"){if(Object.keys(data).length)return reply({error:"Invalid request"},400);body="{}";}
   else{
    const email=typeof data.email==="string"?data.email.trim().toLowerCase():"";
    if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return reply({error:"Invalid request"},400);
    const send=path==="/email-otp/send-verification-otp";
    if(Object.keys(data).length!==2||(send?data.type!=="sign-in":typeof data.otp!=="string"||!/^\d{6,8}$/.test(data.otp)))return reply({error:"Invalid request"},400);
    // Only the verified administrator may initiate an OTP through this route.
    // Do not disclose whether an email belongs to the administrator.
    if(!await eligibleEmail(email))return send?reply({ok:true}):reply({error:"Authentication failed"},401);
    body=JSON.stringify(send?{email,type:"sign-in"}:{email,otp:data.otp});
   }
  }
  const headers=new Headers({Origin:GYM,Accept:"application/json"});
  if(body!==undefined)headers.set("Content-Type","application/json");
  if(cookie)headers.set("Cookie",UPSTREAM+"="+cookie);
  // Older Workers compatibility dates reject redirect:"error" before network I/O.
  // Manual mode never follows a redirect; reject all 3xx before reading headers/body.
  const upstream=await fetcher(AUTH+path,{method:req.method,headers,body,redirect:"manual",signal:AbortSignal.timeout(15000)});
  if(upstream.status>=300&&upstream.status<400)return reply({error:"Authentication unavailable"},503);
  const out=new Headers(baseHeaders);
  if(!upstream.ok){
   if(upstream.status===401&&path==="/get-session"){out.append("Set-Cookie",clearCookie());return reply(null,401,out);}
   return reply({error:upstream.status===429?"Too many requests. Try again later.":"Authentication unavailable"},upstream.status>=400&&upstream.status<500?upstream.status:503);
  }
  for(const line of setCookieLines(upstream.headers)){const value=localCookie(line,scope);if(value)out.append("Set-Cookie",value);}
  if(path==="/sign-out"){out.append("Set-Cookie",clearCookie());return reply({ok:true},200,out);}
  if(path!=="/get-session"){
   // Never return an upstream session token or cookie value in JSON.
   if(path==="/sign-in/email-otp"&&!out.has("Set-Cookie"))return reply({error:"Session cookie unavailable"},503);
   return reply({ok:true},200,out);
  }
  const data=await upstream.json();
  if(data===null||(data?.user===null&&data?.session===null)){out.append("Set-Cookie",clearCookie());return reply(null,200,out);}
  const user=data?.user,session=data?.session,jwt=upstream.headers.get("set-auth-jwt");
  if(!user?.id||user.emailVerified!==true||session?.userId!==user.id||!Number.isFinite(Date.parse(session.expiresAt))||Date.parse(session.expiresAt)<=Date.now()||typeof jwt!=="string"||jwt.length>8192||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(jwt))return reply({error:"Verified session unavailable"},503);
  out.set("set-auth-jwt",jwt);
  return reply({user:{id:user.id,email:user.email,emailVerified:true,...(scope===COACH&&typeof user.name==="string"?{name:user.name.slice(0,200)}:{})},session:{userId:session.userId,expiresAt:session.expiresAt}},200,out);
 }catch{return reply({error:"Studio authentication unavailable"},503)}
}
