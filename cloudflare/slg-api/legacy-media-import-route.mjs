// One-time owner-only private import. Never fetch arbitrary URLs or accept an owner from JSON.
const origin="https://gym.thelaunchera.com";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const sha=/^[a-f0-9]{64}$/;
const types={logo:["image/png","image/jpeg","image/webp"],photo:["image/png","image/jpeg","image/webp"],video:["video/mp4","video/quicktime","video/webm"],document:["application/pdf"]};
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, PUT, OPTIONS","Access-Control-Allow-Headers":"authorization, content-type","Cache-Control":"no-store","Vary":"Origin"};
const json=(body,status=200)=>Response.json(body,{status,headers});
export const importOwnerSql=`SELECT a.id::text AS "ownerId" FROM slg_private.auth_identity_map m
 JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id JOIN public.app_admins d ON d.user_id=a.id
 WHERE m.neon_auth_user_id=$1::uuid AND m.mapping_status='verified' AND u."emailVerified"=true AND coalesce(u.banned,false)=false
 AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(u.email))
 AND (SELECT count(*) FROM slg_private.auth_identity_map WHERE legacy_user_id=a.id)=1
 AND (SELECT count(*) FROM slg_private.auth_identity_map WHERE neon_auth_user_id=u.id)=1
 AND (SELECT count(*) FROM neon_auth."user" WHERE lower(btrim(email))=lower(btrim(u.email)))=1 LIMIT 2`;
const eligible=`r.coach_id=$1::uuid AND r.action='upload' AND r.status='completed' AND r.storage_provider='legacy' AND r.transfer_mode IN ('legacy_queue','direct_make') AND r.drive_file_id IS NOT NULL AND r.content_base64 IS NULL AND r.r2_object_key IS NULL AND r.storage_verified_at IS NULL AND r.sha256 ~ '^[a-f0-9]{64}$' AND r.size_bytes BETWEEN 12 AND 15728640`;
export const importListSql=`SELECT r.id::text,r.kind,r.file_name,r.mime_type,r.size_bytes,r.sha256 FROM public.slg_coach_media_requests r JOIN public.coach_drive_folders f ON f.coach_id=r.coach_id WHERE ${eligible} ORDER BY r.created_at,r.id LIMIT 100`;
export const importRowSql=`SELECT r.id::text,r.kind,r.file_name,r.mime_type,r.size_bytes,r.sha256,r.drive_file_id,r.transfer_mode,f.folder_id FROM public.slg_coach_media_requests r JOIN public.coach_drive_folders f ON f.coach_id=r.coach_id WHERE ${eligible} AND r.id=$2::uuid LIMIT 2`;
export const importCommitSql=`SELECT slg_private.commit_verified_legacy_media($1::uuid,$2::uuid,$3,$4,$5,$6,$7::integer,$8,$9) AS committed`;
const valid=r=>uuid.test(r?.id??"")&&Object.hasOwn(types,r.kind)&&types[r.kind].includes(r.mime_type)&&Number.isSafeInteger(r.size_bytes)&&r.size_bytes>=12&&r.size_bytes<=15728640&&sha.test(r.sha256??"")&&typeof r.file_name==="string"&&r.file_name.length>=1&&r.file_name.length<=140&&!/[\\/\x00-\x1f]/.test(r.file_name);
const hashHex=buffer=>Array.from(new Uint8Array(buffer),x=>x.toString(16).padStart(2,"0")).join("");
const matches=(o,r)=>!!o&&o.size===r.size_bytes&&o.httpMetadata?.contentType===r.mime_type&&!!o.checksums?.sha256&&hashHex(o.checksums.sha256)===r.sha256;
export async function handleLegacyMediaImport(req,env,{authenticate,query}={}){
 const path=new URL(req.url).pathname;
 const id=/^\/coach\/media\/legacy-import\/([a-f0-9-]{36})$/i.exec(path)?.[1]?.toLowerCase();
 const list=path==="/coach/media/legacy-import";
 if(!list&&!id)return json({error:"Not found"},404);
 if(req.headers.get("Origin")!==origin)return json({error:"Origin denied"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if((list&&req.method!=="POST")||(!list&&req.method!=="PUT"))return json({error:"Method not allowed"},405);
 if(env.ENABLE_SLG_LEGACY_MEDIA_IMPORT!=="true"||env.SLG_APP_AUTH_RUNTIME!=="production"||env.STAGING_DATABASE_URL||typeof env.COACH_MEDIA?.head!=="function"||typeof env.COACH_MEDIA?.put!=="function")return json({error:"Import unavailable"},503);
 try{
  const subject=await authenticate(req);
  if(!uuid.test(subject??""))return json({error:"Unauthorized"},401);
  const owners=await query(importOwnerSql,[subject]);
  if(owners.length!==1||!uuid.test(owners[0].ownerId))return json({error:"Forbidden"},403);
  const owner=owners[0].ownerId;
  if(list){
   const rows=await query(importListSql,[owner]);
   // Do not expose original Drive IDs, folders or R2 keys to the client.
   return json({ok:true,ownerId:owner,items:rows.filter(valid).map(r=>({id:r.id,kind:r.kind,name:r.file_name,mime:r.mime_type,size:r.size_bytes,sha256:r.sha256}))});
  }
  if(!uuid.test(id))return json({error:"Invalid media ID"},400);
  const rows=await query(importRowSql,[owner,id]);
  if(rows.length!==1||!valid(rows[0])||rows[0].id!==id)return json({error:"Eligible original not found"},404);
  const r=rows[0];
  if(!req.body||req.headers.get("content-type")!==r.mime_type||req.headers.get("content-length")!==String(r.size_bytes))return json({error:"File metadata mismatch"},409);
  // Exact content hash is the identity of the original; no trust in client filename or Drive ID.
  // Bounded stream prevents an oversized or dishonest request from consuming unbounded memory.
  const reader=req.body.getReader();const bytes=new Uint8Array(r.size_bytes);let n=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;if(n+value.length>bytes.length){await reader.cancel();return json({error:"File size mismatch"},409)}bytes.set(value,n);n+=value.length}}finally{reader.releaseLock()}
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  if(n!==bytes.length||hashHex(digest)!==r.sha256)return json({error:"Original bytes mismatch"},409);
  const key="coaches/"+owner+"/media/"+id+"/"+r.sha256;
  const existing=await env.COACH_MEDIA.head(key);
  if(existing&&!matches(existing,r))return json({error:"Existing private object conflict"},409);
  if(!existing)await env.COACH_MEDIA.put(key,bytes,{sha256:digest,onlyIf:new Headers({"If-None-Match":"*"}),httpMetadata:{contentType:r.mime_type}});
  if(!matches(await env.COACH_MEDIA.head(key),r))return json({error:"Private object verification failed"},503);
  const committed=await query(importCommitSql,[owner,id,r.drive_file_id,r.folder_id,r.transfer_mode,r.sha256,r.size_bytes,r.mime_type,key]);
  if(committed.length!==1||committed[0].committed!==true)return json({error:"Receipt not confirmed; original preserved"},503);
  return json({ok:true,id,verified:true,storage:"r2"});
 }catch{return json({error:"Private import unavailable; original preserved"},503)}
}
