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
  const scope="slg_freebie_orders?select=id&email=eq."+encodeURIComponent(email)+"&freebie_key=eq."+encodeURIComponent(key);
  const successful=await db(scope+"&delivery_status=eq.sent&limit=5");
  if(Array.isArray(successful)&&successful.length>=5) return json({code:"FREEBIE_LIMIT",error:locale==="es"?"Has alcanzado el límite de cinco envíos para este regalo.":"You have reached the five-delivery limit for this freebie."},429);
  const since=new Date(Date.now()-60*1000).toISOString();
  const recent=await db(scope+"&created_at=gte."+encodeURIComponent(since)+"&limit=3");
  if(Array.isArray(recent)&&recent.length>=3) return json({code:"RETRY_LATER",error:locale==="es"?"Espera un minuto antes de volver a intentarlo.":"Please wait a minute before trying again."},429);
  const inserted=await db("slg_freebie_orders?select=id,email,full_name,locale,created_at",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({email,full_name:name,locale,consent,freebie_key:key,source:"self-love-gym-landing",delivery_status:"pending"})});
  const order=Array.isArray(inserted)?inserted[0]:null;
  if(!order?.id) throw new Error("freebie order was not saved");
  const subject=sticker?(locale==="es"?"Tus 12 stickers Pink gratuitos":"Your 12 free Pink Stickers"):meal?(locale==="es"?"Tu planificador Better Eating gratuito":"Your free Better Eating planner"):locale==="es"?"Tu acceso gratuito a Self Love Gym":"Your free Self Love Gym workout access";
  const appUrl=meal?"https://gym.thelaunchera.com/eating/":"https://gym.thelaunchera.com/workout/";
  const photo=meal?"eating-2026.jpeg":"workouts-2026.jpeg";
  const brand='<div style="margin-bottom:18px"><img src="https://gym.thelaunchera.com/self-love-gym/photos/990BD99B-F843-400F-99A9-517D289B5070.png" width="180" height="165" alt="Self Love Gym" style="display:block;width:180px;max-width:100%;height:auto;border:0"></div>';
  const photoBlock='<img src="https://gym.thelaunchera.com/self-love-gym/photos/'+photo+'" width="560" alt="'+(meal?'Fresh meal planning inspiration':'Beginner-friendly workout inspiration')+'" style="display:block;width:100%;height:auto;max-height:280px;object-fit:cover;border-radius:14px;margin:0 0 22px">';
  const collectionUrl="https://gym.thelaunchera.com/self-love-gym/freebies/pink-sticker-collection/";
  const stickerLinks='<img src="https://gym.thelaunchera.com/self-love-gym/freebies/pink-sticker-collection-preview.jpg" width="560" alt="Pink Sticker Collection" style="display:block;width:100%;height:auto;border-radius:14px;margin:0 0 18px"><a href="'+collectionUrl+'" style="display:inline-block;background:#751d42;color:white;padding:14px 22px;border-radius:999px;text-decoration:none">'+(locale==="es"?"ABRIR MI COLECCIÓN":"OPEN MY COLLECTION")+'</a>';
  const html=sticker?'<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:24px;background:#fff5f8;color:#20171d;border-radius:18px">'+brand+'<h1 style="color:#a04c70">'+(locale==="es"?"¡Tu Pink Sticker Collection está aquí!":"Your Pink Sticker Collection is here!")+'</h1><p>'+(locale==="es"?"Gracias por solicitarla. Abre tu colección para descargar tus 12 stickers PNG originales. Conservan su fondo transparente.":"Thanks for requesting the collection. Open your collection to download your 12 original PNG stickers. Their transparent backgrounds are preserved.")+'</p><div style="padding:12px;background:#fff;border-radius:12px">'+stickerLinks+'</div><p>'+(locale==="es"?"Guarda este correo para volver a descargar tus stickers cuando quieras.":"Save this email so you can download your stickers again whenever you like.")+'</p><p>With love,<br>Self Love Gym</p></div>':'<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:24px;background:#fff9f7;color:#20171d;border-radius:18px">'+brand+photoBlock+(meal?'<h1>'+(locale==="es"?"Tu planificador gratuito":"Your free meal planner")+'</h1><p>'+(locale==="es"?"Organiza tus comidas a tu ritmo. Guarda este correo para volver cuando quieras.":"Plan meals at your own pace. Save this email to return anytime.")+'</p><a style="display:inline-block;background:#751d42;color:white;padding:14px 22px;border-radius:999px;text-decoration:none" href="'+appUrl+'">'+(locale==="es"?"ABRIR BETTER EATING":"OPEN BETTER EATING")+'</a>':(locale==="es"?'<h1>Tu próximo entrenamiento empieza aquí.</h1><p>Gracias por solicitar tu acceso gratuito. Ya puedes abrir la Free Workout App y comenzar a tu ritmo.</p><a style="display:inline-block;background:#751d42;color:white;padding:14px 22px;border-radius:999px;text-decoration:none" href="'+appUrl+'">ABRIR FREE WORKOUT APP</a><p>Guarda este correo para volver cuando quieras.</p><p>Con cariño,<br>Self Love Gym</p>':'<h1>Your next workout starts here.</h1><p>Thanks for requesting free access. You can now open the Free Workout App and get started at your own pace.</p><a style="display:inline-block;background:#751d42;color:white;padding:14px 22px;border-radius:999px;text-decoration:none" href="'+appUrl+'">OPEN FREE WORKOUT APP</a><p>Save this email so you can come back anytime.</p><p>With love,<br>Self Love Gym</p>'))+'</div>';
  const emailText=sticker?(locale==="es"?"Tu colección Pink Sticker Collection está lista: "+collectionUrl:"Your Pink Sticker Collection is ready: "+collectionUrl):meal?(locale==="es"?"Tu planificador Better Eating gratuito está listo: "+appUrl:"Your free Better Eating planner is ready: "+appUrl):(locale==="es"?"Tu acceso gratuito a Free Workout App está listo: "+appUrl:"Your free Workout App access is ready: "+appUrl);
  const resendKey=Deno.env.get("RESEND_API_KEY");
  if(!resendKey) throw new Error("Resend delivery is not configured");
  const sent=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+resendKey,"Content-Type":"application/json","Idempotency-Key":"slg-freebie-"+order.id},body:JSON.stringify({from:"Self Love Gym <hello@thelaunchera.com>",to:[email],reply_to:"hello@thelaunchera.com",subject,html,text:emailText})});
  if(!sent.ok) throw new Error("Resend rejected delivery: "+sent.status);
  const receipt=await sent.json();
  if(typeof receipt?.id!=="string"||!receipt.id.trim()) throw new Error("Resend confirmation missing");
  await db("slg_freebie_orders?id=eq."+order.id,{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({delivery_status:"sent",make_status:"accepted",delivered_at:new Date().toISOString(),updated_at:new Date().toISOString()})});
  await db("slg_studio_notifications",{method:"POST",headers:{"Prefer":"return=minimal"},body:JSON.stringify({kind:"freebie_order",title:sticker?"New Pink Sticker Collection request":meal?"New Better Eating request":"New free workout request",body:email+" requested "+key,related_id:order.id})});
  return json({ok:true,order_id:order.id,message:sticker?(locale==="es"?"Revisa tu correo para descargar tus stickers.":"Check your email to download your stickers."):locale==="es"?"Revisa tu correo para abrir la app gratuita.":"Check your email to open the free app."});
 } catch(e) {
  console.error("SLG freebie delivery failed",e instanceof Error?e.message:"unknown");
  return json({error:"We could not send your access just now. Please try again shortly."},503);
 }
});