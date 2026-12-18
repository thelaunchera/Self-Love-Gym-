// Opt-in private snapshot transport. The worker supplies the verified owner.
// No polling, analytics, email, or external services. Compare-and-swap prevents lost updates.
const APPS=new Set(["self-love-gym-free","better-eating"]);
const LIMIT=262144;
const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const revision=x=>Number.isSafeInteger(x)&&x>=0&&x<2147483647;
const date=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+"T00:00:00Z"))&&new Date(x+"T00:00:00Z").toISOString().slice(0,10)===x;
const safeKey=x=>typeof x==="string"&&x.length>0&&x.length<=120&&!["__proto__","prototype","constructor"].includes(x);
const slug=x=>safeKey(x)&&/^[a-z0-9][a-z0-9-]*$/.test(x);
const text=(x,max)=>typeof x==="string"&&x.length<=max;
const list=(x,max,test)=>Array.isArray(x)&&x.length<=max&&x.every(test);
const map=(x,max,key,val)=>object(x)&&Object.keys(x).length<=max&&Object.entries(x).every(([k,v])=>key(k)&&val(v));
const slot=x=>["breakfast","lunch","dinner","snack"].includes(x);
const reset=x=>["wash","protein","snack","water"].includes(x);
const bool=x=>typeof x==="boolean";
const amount=x=>Number.isInteger(x)&&x>=1&&x<=8;
export function validSnapshot(appId,p){
 if(appId==="self-love-gym-free")return exact(p,["format","logs","favorites"])&&p.format==="slg-progress-v1"&&list(p.logs,20000,l=>exact(l,["date","program","at"])&&date(l.date)&&slug(l.program)&&Number.isSafeInteger(l.at)&&l.at>0&&l.at<=Date.now()+86400000)&&list(p.favorites,100,slug);
 if(appId!=="better-eating"||!exact(p,["format","data"])||p.format!=="slg-eating-backup-v1")return false;
 const d=p.data;
 return exact(d,["plans","portions","fridge","favorites","checked","custom","reset","notes"])
  &&map(d.plans,10000,date,v=>map(v,4,slot,slug))
  &&map(d.portions,10000,date,v=>map(v,4,slot,amount))
  &&list(d.fridge,200,safeKey)&&list(d.favorites,200,slug)
  &&map(d.checked,2000,date,v=>map(v,200,safeKey,bool))
  &&map(d.custom,2000,date,v=>list(v,500,i=>object(i)&&Object.keys(i).every(k=>["name","done","recipeIngredient"].includes(k))&&text(i.name,2000)&&i.name.trim().length>0&&bool(i.done)&&(i.recipeIngredient===undefined||bool(i.recipeIngredient))))
  &&map(d.reset,2000,date,v=>map(v,4,reset,bool))
  &&map(d.notes,2000,date,v=>text(v,1200));
}
const result=(status,body)=>({status,body});
const ok=body=>result(200,{ok:true,...body});
const conflict=()=>result(409,{error:"Progress changed on another device",code:"revision_conflict"});
export const readSql='SELECT revision,updated_at,CASE WHEN revision=$3::integer THEN NULL ELSE snapshot END AS snapshot FROM slg_private.free_app_progress WHERE owner_id=$1::uuid AND app_id=$2';
export const insertSql='INSERT INTO slg_private.free_app_progress(owner_id,app_id,revision,snapshot) VALUES($1::uuid,$2,1,$3::jsonb) ON CONFLICT(owner_id,app_id) DO NOTHING RETURNING revision,updated_at';
export const updateSql='UPDATE slg_private.free_app_progress SET snapshot=$3::jsonb,revision=revision+1,updated_at=now() WHERE owner_id=$1::uuid AND app_id=$2 AND revision=$4::integer RETURNING revision,updated_at';
export async function handleFreeAppProgress(req,owner,query){
 const raw=await req.text();
 if(new TextEncoder().encode(raw).length>LIMIT)return result(413,{error:"Progress exceeds limit"});
 let body;try{body=JSON.parse(raw)}catch{return result(400,{error:"Invalid request"})}
 if(!object(body)||!APPS.has(body.appId))return result(400,{error:"Invalid request"});
 const {appId,action}=body;
 if(action==="read"){
  if(!exact(body,["appId","action","knownRevision"])||!revision(body.knownRevision))return result(400,{error:"Invalid request"});
 }else if(action==="save"){
  if(!exact(body,["appId","action","expectedRevision","snapshot"])||!revision(body.expectedRevision)||!validSnapshot(appId,body.snapshot))return result(400,{error:"Invalid progress"});
 }else return result(400,{error:"Invalid request"});
 const products=await query("SELECT id FROM public.slg_product_settings WHERE id=$1 AND public_status='published' AND access_requires_auth=true AND access_mode='free'",[appId]);
 if(products.length!==1)return result(404,{error:"App unavailable"});
 if(action==="read"){
  const rows=await query(readSql,[owner,appId,body.knownRevision]);
  if(rows.length>1)throw Error("Ambiguous progress");
  if(!rows.length)return ok({revision:0,snapshot:null,unchanged:body.knownRevision===0});
  const r=rows[0];
  return ok({revision:r.revision,updatedAt:r.updated_at,snapshot:r.snapshot,unchanged:r.revision===body.knownRevision});
 }
 const params=[owner,appId,JSON.stringify(body.snapshot)];
 const rows=body.expectedRevision===0?await query(insertSql,params):await query(updateSql,[...params,body.expectedRevision]);
 if(rows.length===0)return conflict();
 if(rows.length!==1)throw Error("Ambiguous progress");
 return ok({revision:rows[0].revision,updatedAt:rows[0].updated_at});
}
