// Private Studio email branding; intentionally public assets live only in a disjoint R2 prefix.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const mediaBase="https://slg-api.thelaunchera.workers.dev/studio/email/asset/";
export const emailDesignDefaults=Object.freeze({background:"#faf9f7",card:"#ffffff",accent:"#9a6178",text:"#51494d",button:"#8c526b",logo_asset_id:null,hero_asset_id:null,logo_visible:true,hero_visible:true});
const allowedKeys=new Set(["default","inquiry_reply","inquiry_follow_up"]);
const color=/^#[a-fA-F0-9]{6}$/;
const esc=value=>String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const headers={"Access-Control-Allow-Origin":"https://gym.thelaunchera.com","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,content-type","Cache-Control":"no-store","Vary":"Origin"};
const json=(obj,status=200)=>Response.json(obj,{status,headers});
export function normalizeDesign(input){
 if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid email design");
 const out={};
 for(const key of Object.keys(emailDesignDefaults)){
  if(!Object.hasOwn(input,key))continue;
  const value=input[key];
  if(["background","card","accent","text","button"].includes(key)){if(typeof value!=="string"||!color.test(value))throw Error("Invalid design color");out[key]=value.toLowerCase();}
  else if(["logo_asset_id","hero_asset_id"].includes(key)){if(value!==null&&!(typeof value==="string"&&uuid.test(value)))throw Error("Invalid image");out[key]=value;}
  else{if(typeof value!=="boolean")throw Error("Invalid image visibility");out[key]=value;}
 }
 if(Object.keys(input).some(k=>!Object.hasOwn(emailDesignDefaults,k)))throw Error("Unknown design option");
 return out;
}
export function assetUrl(id){return id&&uuid.test(id)?mediaBase+id:null;}
export async function readDesign(query,ownerId,key="default"){
 const rows=await query("SELECT template_key,settings FROM slg_private.studio_email_branding WHERE owner_id=$1::uuid AND template_key IN ('default',$2) ORDER BY CASE WHEN template_key='default' THEN 0 ELSE 1 END",[ownerId,key]);
 let design={...emailDesignDefaults};
 for(const row of rows)design={...design,...normalizeDesign(row.settings)};
 return design;
}
export function renderInquiryEmail({design,mode,locale,safeName,safeMessage}){
 const cfg={...emailDesignDefaults,...normalizeDesign(design)};
 const es=locale==="es",follow=mode==="follow_up";
 const hero=cfg.hero_asset_id?assetUrl(cfg.hero_asset_id):"https://gym.thelaunchera.com/self-love-gym/photos/"+(follow?"workouts.png":"contact.png");
 const logo=cfg.logo_asset_id?assetUrl(cfg.logo_asset_id):null;
 const heading=logo&&cfg.logo_visible?'<img src="'+esc(logo)+'" width="180" alt="Self Love Gym" style="display:block;width:180px;max-width:100%;height:auto;margin:0 auto;border:0">':'<strong style="display:block;font-size:18px;letter-spacing:3px;color:'+cfg.accent+'">SELF LOVE GYM</strong>';
 const heroAlt=es?(follow?"Entrenamientos de Self Love Gym":"Bienvenida a Self Love Gym"):(follow?"Self Love Gym workouts":"Welcome to Self Love Gym");
 const image=cfg.hero_visible?'<tr><td><img src="'+esc(hero)+'" width="600" alt="'+esc(heroAlt)+'" style="display:block;width:100%;max-width:600px;height:auto;border:0"></td></tr>':"";
 const visit=es?"Visita Self Love Gym":"Visit Self Love Gym",greeting=es?"Hola":"Hi",signoff=es?"Con cariño,":"Warmly,";
 return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:0;padding:24px 12px;background:'+cfg.background+';font-family:Arial,Helvetica,sans-serif;color:'+cfg.text+'"><tr><td align="center"><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:'+cfg.card+';border:1px solid #e9e1e3;border-radius:14px;overflow:hidden"><tr><td align="center" style="padding:20px 24px 14px">'+heading+'</td></tr>'+image+'<tr><td style="padding:26px 24px 30px"><p style="margin:0 0 12px;color:'+cfg.accent+';font-size:11px;font-weight:bold;letter-spacing:2px">SELF LOVE GYM</p><p style="margin:0 0 14px;font-size:16px;line-height:1.6;color:'+cfg.text+'">'+greeting+' '+safeName+',</p><div style="font-size:15px;line-height:1.75;color:'+cfg.text+';overflow-wrap:anywhere">'+safeMessage+'</div><p style="margin:22px 0 0;color:'+cfg.text+';font-size:14px;line-height:1.7">'+signoff+'<br><strong>Self Love Gym</strong></p><div style="height:1px;background:#eee4e8;margin:24px 0 15px"></div><p style="margin:0;font-size:11px;line-height:1.6;color:'+cfg.text+'"><a href="https://gym.thelaunchera.com/self-love-gym/" style="color:'+cfg.button+';text-decoration:underline">'+visit+'</a> · Move at your own pace.</p></td></tr></table></td></tr></table>';
}
function detectMime(bytes){
 if(bytes.length>7&&bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71&&bytes[4]===13&&bytes[5]===10&&bytes[6]===26&&bytes[7]===10)return "image/png";
 if(bytes.length>3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return "image/jpeg";
 if(bytes.length>12&&String.fromCharCode(...bytes.slice(0,4))==="RIFF"&&String.fromCharCode(...bytes.slice(8,12))==="WEBP")return "image/webp";
 return null;
}
export async function studioEmailAsset(request,env,query){
 if(request.method!=="GET"&&request.method!=="HEAD")return json({error:"Method not allowed"},405);
 if(env.SLG_APP_AUTH_RUNTIME==="staging"||env.STAGING_DATABASE_URL||!env.COACH_MEDIA)return json({error:"Not found"},404);
 const id=new URL(request.url).pathname.split("/").pop();
 if(!uuid.test(id||""))return json({error:"Not found"},404);
 try{
  const rows=await query("SELECT storage_key,mime_type FROM slg_private.studio_email_assets WHERE id=$1::uuid",[id]);
  if(rows.length!==1||!String(rows[0].storage_key).startsWith("studio-email-assets/"))return json({error:"Not found"},404);
  const obj=await env.COACH_MEDIA.get(rows[0].storage_key);
  if(!obj)return json({error:"Not found"},404);
  const h={"Content-Type":rows[0].mime_type,"Cache-Control":"public,max-age=86400","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'","Cross-Origin-Resource-Policy":"cross-origin"};
  return new Response(request.method==="HEAD"?null:obj.body,{status:200,headers:h});
 }catch{return json({error:"Asset unavailable"},503)}
}
export async function studioEmailDesignAction({request,env,query,ownerId}){
 if(request.method!=="POST")return json({error:"Method not allowed"},405);
 try{
  const raw=await request.text();
  if(raw.length>1700000)return json({error:"Image too large"},413);
  let body;try{body=JSON.parse(raw)}catch{return json({error:"Invalid request"},400)}
  const action=body?.action;
  if(action==="read"){
   const key=body.template_key??"default";if(!allowedKeys.has(key))return json({error:"Invalid template"},422);
   return json({ok:true,design:await readDesign(query,ownerId,key)});
  }
  if(action==="save"){
   const key=body.template_key;if(!allowedKeys.has(key))return json({error:"Invalid template"},422);
   let settings;try{settings=normalizeDesign(body.settings)}catch{return json({error:"Invalid design"},422)}
   for(const id of [settings.logo_asset_id,settings.hero_asset_id]){
    if(!id)continue;
    const owned=await query("SELECT 1 FROM slg_private.studio_email_assets WHERE id=$1::uuid AND owner_id=$2::uuid",[id,ownerId]);
    if(owned.length!==1)return json({error:"Image unavailable"},403);
   }
   await query("INSERT INTO slg_private.studio_email_branding(owner_id,template_key,settings) VALUES($1::uuid,$2,$3::jsonb) ON CONFLICT(owner_id,template_key) DO UPDATE SET settings=excluded.settings,updated_at=now()",[ownerId,key,JSON.stringify(settings)]);
   return json({ok:true,design:await readDesign(query,ownerId,key)});
  }
  if(action==="upload"){
   if(!env.COACH_MEDIA||env.SLG_APP_AUTH_RUNTIME==="staging"||env.STAGING_DATABASE_URL)return json({error:"Image upload unavailable"},503);
   const b64=body.data;
   if(typeof b64!=="string"||b64.length>1450000||!/^[A-Za-z0-9+/]+={0,2}$/.test(b64))return json({error:"Invalid image"},422);
   let bytes;try{const bin=atob(b64);bytes=Uint8Array.from(bin,c=>c.charCodeAt(0))}catch{return json({error:"Invalid image"},422)}
   const mime=detectMime(bytes);
   if(!mime||mime!==body.mime||bytes.length<100||bytes.length>1048576)return json({error:"Invalid image format or size"},422);
   const id=crypto.randomUUID(),key="studio-email-assets/"+ownerId+"/"+id;
   await env.COACH_MEDIA.put(key,bytes,{httpMetadata:{contentType:mime}});
   await query("INSERT INTO slg_private.studio_email_assets(id,owner_id,storage_key,mime_type,size_bytes) VALUES($1::uuid,$2::uuid,$3,$4,$5)",[id,ownerId,key,mime,bytes.length]);
   return json({ok:true,asset_id:id,url:assetUrl(id)});
  }
  return json({error:"Invalid action"},422);
 }catch{return json({error:"Email design unavailable"},503)}
}
export async function studioEmailStatusAction({request,env,query,ownerId}){
 if(request.method!=="POST")return json({error:"Method not allowed"},405);
 try{
  const body=await request.json();
  if(!uuid.test(body?.inquiry_id||""))return json({error:"Invalid inquiry"},422);
  const rows=await query("SELECT provider_id,accepted_at,created_at FROM slg_private.studio_email_attempts WHERE owner_id=$1::uuid AND inquiry_id=$2::uuid ORDER BY created_at DESC LIMIT 1",[ownerId,body.inquiry_id]);
  if(!rows.length)return json({ok:true,status:"none",delivery_confirmed:false});
  if(!rows[0].provider_id)return json({ok:true,status:"pending",delivery_confirmed:false});
  let state="accepted",providerAvailable=false;
  if(env.RESEND_API_KEY&&env.SLG_APP_AUTH_RUNTIME!=="staging"&&!env.STAGING_DATABASE_URL){
   try{
    const response=await fetch("https://api.resend.com/emails/"+encodeURIComponent(rows[0].provider_id),{method:"GET",headers:{Authorization:"Bearer "+env.RESEND_API_KEY},redirect:"manual",signal:AbortSignal.timeout(8000)});
    if(response.ok){
     const receipt=await response.json();
     const candidate=String(receipt?.last_event||receipt?.status||"").toLowerCase();
     if(["delivered","opened","clicked","sent","queued","delivery_delayed","bounced","failed","complained"].includes(candidate))state=candidate;
     providerAvailable=true;
    }
   }catch{}
  }
  return json({ok:true,status:state,provider_available:providerAvailable,delivery_confirmed:["delivered","opened","clicked"].includes(state),accepted_at:rows[0].accepted_at});
 }catch{return json({error:"Email status unavailable"},503)}
}
