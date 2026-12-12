// Recipient-specific bearer capability. Store only SHA-256 of the random token.
const tokenPattern=/^[a-f0-9]{64}$/;
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,"0")).join("");
export const hashToken=async token=>hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token))));
export async function createWorkoutLinks(files){
 return Promise.all(files.map(async f=>{const token=hex(crypto.getRandomValues(new Uint8Array(32)));return {mediaId:f.id,name:f.name,tokenHash:await hashToken(token),url:"https://slg-api.thelaunchera.workers.dev/coach/workout/download/"+token};}));
}
export const insertLinksSql=`WITH claim AS (
 SELECT id,coach_id FROM slg_private.coach_email_deliveries WHERE id=$1::uuid AND status='processing' AND attempt_count=1 AND resend_id IS NULL
), requested AS (SELECT * FROM jsonb_to_recordset($2::jsonb) AS j(media_id uuid,token_hash text))
INSERT INTO slg_private.coach_workout_download_links(delivery_id,media_id,token_hash)
 SELECT c.id,m.id,j.token_hash FROM claim c CROSS JOIN requested j JOIN public.slg_coach_media_requests m ON m.id=j.media_id
 WHERE m.coach_id=c.coach_id AND m.status='completed' AND m.storage_provider='r2' AND m.storage_verified_at IS NOT NULL
 RETURNING media_id::text`;
export async function persistWorkoutLinks(query,claim,links){
 const rows=await query(insertLinksSql,[claim.id,JSON.stringify(links.map(l=>({media_id:l.mediaId,token_hash:l.tokenHash})))]);
 return rows.length===links.length&&links.every(l=>rows.some(r=>r.media_id===l.mediaId));
}
export const downloadSql=`SELECT m.id::text,m.coach_id::text,m.file_name,m.mime_type,m.size_bytes,m.sha256,m.r2_object_key
 FROM slg_private.coach_workout_download_links l
 JOIN slg_private.coach_email_deliveries d ON d.id=l.delivery_id
 JOIN public.slg_coach_media_requests m ON m.id=l.media_id AND m.coach_id=d.coach_id
 JOIN public.coach_workspaces w ON w.user_id=d.coach_id
 WHERE l.token_hash=$1 AND l.revoked_at IS NULL AND l.expires_at>now()
 AND d.status='sent' AND d.resend_id IS NOT NULL AND m.status='completed' AND m.storage_provider='r2' AND m.storage_verified_at IS NOT NULL
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(w.workspace->'workouts') x
 CROSS JOIN LATERAL jsonb_array_elements(w.workspace->'clients') c
 WHERE x->>'id'=d.workout_id AND (x->>'target'='group' OR x->>'target'=c->>'id')
 AND lower(btrim(c->>'email'))=d.recipient AND lower(btrim(c->>'status'))='active'
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(x->'media') a WHERE a->>'request_id'=m.id::text))`;
const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex, nofollow","Content-Security-Policy":"default-src 'none'; sandbox"};
export async function handleWorkoutDownload(req,env,query){
 const unavailable=()=>new Response("This private download is unavailable or expired.",{status:404,headers});
 if(req.method!=="GET"||env.SLG_APP_AUTH_RUNTIME!=="production"||env.STAGING_DATABASE_URL||env.ENABLE_COACH_WORKOUT_LINKS!=="true")return unavailable();
 const token=new URL(req.url).pathname.split("/").pop();
 if(!tokenPattern.test(token))return unavailable();
 try{
  const rows=await query(downloadSql,[await hashToken(token)]);
  if(rows.length!==1)return unavailable();
  const f=rows[0],size=Number(f.size_bytes),key="coaches/"+f.coach_id+"/media/"+f.id+"/"+f.sha256;
  if(f.r2_object_key!==key||!Number.isSafeInteger(size)||size<12||size>104857600||!/^[a-f0-9]{64}$/.test(f.sha256))return unavailable();
  const o=await env.COACH_MEDIA.get(key);
  if(!o||o.size!==size||o.httpMetadata?.contentType!==f.mime_type||!o.checksums?.sha256||hex(new Uint8Array(o.checksums.sha256))!==f.sha256)return unavailable();
  const name=String(f.file_name).replace(/[^A-Za-z0-9._-]/g,"_").slice(0,140)||"workout";
  return new Response(o.body,{headers:{...headers,"Content-Type":"application/octet-stream","Content-Disposition":'attachment; filename="'+name+'"',"Content-Length":String(size)}});
 }catch{return unavailable();}
}
