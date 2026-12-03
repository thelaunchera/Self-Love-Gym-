import "jsr:@supabase/functions-js/edge-runtime.d.ts";
const PROJECT=Deno.env.get("SUPABASE_URL")??"",SERVICE_KEY=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")??"";
const ALLOWED=new Set(["https://gym.thelaunchera.com","https://thelaunchera.com","https://www.thelaunchera.com","https://app.thelaunchera.com"]);
const cors=(origin:string|null)=>({"Access-Control-Allow-Origin":origin&&ALLOWED.has(origin)?origin:"https://thelaunchera.com","Access-Control-Allow-Headers":"content-type, apikey, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"});
const json=(body:unknown,status=200,origin:string|null=null)=>new Response(JSON.stringify(body),{status,headers:{...cors(origin),"Content-Type":"application/json","Cache-Control":"no-store"}});
async function db(path:string,init:RequestInit={}) {
 const r=await fetch(PROJECT+"/rest/v1/"+path,{...init,headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY,"Content-Type":"application/json",...init.headers}});
 const raw=await r.text();if(!r.ok)throw new Error("Database request failed: "+r.status+" "+raw.slice(0,250));
 if(!raw)return null;try{return JSON.parse(raw)}catch{return raw}
}
const esc=(v:string)=>v.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
const validEmail=(v:string)=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)&&v.length<=180;
async function sha256(v:string){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");}
async function appFor(appId:string){
 if(!/^[a-z0-9-]{2,80}$/.test(appId))throw new Error("Invalid app.");
 const rows=await db("slg_product_settings?select=id,name,app_url,access_mode,public_status,access_requires_auth&id=eq."+encodeURIComponent(appId)+"&limit=1");
 const app=Array.isArray(rows)?rows[0]:null;
 if(!app||!["free","paid"].includes(app.access_mode)||app.public_status!=="published"||app.access_requires_auth!==true)throw new Error("This app is not available for account access.");
 if(typeof app.app_url!=="string"||!app.app_url.startsWith("https://"))throw new Error("This app has no secure sign-in return URL.");
 return app;
}
function normalizedReturnUrl(value:string) {
 const url=new URL(value);
 return url.origin.toLowerCase()+url.pathname.replace(/\/?$/,"/");
}
async function authGenerate(type:string,email:string,redirectTo:string,app:any){
 const payload:any={type,email,redirect_to:redirectTo,data:{app_id:app.id,app_name:app.name}};
 if(type==="signup")payload.password=crypto.randomUUID()+"!aA9";
 const r=await fetch(PROJECT+"/auth/v1/admin/generate_link",{method:"POST",headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY,"Content-Type":"application/json"},body:JSON.stringify(payload)});
 const raw=await r.text();let data:any={};try{data=raw?JSON.parse(raw):{}}catch{}
 if(!r.ok)throw new Error(String(data.msg||data.message||data.error_description||data.error||"Could not create a secure sign-in link."));
 if(typeof data.action_link!=="string"||!data.action_link.startsWith("https://"))throw new Error("The sign-in provider did not return a secure link.");
 const actionUrl=new URL(data.action_link),actualRedirect=String(data.redirect_to??actionUrl.searchParams.get("redirect_to")??"");
 if(!actualRedirect||normalizedReturnUrl(actualRedirect)!==normalizedReturnUrl(redirectTo))
  throw new Error("Supabase Auth returned the wrong app destination. Add this production app URL to the Supabase Auth redirect allowlist before sending sign-in links.");
 return data;
}
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("origin");
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors(origin)});
 if(req.method!=="POST")return json({error:"Method not allowed"},405,origin);
 if(origin&&!ALLOWED.has(origin))return json({error:"Origin not allowed"},403,origin);
 try{
  const body=await req.json().catch(()=>({})),appId=String(body.appId??""),email=String(body.email??"").trim().toLowerCase(),locale=body.locale==="es"?"es":"en";
  if(!validEmail(email))return json({error:locale==="es"?"Escribe un correo válido.":"Enter a valid email address."},422,origin);
  const app=await appFor(appId),emailHash=await sha256(email);
  const allowed=await db("rpc/slg_consume_app_auth_link_rate_limit",{method:"POST",body:JSON.stringify({p_app_id:appId,p_email_hash:emailHash,p_limit:3})});
  if(allowed!==true)return json({error:locale==="es"?"Has solicitado varios enlaces. Espera unos minutos e inténtalo de nuevo.":"Too many sign-in links requested. Please wait a few minutes and try again."},429,origin);
  const users=await db("rpc/slg_app_auth_user_lookup",{method:"POST",body:JSON.stringify({p_email:email})});
  const existing=Array.isArray(users)?users[0]:null;
  const type=existing?.email_confirmed_at?"magiclink":"signup";
  let link:any;
  try{link=await authGenerate(type,email,app.app_url,app);}
  catch(err){
   const message=err instanceof Error?err.message:"";
   if(type==="signup"&&/already.*(registered|exists)|user.*exists/i.test(message))link=await authGenerate("magiclink",email,app.app_url,app);
   else throw err;
  }
  const emailOtp=String(link.email_otp??"").trim();
  const verificationType=String(link.verification_type??type);
  if(!/^\d{6}$/.test(emailOtp)||!["signup","magiclink"].includes(verificationType)){ console.warn("SLG OTP format diagnostic", JSON.stringify({otpLength:emailOtp.length,otpNumeric:/^\d+$/.test(emailOtp),verificationType:["signup","magiclink","email","invite","recovery","email_change"].includes(verificationType)?verificationType:"other",hasNestedProperties:!!link.properties})); throw new Error("Supabase Auth did not return a valid six-digit email code."); }
  const refreshedUsers=await db("rpc/slg_app_auth_user_lookup",{method:"POST",body:JSON.stringify({p_email:email})});
  const refreshed=Array.isArray(refreshedUsers)?refreshedUsers[0]:null;
  const userId=String(link.user?.id??existing?.user_id??refreshed?.user_id??"");
  if(!userId)throw new Error("The sign-in link was created without an account identifier.");
  let prefsRows=await db("slg_app_email_preferences?select=unsubscribe_token,marketing_consent,followups_enabled&user_id=eq."+encodeURIComponent(userId)+"&app_id=eq."+encodeURIComponent(appId)+"&limit=1");
  let prefs=Array.isArray(prefsRows)?prefsRows[0]:null;
  if(!prefs){
   await db("slg_app_email_preferences",{method:"POST",headers:{Prefer:"return=minimal"},body:JSON.stringify({user_id:userId,app_id:appId,locale,marketing_consent:false,followups_enabled:false})});
   prefsRows=await db("slg_app_email_preferences?select=unsubscribe_token&user_id=eq."+encodeURIComponent(userId)+"&app_id=eq."+encodeURIComponent(appId)+"&limit=1");
   prefs=Array.isArray(prefsRows)?prefsRows[0]:null;
  }else{
   await db("slg_app_email_preferences?user_id=eq."+encodeURIComponent(userId)+"&app_id=eq."+encodeURIComponent(appId),{method:"PATCH",headers:{Prefer:"return=minimal"},body:JSON.stringify({locale,updated_at:new Date().toISOString()})});
  }
  const hook=await db("rpc/slg_app_email_make_webhook_url",{method:"POST",body:"{}"});
  if(typeof hook!=="string"||!hook.startsWith("https://hook.us2.make.com/"))throw new Error("The email delivery route is not configured.");
  const unsubscribeUrl=prefs?.unsubscribe_token?"https://gym.thelaunchera.com/email-preferences/?token="+encodeURIComponent(String(prefs.unsubscribe_token)):"https://gym.thelaunchera.com/email-preferences/";
  const subject=locale==="es"?"Tu código para entrar a "+app.name:"Your sign-in code for "+app.name;
  const title=locale==="es"?"Entra a tu espacio.":"Sign in to your space.";
  const intro=locale==="es"?"Escribe este código de seis dígitos en la aplicación para confirmar tu correo y entrar de forma segura. No compartas este código.":"Enter this six-digit code in the app to confirm your email and sign in securely. Do not share this code.";
  const button=locale==="es"?"ENTRAR A "+String(app.name).toUpperCase():"SIGN IN TO "+String(app.name).toUpperCase();
  const isEating=appId==="better-eating";
  const accent=isEating?"#35634b":"#9b365b",soft=isEating?"#e4eddf":"#f5dce5",page=isEating?"#f5f7f1":"#fbf8fc";
  const photo=isEating?"https://gym.thelaunchera.com/self-love-gym/photos/eating-2026.jpeg":"https://gym.thelaunchera.com/self-love-gym/photos/workouts-2026.jpeg";
  const appLabel=esc(String(app.name||"Self Love Gym"));
  const html='<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:24px 12px;background:'+page+';font-family:Arial,Helvetica,sans-serif;color:#242321"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center"><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#fff;border:1px solid #e5e9e1;border-radius:18px;overflow:hidden"><tr><td style="padding:18px 24px;background:#191919"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td><img src="https://gym.thelaunchera.com/self-love-gym/favicon-heart.svg" alt="Self Love Gym" width="38" height="38" style="display:inline-block;vertical-align:middle;border:0"><span style="padding-left:10px;vertical-align:middle;font-size:17px;font-weight:bold;letter-spacing:1px;color:#fff">SELF LOVE GYM</span></td><td align="right" style="font-size:10px;letter-spacing:1px;color:'+accent+'">YOUR FREE APP</td></tr></table></td></tr><tr><td><img src="'+photo+'" alt="'+appLabel+'" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0"></td></tr><tr><td style="padding:30px 28px 12px"><p style="margin:0 0 12px;font-size:11px;font-weight:bold;letter-spacing:1.5px;color:'+accent+'">'+appLabel.toUpperCase()+'</p><h1 style="margin:0 0 14px;font-family:Georgia,serif;font-size:29px;line-height:1.2;font-weight:normal;color:#242321">'+esc(title)+'</h1><p style="margin:0;color:#514c46;font-size:15px;line-height:1.7">'+esc(intro)+'</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0"><tr><td align="center" bgcolor="'+soft+'" style="padding:20px;border:1px solid #e2e8de;border-radius:14px"><span style="display:block;margin-bottom:9px;font-size:11px;letter-spacing:1.5px;font-weight:bold;color:'+accent+'">'+(locale==="es"?"TU CÓDIGO DE ACCESO":"YOUR SIGN-IN CODE")+'</span><strong style="font-family:Arial,Helvetica,sans-serif;font-size:36px;line-height:1.2;letter-spacing:8px;color:#242321">'+esc(emailOtp)+'</strong></td></tr></table><p style="margin:18px 0 8px;color:#77716a;font-size:12px;line-height:1.6">'+(locale==="es"?"¿Prefieres entrar con un enlace?":"Prefer to sign in with a link?")+'</p><p style="margin:0 0 24px"><a href="'+esc(link.action_link)+'" style="display:inline-block;padding:13px 20px;background:'+accent+';color:#fff;border-radius:999px;text-decoration:none;font-weight:bold;font-size:12px;letter-spacing:.4px">'+esc(button)+'</a></p><p style="margin:0;color:#77716a;font-size:12px;line-height:1.6">'+(locale==="es"?"Si no solicitaste este código, puedes ignorar este correo.":"If you didn't request this code, you can ignore this email.")+'</p></td></tr><tr><td style="border-top:1px solid #e5e9e1;padding:17px 28px;background:'+page+'"><p style="margin:0;color:#77716a;font-size:11px;line-height:1.6">'+(locale==="es"?"Administrar preferencias de correo: ":"Manage email preferences: ")+'<a href="'+esc(unsubscribeUrl)+'" style="color:'+accent+';text-decoration:underline">'+(locale==="es"?"preferencias":"preferences")+'</a></p><p style="margin:10px 0 0;color:#77716a;font-size:10px">Self Love Gym · Move with care.</p></td></tr></table></td></tr></table></body></html>';
  const textBody=title+"\\n\\n"+intro+"\\n\\n"+(locale==="es"?"Tu código de acceso de seis dígitos: ":"Your six-digit sign-in code: ")+emailOtp+"\\n\\n"+(locale==="es"?"También puedes usar este enlace: ":"You can also use this sign-in link: ")+link.action_link+"\\n\\n"+(locale==="es"?"Si no solicitaste este código, ignora este correo.":"If you didn't request this code, ignore this email.")+"\\n"+unsubscribeUrl;
  const idempotency="slg-auth-link-"+crypto.randomUUID();
  const sent=await fetch(hook,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({type:"slg_free_app_email",app_id:appId,event_type:"auth_link",event_key:idempotency,idempotency_key:idempotency,customer_email:email,email_subject:subject,email_html:html,email_text:textBody,reply_to:"hello@thelaunchera.com",unsubscribe_url:unsubscribeUrl}),signal:AbortSignal.timeout(15000)});
  const raw=await sent.text();let result:any={};try{result=raw?JSON.parse(raw):{}}catch{}
  if(!sent.ok||result.ok!==true)throw new Error("The email provider did not confirm the sign-in email.");
  return json({ok:true,verificationType,message:locale==="es"?"Te enviamos un código de seis dígitos. Escríbelo en la aplicación para continuar.":"We sent a six-digit code. Enter it in the app to continue."},200,origin);
 }catch(e){
  const message=e instanceof Error?e.message:"Could not send the sign-in link.";
  console.error("SLG free app auth-link error",message);
  const status=message.includes("Too many")?429:message.includes("not available")?403:422;
  return json({error:message},status,origin);
 }
});