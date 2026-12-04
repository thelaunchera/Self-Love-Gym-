import "jsr:@supabase/functions-js/edge-runtime.d.ts";
const PROJECT = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const headers = { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY, "Content-Type": "application/json" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "Access-Control-Allow-Origin": "https://gym.thelaunchera.com", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "content-type, apikey, authorization" } });
const allowed = new Set(["https://gym.thelaunchera.com", "https://www.thelaunchera.com", "https://app.thelaunchera.com"]);
async function db(path: string, init: RequestInit = {}) {
 const r = await fetch(PROJECT + "/rest/v1/" + path, { ...init, headers: { ...headers, ...init.headers } });
 if (!r.ok) throw new Error("database request failed " + r.status);
 if (r.status === 204) return null; const raw = await r.text(); if (!raw) return null; try { return JSON.parse(raw); } catch { return null; }
}
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
Deno.serve(async (req: Request) => {
 const origin=req.headers.get("origin");
 if(req.method==="OPTIONS") return new Response(null,{status:204,headers:{"Access-Control-Allow-Origin":origin&&allowed.has(origin)?origin:"https://gym.thelaunchera.com","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"content-type, apikey, authorization","Vary":"Origin"}});
 if(req.method!=="POST") return json({error:"Method not allowed"},405);
 if(origin&&!allowed.has(origin)) return json({error:"Origin not allowed"},403);
 if(!PROJECT||!SERVICE_KEY) return json({error:"Service unavailable"},503);
 try {
  const body=await req.json();
  if(typeof body?.website==="string"&&body.website.trim()) return json({ok:true});
  const email=typeof body?.email==="string"?body.email.trim().toLowerCase():"";
  const name=typeof body?.name==="string"?body.name.trim().slice(0,120):"";
  const locale=body?.locale==="es"?"es":"en";
  const consent=body?.consent===true;
  const sticker=body?.freebie_key==="pink_sticker_collection";
  const meal=body?.freebie_key==="better_eating";
  const key=sticker?"pink_sticker_collection":meal?"better_eating":"free_workout_app";
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>180||!consent) return json({error:"Please enter a valid email and accept the email delivery."},422);
  const since=new Date(Date.now()-10*60*1000).toISOString();
  const recent=await db("slg_freebie_orders?select=id&email=eq."+encodeURIComponent(email)+"&created_at=gte."+encodeURIComponent(since));
  if(Array.isArray(recent)&&recent.length>=2) return json({error:"Please wait a few minutes before requesting another delivery."},429);
  const inserted=await db("slg_freebie_orders?select=id,email,full_name,locale,created_at",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({email,full_name:name,locale,consent,freebie_key:key,source:"self-love-gym-landing",delivery_status:"pending"})});
  const order=Array.isArray(inserted)?inserted[0]:null;
  if(!order?.id) throw new Error("freebie order was not saved");
  const subject=sticker?(locale==="es"?"Tus 12 stickers Pink gratuitos":"Your 12 free Pink Stickers"):meal?(locale==="es"?"Tu planificador Better Eating gratuito":"Your free Better Eating planner"):locale==="es"?"Tu acceso gratuito a Self Love Gym":"Your free Self Love Gym workout access";
  const appUrl=meal?"https://gym.thelaunchera.com/eating/":"https://gym.thelaunchera.com/workout/";
  const photo=meal?"eating-2026.jpeg":"workouts-2026.jpeg";
  const brand='<div style="display:flex;align-items:center;gap:10px;margin-bottom:18px"><img src="https://gym.thelaunchera.com/self-love-gym/favicon-heart.svg" width="42" height="42" alt="Self Love Gym" style="display:block;width:42px;height:42px"><strong style="letter-spacing:1.5px;color:#a04c70">SELF LOVE GYM</strong></div>';
  const photoBlock='<img src="https://gym.thelaunchera.com/self-love-gym/photos/'+photo+'" width="560" alt="'+(meal?'Fresh meal planning inspiration':'Beginner-friendly workout inspiration')+'" style="display:block;width:100%;height:auto;max-height:280px;object-fit:cover;border-radius:14px;margin:0 0 22px">';
  const stickerFiles=["01-dumbbell","02-laptop","03-camera","04-bow","05-smoothie","06-plant","07-hoodie","08-gym-bag-1","09-planner-1","10-gym-bag-2","11-planner-2","12-gym-bag-3"];
  const stickerLinks=stickerFiles.map((file,i)=>{const url="https://gym.thelaunchera.com/self-love-gym/freebies/pink-sticker-collection/"+file+".png";return '<a href="'+url+'" style="display:inline-block;margin:5px 8px 5px 0;color:#8b3154;text-decoration:underline;font-size:13px">'+String(i+1).padStart(2,"0")+' — '+file.replaceAll("-"," ")+'</a>'}).join("");
  const html=sticker?'<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:24px;background:#fff5f8;color:#20171d;border-radius:18px">'+brand+'<h1 style="color:#a04c70">'+(locale==="es"?"¡Tu Pink Sticker Collection está aquí!":"Your Pink Sticker Collection is here!")+'</h1><p>'+(locale==="es"?"Gracias por solicitarla. Descarga tus 12 stickers PNG originales, uno por uno, desde estos enlaces. Conservan su fondo transparente.":"Thanks for requesting the collection. Download your 12 original PNG stickers individually using the links below. Their transparent backgrounds are preserved.")+'</p><div style="padding:12px;background:#fff;border-radius:12px">'+stickerLinks+'</div><p>'+(locale==="es"?"Guarda este correo para volver a descargar tus stickers cuando quieras.":"Save this email so you can download your stickers again whenever you like.")+'</p><p>With love,<br>Self Love Gym</p></div>':'<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:24px;background:#fff9f7;color:#20171d;border-radius:18px">'+brand+photoBlock+(meal?'<h1>'+(locale==="es"?"Tu planificador gratuito":"Your free meal planner")+'</h1><p>'+(locale==="es"?"Organiza tus comidas a tu ritmo. Guarda este correo para volver cuando quieras.":"Plan meals at your own pace. Save this email to return anytime.")+'</p><a style="display:inline-block;background:#751d42;color:white;padding:14px 22px;border-radius:999px;text-decoration:none" href="'+appUrl+'">'+(locale==="es"?"ABRIR BETTER EATING":"OPEN BETTER EATING")+'</a>':(locale==="es"?'<h1>Tu próximo entrenamiento empieza aquí.</h1><p>Gracias por solicitar tu acceso gratuito. Ya puedes abrir la Free Workout App y comenzar a tu ritmo.</p><a style="display:inline-block;background:#751d42;color:white;padding:14px 22px;border-radius:999px;text-decoration:none" href="'+appUrl+'">ABRIR FREE WORKOUT APP</a><p>Guarda este correo para volver cuando quieras.</p><p>Con cariño,<br>Self Love Gym</p>':'<h1>Your next workout starts here.</h1><p>Thanks for requesting free access. You can now open the Free Workout App and get started at your own pace.</p><a style="display:inline-block;background:#751d42;color:white;padding:14px 22px;border-radius:999px;text-decoration:none" href="'+appUrl+'">OPEN FREE WORKOUT APP</a><p>Save this email so you can come back anytime.</p><p>With love,<br>Self Love Gym</p>'))+'</div>';
  const emailText=sticker?(locale==="es"?"Tu colección Pink Sticker Collection está lista. Descarga los 12 PNG individuales: "+stickerFiles.map((file,i)=>String(i+1).padStart(2,"0")+" "+file+": https://gym.thelaunchera.com/self-love-gym/freebies/pink-sticker-collection/"+file+".png").join("\\n"):"Your Pink Sticker Collection is ready. Download the 12 individual PNGs: "+stickerFiles.map((file,i)=>String(i+1).padStart(2,"0")+" "+file+": https://gym.thelaunchera.com/self-love-gym/freebies/pink-sticker-collection/"+file+".png").join("\\n")):meal?(locale==="es"?"Tu planificador Better Eating gratuito está listo: "+appUrl:"Your free Better Eating planner is ready: "+appUrl):(locale==="es"?"Tu acceso gratuito a Free Workout App está listo: "+appUrl:"Your free Workout App access is ready: "+appUrl);
  const hook=await db("rpc/slg_make_freebie_webhook_url",{method:"POST",body:"{}"});
  if(typeof hook!=="string"||!hook.startsWith("https://hook.")) throw new Error("delivery route is not configured");
  const sent=await fetch(hook,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({type:"slg_freebie_delivery",source:"self_love_gym",campaign:key,app_id:key,event_key:order.id,idempotency_key:"slg-freebie-"+order.id,reply_to:"hello@thelaunchera.com",unsubscribe_url:"https://gym.thelaunchera.com/email-preferences/",customer_email:email,email_subject:subject,email_html:html,email_text:emailText,locale,order_id:order.id})});
  if(!sent.ok) throw new Error("Make rejected delivery: "+sent.status);
  await db("slg_freebie_orders?id=eq."+order.id,{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({delivery_status:"sent",make_status:"accepted",delivered_at:new Date().toISOString(),updated_at:new Date().toISOString()})});
  await db("slg_studio_notifications",{method:"POST",headers:{"Prefer":"return=minimal"},body:JSON.stringify({kind:"freebie_order",title:sticker?"New Pink Sticker Collection request":meal?"New Better Eating request":"New free workout request",body:email+" requested "+key,related_id:order.id})});
  return json({ok:true,order_id:order.id,message:sticker?(locale==="es"?"Revisa tu correo para descargar tus stickers.":"Check your email to download your stickers."):locale==="es"?"Revisa tu correo para abrir la app gratuita.":"Check your email to open the free app."});
 } catch(e) {
  console.error("SLG freebie delivery failed",e instanceof Error?e.message:"unknown");
  return json({error:"We could not send your access just now. Please try again shortly."},503);
 }
});