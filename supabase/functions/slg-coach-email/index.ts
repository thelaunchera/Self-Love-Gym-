const PROJECT = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const APP_URL = "https://gym.thelaunchera.com/apps/self-love-gym/";
const GOOGLE_CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const GOOGLE_CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const MICROSOFT_CLIENT_ID = Deno.env.get("MICROSOFT_CLIENT_ID") ?? "";
const MICROSOFT_CLIENT_SECRET = Deno.env.get("MICROSOFT_CLIENT_SECRET") ?? "";
const TOKEN_KEY = Deno.env.get("SLG_EMAIL_TOKEN_ENCRYPTION_KEY") ?? "";
const ALLOWED = new Set(["https://gym.thelaunchera.com","https://thelaunchera.com", "https://www.thelaunchera.com", "http://localhost:5173"]);
type Provider = "google" | "microsoft";
type Account = { coach_id:string; provider:Provider; email:string; refresh_token_encrypted:string; grant_status:string };
const cors = (req:Request) => {
  const origin = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ALLOWED.has(origin) ? origin : "https://gym.thelaunchera.com", "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods":"POST, OPTIONS", "Vary":"Origin" };
};
const json = (req:Request, body:unknown, status=200) => new Response(JSON.stringify(body), { status, headers:{...cors(req),"Content-Type":"application/json","Cache-Control":"no-store"} });
const enc = (bytes:Uint8Array) => btoa(String.fromCharCode(...bytes));
const dec = (value:string) => Uint8Array.from(atob(value), c=>c.charCodeAt(0));
const b64url = (value:string|Uint8Array) => btoa(typeof value === "string" ? value : String.fromCharCode(...value)).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
const sha256 = async (value:string) => new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));
async function digest(value:string) { return [...await sha256(value)].map(x=>x.toString(16).padStart(2,"0")).join(""); }
async function encryptionKey() {
  if (!TOKEN_KEY) throw new Error("Email security is not configured. Add SLG_EMAIL_TOKEN_ENCRYPTION_KEY to Supabase secrets.");
  if (TOKEN_KEY.length < 32) throw new Error("SLG_EMAIL_TOKEN_ENCRYPTION_KEY must contain at least 32 random characters.");
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(TOKEN_KEY));
  return crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["encrypt","decrypt"]);
}
async function seal(value:string) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await encryptionKey();
  const encrypted=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(value));
  return enc(new Uint8Array([...iv,...new Uint8Array(encrypted)]));
}
async function unseal(value:string) {
  const bytes=dec(value); const iv=bytes.slice(0,12); const ciphertext=bytes.slice(12);
  const key=await encryptionKey();
  const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv},key,ciphertext);
  return new TextDecoder().decode(plain);
}
async function coach(req:Request) {
  const token=(req.headers.get("authorization")??"").replace(/^Bearer\s+/i,"");
  if(!token) throw new Error("Sign in required");
  const r=await fetch(PROJECT+"/auth/v1/user",{headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+token}});
  if(!r.ok) throw new Error("Sign in required");
  const user=await r.json();
  const approval=await fetch(PROJECT+"/rest/v1/rpc/coach_is_approved",{method:"POST",headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+token,"Content-Type":"application/json"},body:"{}"});
  if(!approval.ok || await approval.json()!==true) throw new Error("Active Coach Desk access required");
  return user;
}
async function coachRpc(token:string,name:string,args:Record<string,unknown>) {
  const r=await fetch(PROJECT+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(args)});
  const t=await r.text();
  if(!r.ok) throw new Error("Private media authorization failed: "+r.status+" "+t.slice(0,180));
  return t?JSON.parse(t):null;
}
async function db(path:string,init:RequestInit={}) {
  const r=await fetch(PROJECT+"/rest/v1/"+path,{...init,headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY,"Content-Type":"application/json",...init.headers}});
  const t=await r.text();
  if(!r.ok) throw new Error("Email data operation failed: "+r.status+" "+t.slice(0,180));
  return t?JSON.parse(t):null;
}
function providerConfig(provider:Provider) {
  if(provider==="google") {
    if(!GOOGLE_CLIENT_ID||!GOOGLE_CLIENT_SECRET) throw new Error("Google email connection is not configured yet.");
    return {clientId:GOOGLE_CLIENT_ID,clientSecret:GOOGLE_CLIENT_SECRET,authorize:"https://accounts.google.com/o/oauth2/v2/auth",token:"https://oauth2.googleapis.com/token",scopes:["openid","email","profile","https://www.googleapis.com/auth/gmail.modify","https://www.googleapis.com/auth/gmail.send"].join(" ")};
  }
  if(!MICROSOFT_CLIENT_ID||!MICROSOFT_CLIENT_SECRET) throw new Error("Outlook email connection is not configured yet.");
  return {clientId:MICROSOFT_CLIENT_ID,clientSecret:MICROSOFT_CLIENT_SECRET,authorize:"https://login.microsoftonline.com/common/oauth2/v2.0/authorize",token:"https://login.microsoftonline.com/common/oauth2/v2.0/token",scopes:["openid","profile","email","offline_access","User.Read","Mail.ReadWrite","Mail.Send"].join(" ")};
}
async function exchange(provider:Provider, params:Record<string,string>) {
  const cfg=providerConfig(provider);
  const form=new URLSearchParams({...params,client_id:cfg.clientId,client_secret:cfg.clientSecret});
  const response=await fetch(cfg.token,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:form});
  const data=await response.json();
  if(!response.ok) throw new Error(data.error_description??data.error??"Email authorization failed.");
  return data;
}
async function accessToken(account:Account) {
  try {
    const refresh=await unseal(account.refresh_token_encrypted);
    const cfg=providerConfig(account.provider);
    const data=await exchange(account.provider,{grant_type:"refresh_token",refresh_token:refresh,scope:cfg.scopes});
    const nextRefresh=data.refresh_token??refresh;
    if(nextRefresh!==refresh) await db("coach_email_accounts?coach_id=eq."+encodeURIComponent(account.coach_id),{method:"PATCH",body:JSON.stringify({refresh_token_encrypted:await seal(nextRefresh),updated_at:new Date().toISOString()})});
    return String(data.access_token);
  } catch(error) {
    const message=error instanceof Error?error.message:"";
    if(/invalid_grant|expired|revoked|reauthor/i.test(message)) {
      await db("coach_email_accounts?coach_id=eq."+encodeURIComponent(account.coach_id),{method:"PATCH",body:JSON.stringify({grant_status:"invalid",updated_at:new Date().toISOString()})});
      throw new Error("Email authorization expired. Reconnect Gmail or Outlook to continue.");
    }
    throw error;
  }
}
async function api(url:string,token:string,init:RequestInit={}) {
  const r=await fetch(url,{...init,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",...init.headers}});
  const t=await r.text(); const data=t?JSON.parse(t):null;
  if(!r.ok) throw new Error(data?.error?.message??data?.error_description??data?.message??"Email provider request failed ("+r.status+").");
  return data;
}
async function getAccount(coachId:string):Promise<Account|null> {
  const rows=await db("coach_email_accounts?coach_id=eq."+encodeURIComponent(coachId)+"&select=coach_id,provider,email,refresh_token_encrypted,grant_status&limit=1");
  return rows?.[0]??null;
}
const validId = (value:string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const validEmail = (value:string) => value.includes("@")&&value.lastIndexOf(".")>value.indexOf("@")+1&&!value.includes(" ")&&value.length<=320;
const connectionRequired = (req:Request) => json(req,{error:"Connect your email to get started",code:"EMAIL_CONNECTION_REQUIRED",requires_connection:true},409);
async function isAdmin(userId:string) {
  const rows=await db("app_admins?user_id=eq."+encodeURIComponent(userId)+"&select=user_id&limit=1");
  return Boolean(rows?.length);
}
function mimeHeader(value:string) { return "=?UTF-8?B?"+btoa(unescape(encodeURIComponent(value)))+"?="; }
function htmlEscape(value:string) { return String(value??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]!)); }
function renderYoutubeLinks(body:string,locale:string,workout=false) {
  const urls=body.match(/https:\/\/[^\s<>"']+/g)??[];
  const videos=new Map<string,string>();
  for(const raw of urls){
    try{
      const u=new URL(raw.replace(/[.,;!?)] +$/g,"").replace(/[.,;!?)]$/g,""));
      if(u.protocol!=="https:"||u.username||u.password||u.port)continue;
      const host=u.hostname.toLowerCase();
      const id=host==="youtu.be"?u.pathname.split("/")[1]:["youtube.com","www.youtube.com","m.youtube.com"].includes(host)?(u.pathname==="/watch"?u.searchParams.get("v"): /^\/(shorts|live|embed)\//.test(u.pathname)?u.pathname.split("/")[2]:null):null;
      if(id&&/^[A-Za-z0-9_-]{11}$/.test(id))videos.set(id,"https://www.youtube.com/watch?v="+id);
      if(videos.size>=5)break;
    }catch{/* ignore invalid URLs */}
  }
  const label=workout?(locale==="es"?"Ver entrenamiento completo":"Watch full workout"):(locale==="es"?"Ver video en YouTube":"Watch video on YouTube");
  if(workout)return [...videos].map(([,url])=>'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4effa;border-radius:12px;margin:20px 0"><tr><td style="padding:18px"><p style="font-weight:bold;color:#392a38;margin:0 0 14px">'+(locale==="es"?"Tu entrenamiento completo":"Your full workout")+'</p><a href="'+url+'" style="display:inline-block;background:#eabbd4;color:#392a38;padding:14px 20px;border-radius:10px;text-decoration:none;font-weight:bold">&#9654; '+label+'</a></td></tr></table>').join("");
  return [...videos].map(([id,url])=>'<div style="margin:20px 0"><a href="'+url+'"><img src="https://i.ytimg.com/vi/'+id+'/hqdefault.jpg" alt="'+label+'" width="480" style="display:block;width:100%;max-width:480px;height:auto;border:0;border-radius:10px"></a><p><a href="'+url+'" style="color:#315b9b;font-weight:bold">&#9654; '+label+'</a><br><a href="'+url+'" style="color:#315b9b;word-break:break-all">'+url+'</a></p></div>').join("");
}
function renderEmailHtml(subject:string,body:string,locale:string) {
  const paragraphs=String(body??"").split(/\n{2,}/).map(p=>'<p style="margin:0 0 16px;line-height:1.7;color:#39343a">'+htmlEscape(p).replace(/\n/g,"<br>")+'</p>').join("");
  const footer=locale==="es"?"Pequeños pasos. Progreso real.":"Small steps. Real progress.";
  return '<!doctype html><html><body style="margin:0;padding:24px 10px;background:#f7f3f1;font-family:Arial,Helvetica,sans-serif;color:#19141e"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;border-radius:18px;overflow:hidden"><tr><td style="padding:28px 34px;background:#211b24;color:#fff"><img src="https://gym.thelaunchera.com/self-love-gym/photos/self-love-gym-logo.png?v=20261204" alt="Self Love Gym" width="150" height="137" style="display:block;width:150px;max-width:100%;height:auto;border:0"><div style="font-size:11px;letter-spacing:1.5px;color:#e6d5df;margin-top:6px">COACHING · A LITTLE MORE CARE, EVERY DAY</div></td></tr><tr><td style="padding:34px"><h1 style="font-size:22px;line-height:1.3;margin:0 0 22px;color:#211b24">'+htmlEscape(subject)+'</h1>'+paragraphs+renderYoutubeLinks(body,locale)+'<div style="height:1px;background:#eee7e9;margin:28px 0 18px"></div><div style="font-size:12px;color:#817780;line-height:1.6">SELF LOVE GYM<br>'+footer+'</div></td></tr></table><div style="font-size:11px;color:#968d94;padding:18px;text-align:center">Self Love Gym · The Launch Era</div></td></tr></table></body></html>';
}
function mimeMessage(to:string,subject:string,body:string,reply?:{messageId:string;references:string},locale="en") {
  const boundary="slg_"+crypto.randomUUID().replaceAll("-","");
  const plain=btoa(unescape(encodeURIComponent(body)));
  const html=btoa(unescape(encodeURIComponent(renderEmailHtml(subject,body,locale))));
  const lines=["To: "+to,"Subject: "+mimeHeader(subject),"MIME-Version: 1.0",'Content-Type: multipart/alternative; boundary="'+boundary+'"'];
  if(reply?.messageId) lines.push("In-Reply-To: "+reply.messageId);
  if(reply?.references) lines.push("References: "+reply.references);
  const raw=lines.join("\r\n")+"\r\n\r\n"+"--"+boundary+"\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"+plain+"\r\n--"+boundary+"\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"+html+"\r\n--"+boundary+"--";
  return b64url(raw);
}
async function gmailSend(token:string,to:string,subject:string,body:string,replyId?:string,locale="en") {
  let threadId:string|undefined; let headers:{messageId:string;references:string}|undefined;
  if(replyId) {
    const id=replyId.replace(/^gmail:/,"");
    const original=await api("https://gmail.googleapis.com/gmail/v1/users/me/messages/"+encodeURIComponent(id)+"?format=metadata&metadataHeaders=Message-ID&metadataHeaders=References",token);
    threadId=original.threadId;
    const hs=original.payload?.headers??[];
    const find=(name:string)=>hs.find((h:any)=>String(h.name).toLowerCase()===name.toLowerCase())?.value??"";
    headers={messageId:find("Message-ID"),references:[find("References"),find("Message-ID")].filter(Boolean).join(" ")};
  }
  const result=await api("https://gmail.googleapis.com/gmail/v1/users/me/messages/send",token,{method:"POST",body:JSON.stringify({raw:mimeMessage(to,subject,body,headers,locale),...(threadId?{threadId}:{})})});
  return {id:"gmail:"+result.id,threadId:result.threadId};
}
async function outlookSend(token:string,to:string,subject:string,body:string,replyId?:string,locale="en") {
  if(replyId) {
    const id=replyId.replace(/^outlook:/,"");
    const draft=await api("https://graph.microsoft.com/v1.0/me/messages/"+encodeURIComponent(id)+"/createReply",token,{method:"POST",body:"{}"});
    await api("https://graph.microsoft.com/v1.0/me/messages/"+encodeURIComponent(draft.id),token,{method:"PATCH",body:JSON.stringify({subject,body:{contentType:"HTML",content:renderEmailHtml(subject,body,locale)}})});
    await api("https://graph.microsoft.com/v1.0/me/messages/"+encodeURIComponent(draft.id)+"/send",token,{method:"POST"});
    return {id:"outlook:"+draft.id,threadId:draft.conversationId};
  }
  await api("https://graph.microsoft.com/v1.0/me/sendMail",token,{method:"POST",body:JSON.stringify({message:{subject,body:{contentType:"HTML",content:renderEmailHtml(subject,body,locale)},toRecipients:[{emailAddress:{address:to}}]},saveToSentItems:true})});
  return {id:null,threadId:null};
}
async function inbox(account:Account,token:string,limit:number) {
  if(account.provider==="google") {
    const list=await api("https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults="+limit+"&q=in%3Ainbox",token);
    const messages=await Promise.all((list.messages??[]).slice(0,limit).map(async (item:any)=>{
      const m=await api("https://gmail.googleapis.com/gmail/v1/users/me/messages/"+encodeURIComponent(item.id)+"?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date",token);
      const hs=m.payload?.headers??[]; const find=(n:string)=>hs.find((h:any)=>String(h.name).toLowerCase()===n.toLowerCase())?.value??"";
      const from=find("From"); const match=from.match(/<([^>]+)>/) ; const email=match?.[1]??from;
      return {id:"gmail:"+m.id,threadId:m.threadId,subject:find("Subject"),from:[{email}],snippet:m.snippet??"",date:Math.floor(Number(m.internalDate??Date.now())/1000)};
    }));
    return messages;
  }
  const data=await api("https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$top="+limit+"&$select=id,subject,from,bodyPreview,receivedDateTime,conversationId&$orderby=receivedDateTime%20desc",token);
  return (data.value??[]).map((m:any)=>({id:"outlook:"+m.id,threadId:m.conversationId,subject:m.subject,from:[{email:m.from?.emailAddress?.address??""}],snippet:m.bodyPreview??"",date:Math.floor(new Date(m.receivedDateTime).getTime()/1000)}));
}
Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS") return new Response("ok",{headers:cors(req)});
  if(req.method!=="POST") return json(req,{error:"Method not allowed"},405);
  const origin=req.headers.get("origin")??"";
  if(origin&&!ALLOWED.has(origin)) return json(req,{error:"Origin not allowed"},403);
  let action="";
  try {
    const user=await coach(req); const body=await req.json(); action=String(body.action??"");
    if(action==="payment-link") {
      const linkId=String(body.linkId??"");
      const rows=await db("coach_owned_payment_links?coach_id=eq."+encodeURIComponent(user.id)+"&id=eq."+encodeURIComponent(linkId)+"&active=eq.true&select=*&limit=1");
      const link=rows?.[0];
      if(!link || !link.client_id || !Number.isFinite(link.amount_cents) || link.amount_cents<50) return json(req,{error:"Payment link not found."},404);
      const url=new URL(String(link.url));
      if(url.protocol!=="https:" || url.hostname!=="buy.stripe.com" || url.username || url.password || url.port) return json(req,{error:"Invalid payment link."},400);
      const workspaces=await db("coach_workspaces?user_id=eq."+encodeURIComponent(user.id)+"&select=workspace&limit=1");
      const client=workspaces?.[0]?.workspace?.clients?.find((c:any)=>c.id===link.client_id);
      const email=String(client?.email??"").trim().toLowerCase();
      if(!validEmail(email)) return json(req,{error:"Client email is missing."},400);
      const key=Deno.env.get("RESEND_API_KEY");
      if(!key) return json(req,{error:"Email delivery is not configured."},503);
      const profile=user.user_metadata?.coach_business_profile??{};
      const es=body.locale==="es";
      const brand=String(profile.name??"").replace(/[\r\n<>\x00-\x1f\x7f]/g," ").trim().slice(0,120)||(es?"Tu entrenadora":"Your Coach");
      const signature=String(profile.signature??"").slice(0,1000);
      const color=/^#[0-9a-f]{6}$/i.test(profile.brandColor??"")?profile.brandColor:"#DE2987";
      const escape=(v:string)=>v.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
      const amount=new Intl.NumberFormat(es?"es-US":"en-US",{style:"currency",currency:"USD"}).format(link.amount_cents/100);
      const subject=es?"Tu enlace de pago":"Your payment link";
      const message=(es?"Importe del pago: ":"Payment amount: ")+amount;
      const html='<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px"><h2>'+escape(brand)+'</h2><div style="background:#FBE4F0;padding:24px;border-radius:16px"><h2>'+escape(subject)+'</h2><p>'+escape(String(link.name))+'</p><h1>'+escape(amount)+'</h1><a style="display:inline-block;background:'+color+';color:white;padding:14px 24px;border-radius:10px" href="'+escape(url.href)+'">'+(es?"Pagar de forma segura":"Pay securely")+'</a></div><p>'+escape(signature)+'</p></div>';
      const idem=await digest("payment-link:"+user.id+":"+linkId+":"+email);
      const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":idem},body:JSON.stringify({from:brand+" <hello@thelaunchera.com>",to:[email],subject,text:message+"\n"+url.href+"\n"+signature,html})});
      if(!response.ok) return json(req,{error:"Payment link email was not accepted."},502);
      const receipt=await response.json();
      if(!receipt.id) return json(req,{error:"Email receipt unavailable."},502);
      return json(req,{ok:true,status:"accepted",id:receipt.id});
    }
    if(action==="payment-confirmed") {
      const paymentId=String(body.paymentId??"");
      const rows=await db("coach_workspaces?user_id=eq."+encodeURIComponent(user.id)+"&select=workspace&limit=1");
      const workspace=rows?.[0]?.workspace;
      const payment=workspace?.payments?.find((p:any)=>p.id===paymentId);
      if(!payment || payment.status!=="Paid" || !["Cash","Check","Transfer","Other"].includes(payment.method) || !Number.isFinite(payment.amount) || payment.amount<=0) return json(req,{error:"Confirmed manual payment not found."},409);
      const client=workspace?.clients?.find((c:any)=>c.id===payment.clientId);
      const email=String(client?.email??"").trim().toLowerCase();
      if(!validEmail(email)) return json(req,{error:"Client email is missing."},400);
      const key=Deno.env.get("RESEND_API_KEY");
      if(!key) return json(req,{error:"Email delivery is not configured."},503);
      const profile=user.user_metadata?.coach_business_profile??{};
      const es=body.locale==="es";
      const brand=String(profile.name??"").replace(/[\r\n<>\x00-\x1f\x7f]/g," ").trim().slice(0,120)||(es?"Tu entrenadora":"Your Coach");
      const signature=String(profile.signature??"").slice(0,1000);
      const color=/^#[0-9a-f]{6}$/i.test(profile.brandColor??"")?profile.brandColor:"#DE2987";
      const escape=(v:string)=>v.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
      const amount=new Intl.NumberFormat(es?"es-US":"en-US",{style:"currency",currency:"USD"}).format(payment.amount);
      const subject=es?"Pago confirmado":"Payment confirmed";
      const message=es?"Hemos confirmado tu pago de "+amount+". Gracias.":"We have confirmed your payment of "+amount+". Thank you.";
      const html='<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px"><h2 style="color:'+color+'">'+escape(brand)+'</h2><div style="background:#EDF6EF;padding:24px;border-radius:16px"><h2>'+escape(subject)+'</h2><h1>'+escape(amount)+'</h1><p>'+escape(message)+'</p></div><p>'+escape(signature)+'</p></div>';
      const idem=await digest("manual-payment-confirmed:"+user.id+":"+paymentId);
      const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":idem},body:JSON.stringify({from:brand+" <hello@thelaunchera.com>",to:[email],subject,text:message+"\n\n"+signature,html,...(user.email_confirmed_at&&validEmail(String(user.email??""))?{reply_to:user.email}:{})})});
      if(!response.ok) return json(req,{error:"Payment saved, but email was not accepted."},502);
      const receipt=await response.json();
      if(!receipt.id) return json(req,{error:"Email receipt unavailable."},502);
      return json(req,{ok:true,status:"accepted",id:receipt.id});
    }
    if(action==="workout-delivery-status") {
      const workoutId=String(body.workoutId??"");
      if(!workoutId || workoutId.length>128) return json(req,{error:"Invalid workout."},400);
      // Read only: this endpoint must never prepare, claim or send an email.
      const workspaces=await db("coach_workspaces?user_id=eq."+encodeURIComponent(user.id)+"&select=workspace&limit=1");
      const workspace=workspaces?.[0]?.workspace;
      const item=workspace?.workouts?.find((w:any)=>w.id===workoutId);
      if(!item) return json(req,{error:"Workout not found."},404);
      if(!Array.isArray(item.media)||!item.media.length) return json(req,{ok:true,status:"unknown"});
      const emails=[...new Set<string>((workspace.clients??[]).filter((c:any)=>c.status==="Active"&&(item.target==="group"||c.id===item.target)).map((c:any)=>String(c.email??"").trim().toLowerCase()).filter(validEmail))];
      if(!emails.length||emails.length>100) return json(req,{ok:true,status:"unknown"});
      const result=await db("rpc/slg_coach_workout_delivery_status",{method:"POST",body:JSON.stringify({p_coach_id:user.id,p_workout_id:workoutId,p_recipients:emails})});
      return json(req,{ok:true,status:result?.status??"unknown"});
    }
    if(action==="send-workout") {
      const workoutId=String(body.workoutId??"");
      const rows=await db("coach_workspaces?user_id=eq."+encodeURIComponent(user.id)+"&select=workspace&limit=1");
      const workspace=rows?.[0]?.workspace;
      const item=workspace?.workouts?.find((w:any)=>w.id===workoutId);
      if(!item) return json(req,{error:"Workout not found."},404);
      const recipients=(workspace.clients??[]).filter((c:any)=>c.status==="Active"&&(item.target==="group"||c.id===item.target));
      const emails=[...new Set<string>(recipients.map((c:any)=>String(c.email??"").trim().toLowerCase()).filter(validEmail))];
      if(!emails.length||emails.length>100) return json(req,{error:"Select between 1 and 100 registered recipients."},400);
      const profile=user.user_metadata?.coach_business_profile??{};
      const es=body.locale==="es";
      const brand=String(profile.name??"").replace(/[\\r\\n<>\\x00-\\x1f\\x7f]/g," ").trim().slice(0,120)||(es?"Tu entrenadora":"Your Coach");
      const signature=String(profile.signature??"").slice(0,1000);
      const subject=String(item.title??"").replace(/[\\r\\n]/g," ").slice(0,120);
      const message=String(item.details??"").slice(0,20000);
      const videoLink=String(item.videoLink??"").trim();
      if(videoLink){let parsed:URL;try{parsed=new URL(videoLink);}catch{return json(req,{error:"Workout video link is invalid."},400);}if(parsed.protocol!=="https:"||parsed.username||parsed.password||parsed.port||!["youtube.com","www.youtube.com","m.youtube.com","youtu.be"].includes(parsed.hostname.toLowerCase()))return json(req,{error:"Use a valid HTTPS YouTube link for the full workout."},400);}
      const deliveryMessage=videoLink&&!message.includes(videoLink)?message+"\\n\\nFull workout video: "+videoLink:message;
      if(!subject||!message) return json(req,{error:"Workout is empty."},400);
      const media=Array.isArray(item.media)?item.media:[];
      if(media.length) {
        const queued=await coachRpc((req.headers.get("authorization")??"").replace(/^Bearer\s+/i,""),"slg_prepare_coach_email_delivery",{p_workout_id:workoutId});
        // The queue is durable before attempting immediate dispatch; the scheduled worker remains the fallback.
        let sent=Number(queued?.sent??0);
        const count=Number(queued?.recipients??0);
        if(count>0 && sent===count) return json(req,{ok:true,status:"sent",queued:count,attachments:queued?.attachments??0,sent},200);
        try {
          const url=new URL(Deno.env.get("SLG_MAKE_UPLOAD_WEBHOOK_URL")??"");
          const key=Deno.env.get("SLG_MAKE_UPLOAD_WEBHOOK_KEY");
          if(key && url.protocol==="https:" && url.hostname==="hook.us2.make.com" && !url.username && !url.password && !url.port && !url.search && !url.hash && /^\/[a-zA-Z0-9_-]+$/.test(url.pathname)) {
            const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json","x-make-apikey":key},body:JSON.stringify({test_only:false,request_id:user.id,folder_id:"EMAIL_DISPATCH_ONLY",filename:workoutId,base64:"EMAIL_DISPATCH_ONLY"}),signal:AbortSignal.timeout(25000)});
            if(response.ok){
              const receipt=await response.json();
              if(receipt.status==="sent" && typeof receipt.resend_id==="string" && receipt.resend_id.length>0 && typeof receipt.request_id==="string" && /^[0-9a-f-]{36}$/i.test(receipt.request_id)) sent=Math.min(count,sent+1);
            }
          }
        } catch { /* Leave the durable queue for recovery; never resend blindly. */ }
        // Read durable, owner-scoped receipts after Make dispatch; webhook response is not proof of acceptance.
        try {
          const verified=await coachRpc((req.headers.get("authorization")??"").replace(/^Bearer\s+/i,""),"slg_prepare_coach_email_delivery",{p_workout_id:workoutId});
          sent=Number(verified?.sent??0);
        } catch { sent=0; }
        return json(req,{ok:true,status:sent>0&&sent===count?"sent":"pending",queued:count,attachments:queued?.attachments??0,sent},sent>0&&sent===count?200:202);
      }
      const key=Deno.env.get("RESEND_API_KEY");
      if(!key) return json(req,{error:"Email delivery is not configured."},503);
      const attachments:any[]=[];
      const escape=(value:string)=>value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
      const color=/^#[0-9a-f]{6}$/i.test(profile.brandColor??"")?profile.brandColor:"#222222";
      const workoutVideoCards=renderYoutubeLinks(deliveryMessage,es?"es":"en",true);
      const html='<!doctype html><html><body style="margin:0;background:#f9edf3;padding:24px 10px;font-family:Arial,sans-serif;color:#392a38"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;border-radius:18px;overflow:hidden"><tr><td align="center" style="background:#faedf4;padding:24px"><img src="https://gym.thelaunchera.com/self-love-gym/photos/self-love-gym-logo.png?v=20261204" alt="Self Love Gym" width="140" style="display:block;width:140px;max-width:100%;height:auto;border:0"><p style="font-weight:bold;color:'+escape(color)+'">'+escape(brand)+'</p></td></tr><tr><td style="padding:28px 24px"><h1 style="font-size:24px;line-height:1.3;margin:0 0 20px">'+escape(subject)+'</h1><p style="white-space:pre-wrap;line-height:1.7;color:#675863">'+escape(deliveryMessage).replace(/\n/g,"<br>")+'</p>'+workoutVideoCards+(signature?'<p style="white-space:pre-wrap;line-height:1.6;color:#675863">'+escape(signature).replace(/\n/g,"<br>")+'</p>':'')+'<p style="border-top:1px solid #eee7e9;padding-top:18px;text-align:center;font-size:13px;color:#817780">'+(es?"Pequeños pasos. Progreso real.":"Small steps. Real progress.")+'</p></td></tr></table></td></tr></table></body></html>';
      let sent=0;
      for(const email of emails){
        const idem=await digest("workout:"+user.id+":"+workoutId+":"+email);
        const payload:any={from:brand+" <hello@thelaunchera.com>",to:[email],subject,text:deliveryMessage+"\\n\\n"+signature,html,...(user.email_confirmed_at&&validEmail(String(user.email??""))?{reply_to:user.email}:{})};
        if(attachments.length) payload.attachments=attachments;
        const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":idem},body:JSON.stringify(payload)});
        if(!response.ok) {
          const detail=(await response.text()).slice(0,500);
          console.error("Resend workout delivery failed",{status:response.status,detail,coachId:user.id,workoutId});
          return json(req,{error:"Resend could not confirm delivery. No success was reported.",sent},502);
        }
        sent++;
      }
      return json(req,{ok:true,sent,attachments:attachments.length});
    }
    if(action==="automation-status") {
      const rows=await db("coach_email_queue?coach_id=eq."+encodeURIComponent(user.id)+"&select=status");
      const counts:Record<string,number>={pending:0,sending:0,sent:0,failed:0,needs_review:0,cancelled:0};
      for(const row of rows??[]) counts[String(row.status)]=(counts[String(row.status)]??0)+1;
      return json(req,{ok:true,counts,interval_minutes:2});
    }
    if(action==="status") {
      const account=await getAccount(user.id);
      return json(req,{ok:true,connected:!!account&&account.grant_status==="valid",email:account?.email,provider:account?.provider,grant_status:account?.grant_status});
    }
    if(action==="connect-url") {
      const provider=String(body.provider??"") as Provider;
      if(provider!=="google"&&provider!=="microsoft") throw new Error("Choose Gmail or Outlook to connect.");
      const cfg=providerConfig(provider); const state=crypto.randomUUID()+crypto.randomUUID(); const verifier=crypto.randomUUID()+crypto.randomUUID()+crypto.randomUUID();
      const challenge=b64url(await sha256(verifier));
      await db("coach_email_oauth_states",{method:"POST",body:JSON.stringify({state_hash:await digest(state),code_verifier:verifier,provider,coach_id:user.id,expires_at:new Date(Date.now()+10*60*1000).toISOString()})});
      const u=new URL(cfg.authorize);
      u.searchParams.set("client_id",cfg.clientId); u.searchParams.set("redirect_uri",APP_URL); u.searchParams.set("response_type","code"); u.searchParams.set("response_mode","query"); u.searchParams.set("scope",cfg.scopes); u.searchParams.set("state",state); u.searchParams.set("code_challenge",challenge); u.searchParams.set("code_challenge_method","S256");
      if(provider==="google"){u.searchParams.set("access_type","offline");u.searchParams.set("prompt","consent");u.searchParams.set("include_granted_scopes","true");}
      else u.searchParams.set("prompt","select_account");
      return json(req,{ok:true,url:u.toString()});
    }
    if(action==="complete-connect") {
      const code=String(body.code??""); const state=String(body.state??"");
      if(!code||!state||state.length>200) throw new Error("This email connection link is invalid. Please try again.");
      const stateHash=await digest(state);
      const states=await db("coach_email_oauth_states?state_hash=eq."+stateHash+"&coach_id=eq."+encodeURIComponent(user.id)+"&used_at=is.null&expires_at=gt."+encodeURIComponent(new Date().toISOString())+"&select=state_hash,code_verifier,provider&limit=1");
      if(!states?.length) throw new Error("This email connection request expired or was already used.");
      await db("coach_email_oauth_states?state_hash=eq."+stateHash,{method:"PATCH",body:JSON.stringify({used_at:new Date().toISOString()})});
      const provider=states[0].provider as Provider; const cfg=providerConfig(provider);
      const tokens=await exchange(provider,{grant_type:"authorization_code",code,redirect_uri:APP_URL,code_verifier:states[0].code_verifier});
      if(!tokens.refresh_token) throw new Error("The provider did not return a refresh token. Disconnect the app in your provider account settings and connect again.");
      const bearer=String(tokens.access_token);
      const profile=provider==="google" ? await api("https://openidconnect.googleapis.com/v1/userinfo",bearer) : await api("https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName",bearer);
      const email=String(profile.email??profile.mail??profile.userPrincipalName??"");
      if(!email.includes("@")) throw new Error("The email provider did not return a valid mailbox address.");
      const existing=await getAccount(user.id);
      const row={coach_id:user.id,provider,email,refresh_token_encrypted:await seal(tokens.refresh_token),grant_status:"valid",token_expires_at:new Date(Date.now()+Number(tokens.expires_in??3600)*1000).toISOString(),updated_at:new Date().toISOString()};
      if(existing) await db("coach_email_accounts?coach_id=eq."+encodeURIComponent(user.id),{method:"PATCH",body:JSON.stringify(row)});
      else await db("coach_email_accounts",{method:"POST",body:JSON.stringify(row)});
      return json(req,{ok:true,connected:true,email,provider});
    }
    if(action==="preferences") {
      if(body.update) {
        const allowed=["inquiry_followups","new_client_followups","session_reminders","checkin_reminders"]; const patch:Record<string,unknown>={updated_at:new Date().toISOString()};
        for(const key of allowed) if(typeof body.update[key]==="boolean") patch[key]=body.update[key];
        if(typeof body.update.timezone==="string") { try { new Intl.DateTimeFormat("en-US",{timeZone:body.update.timezone}); patch.timezone=body.update.timezone; } catch { throw new Error("Choose a valid time zone."); } }
        await db("coach_email_preferences?on_conflict=coach_id",{method:"POST",headers:{Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify({coach_id:user.id,...patch})});
      }
      const rows=await db("coach_email_preferences?coach_id=eq."+encodeURIComponent(user.id)+"&select=*&limit=1");
      return json(req,{ok:true,preferences:rows?.[0]??{inquiry_followups:false,new_client_followups:false,session_reminders:false,checkin_reminders:false,timezone:"America/New_York"}});
    }
    if(action==="queue-list") {
      const items=await db("coach_email_queue?coach_id=eq."+encodeURIComponent(user.id)+"&status=in.(pending,needs_review,failed,sending)&select=id,event_type,recipient,subject,body,locale,status,scheduled_at,created_at,approved_at,approved_by,attempt_count,last_error,locked_at&order=created_at.desc&limit=100");
      return json(req,{ok:true,items:items??[]});
    }
    if(action==="queue-update") {
      const id=String(body.id??"");
      const recipient=String(body.recipient??"").trim().toLowerCase();
      const subject=String(body.subject??"").trim();
      const message=String(body.message??body.body??"").trim();
      const locale=body.locale==="es"?"es":"en";
      if(!validId(id)||!validEmail(recipient)||!subject||!message||subject.length>200||message.length>12000) return json(req,{error:"Enter a valid recipient, subject and message."},400);
      const rows=await db("coach_email_queue?id=eq."+encodeURIComponent(id)+"&coach_id=eq."+encodeURIComponent(user.id)+"&status=in.(pending,needs_review,failed)&select=id",{method:"PATCH",headers:{Prefer:"return=representation"},body:JSON.stringify({recipient,subject,body:message,locale,status:"needs_review",approved_at:null,approved_by:null,last_error:null,locked_at:null})});
      if(!rows?.length) return json(req,{error:"This draft is no longer editable. Refresh to see its current status."},409);
      return json(req,{ok:true,id});
    }
    if(action==="queue-cancel") {
      const id=String(body.id??"");
      if(!validId(id)) return json(req,{error:"Choose a valid draft."},400);
      const rows=await db("coach_email_queue?id=eq."+encodeURIComponent(id)+"&coach_id=eq."+encodeURIComponent(user.id)+"&status=in.(pending,needs_review,failed)&select=id",{method:"PATCH",headers:{Prefer:"return=representation"},body:JSON.stringify({status:"cancelled",approved_at:null,approved_by:null,locked_at:null,last_error:null})});
      if(!rows?.length) return json(req,{error:"This draft is already processing or no longer available."},409);
      return json(req,{ok:true,id});
    }
    if(action==="queue-approve") {
      const id=String(body.id??"");
      if(!validId(id)) return json(req,{error:"Choose a valid draft."},400);
      const drafts=await db("coach_email_queue?id=eq."+encodeURIComponent(id)+"&coach_id=eq."+encodeURIComponent(user.id)+"&select=id,recipient,event_key,event_type,status&limit=1");
      const draft=drafts?.[0];
      if(!draft) return json(req,{error:"Draft not found."},404);
      const recipient=String(draft.recipient??"").trim().toLowerCase();
      if(!validEmail(recipient)||recipient===String(user.email??"").trim().toLowerCase()) return json(req,{error:"Choose a valid client recipient."},400);
      const now=new Date().toISOString();
      const rows=await db("coach_email_queue?id=eq."+encodeURIComponent(id)+"&coach_id=eq."+encodeURIComponent(user.id)+"&status=in.(pending,needs_review,failed)&select=id",{method:"PATCH",headers:{Prefer:"return=representation"},body:JSON.stringify({status:"pending",approved_at:now,approved_by:user.id,next_attempt_at:now,attempt_count:0,locked_at:null,last_error:null})});
      if(!rows?.length) return json(req,{error:"This draft cannot be approved in its current state. Refresh and try again."},409);
      return json(req,{ok:true,id,approved_at:now});
    }
    if(action==="inquiry-list") {
      const admin=await isAdmin(user.id);
      if(!admin) return json(req,{ok:true,isAdmin:false,inquiries:[],coaches:[]});
      const [inquiries,coaches]=await Promise.all([
        db("slg_inquiries?topic=eq.coach_desk&status=in.(new,contacted,in_progress)&select=id,email,full_name,status,locale,created_at,assigned_coach_id&order=created_at.desc&limit=100"),
        db("coach_email_accounts?grant_status=eq.valid&select=coach_id,email,provider&order=email.asc")
      ]);
      return json(req,{ok:true,isAdmin:true,inquiries:inquiries??[],coaches:coaches??[]});
    }
    if(action==="inquiry-assign") {
      if(!(await isAdmin(user.id))) return json(req,{error:"Administrator access required."},403);
      const id=String(body.id??""),coachId=String(body.coachId??"");
      if(!validId(id)||!validId(coachId)) return json(req,{error:"Choose a valid inquiry and coach."},400);
      const target=await db("coach_email_accounts?coach_id=eq."+encodeURIComponent(coachId)+"&grant_status=eq.valid&select=coach_id&limit=1");
      if(!target?.length) return json(req,{error:"Choose a coach with an active email connection."},409);
      const rows=await db("slg_inquiries?id=eq."+encodeURIComponent(id)+"&topic=eq.coach_desk&select=id",{method:"PATCH",headers:{Prefer:"return=representation"},body:JSON.stringify({assigned_coach_id:coachId,updated_at:new Date().toISOString()})});
      if(!rows?.length) return json(req,{error:"This inquiry is no longer available."},404);
      return json(req,{ok:true,id,coachId});
    }
    const account=await getAccount(user.id);
    if(action==="disconnect") {
      await db("coach_email_accounts?coach_id=eq."+encodeURIComponent(user.id),{method:"DELETE"});
      return json(req,{ok:true,connected:false});
    }
    if(!account||account.grant_status!=="valid") return connectionRequired(req);
    const token=await accessToken(account);
    if(action==="send") {
      const to=String(body.to??"").trim().toLowerCase(); const subject=String(body.subject??"").trim(); const message=String(body.body??"").trim();
      if(!(to.includes("@")&&to.lastIndexOf(".")>to.indexOf("@")+1&&!to.includes(" "))||!subject||!message||subject.length>200||message.length>12000) return json(req,{error:"Enter a valid recipient, subject and message."},400);
      const sent=account.provider==="google" ? await gmailSend(token,to,subject,message,body.replyToMessageId?String(body.replyToMessageId):undefined,body.locale==="es"?"es":"en") : await outlookSend(token,to,subject,message,body.replyToMessageId?String(body.replyToMessageId):undefined,body.locale==="es"?"es":"en");
      await db("coach_email_log",{method:"POST",body:JSON.stringify({coach_id:user.id,recipient:to,subject,provider_message_id:sent.id,thread_id:sent.threadId,event_key:body.eventKey??null,status:"sent"})});
      return json(req,{ok:true,id:sent.id,threadId:sent.threadId});
    }
    if(action==="inbox") {
      const limit=Math.max(1,Math.min(50,Number(body.limit)||25));
      return json(req,{ok:true,messages:await inbox(account,token,limit)});
    }
    return json(req,{error:"Unknown email action"},400);
  } catch(error) {
    const message=error instanceof Error?error.message:"Email request failed";
    console.error("slg-coach-email",{action,message});
    if(message==="Sign in required") return json(req,{error:"Sign in required",code:"SIGN_IN_REQUIRED"},401);
    if(message==="Active Coach Desk access required") return json(req,{error:"Active Coach Desk access required",code:"COACH_ACCESS_REQUIRED"},403);
    if(message.startsWith("Email authorization expired")) return json(req,{error:message,code:"EMAIL_REAUTHORIZATION_REQUIRED",requires_connection:true},409);
    if(/authorization|provider did not return|connection link|expired or was already used/i.test(message)) return json(req,{error:"Email authorization could not be completed. Please reconnect Gmail or Outlook and try again.",code:"EMAIL_AUTHORIZATION_FAILED"},502);
    if(/not configured yet|security is not configured/i.test(message)) return json(req,{error:"Email connection is temporarily unavailable. Please try again later.",code:"EMAIL_CONNECTION_UNAVAILABLE"},503);
    return json(req,{error:"Email tools are temporarily unavailable. Please refresh and try again.",code:"EMAIL_SERVICE_UNAVAILABLE"},503);
  }
});
