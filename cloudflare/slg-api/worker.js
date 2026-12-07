const origin="https://gym.thelaunchera.com";
async function sql(env,query,params=[]){
 const u=new URL(env.DATABASE_URL);
 const r=await fetch("https://"+u.hostname.replace("-pooler.","." )+"/sql",{method:"POST",headers:{"Content-Type":"application/json","Neon-Connection-String":env.DATABASE_URL,"Neon-Raw-Text-Output":"false","Neon-Array-Mode":"false"},body:JSON.stringify({query,params})});
 if(!r.ok) throw Error("database "+r.status);
 return (await r.json()).rows;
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
export default {async fetch(req,env){
 const path=new URL(req.url).pathname;
 const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"content-type, apikey, authorization","Cache-Control":"no-store","Vary":"Origin"};
 const json=(body,status=200)=>Response.json(body,{status,headers});
 if(path==="/"&&req.method==="GET")return json({service:"Self Love Gym API",version:"1.1.0"});
 if(path==="/session"&&env.ENABLE_STAGING_SESSION==="true"){
  if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  const h={...headers,"Access-Control-Allow-Credentials":"true"};
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:h});
  if(req.method!=="POST")return Response.json({error:"Method not allowed"},{status:405,headers:h});
  try{const id=await validateSession(req,env);return Response.json(id?{authenticated:true}:{authenticated:false},{status:id?200:401,headers:h});}catch{return Response.json({error:"Session unavailable"},{status:503,headers:h});}
 }
 if(path!=="/freebies")return json({error:"Not found"},404);
 if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 try{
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

 const sent=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":"slg-freebie-"+id},body:JSON.stringify({from:"Self Love Gym <hello@thelaunchera.com>",to:[email],reply_to:"hello@thelaunchera.com",subject,html,text:emailText})});
 if(!sent.ok)throw Error("resend "+sent.status);
 const receipt=await sent.json();if(!receipt.id)throw Error("Missing receipt");
 await sql(env,"UPDATE public.slg_freebie_orders SET delivery_status='sent',delivered_at=now(),updated_at=now() WHERE id=$1",[id]);
 return json({ok:true,order_id:id});
 }catch(e){console.error("Freebie failure",e.message);return json({error:"Delivery unavailable"},503);}
}};
