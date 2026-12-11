// Pure preflight for explicit workout delivery. No DB writes or provider requests.
// Inputs must be loaded server-side for the authenticated canonical coach.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const email=v=>typeof v==="string"&&v.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v);
const clean=v=>typeof v==="string"?v.trim():"";
const norm=v=>clean(v).toLowerCase();
const types={photo:["image/png","image/jpeg","image/webp"],video:["video/mp4","video/quicktime","video/webm"],document:["application/pdf"]};
const blocked=reason=>({ok:false,reason});
export function planCoachWorkoutDelivery({coachId,coachEmail,workspace,workoutId,locale,mediaRows,receipts}={}){
 if(!uuid.test(coachId??"")||!email(norm(coachEmail))||!["en","es"].includes(locale)||!clean(workoutId)||workoutId!==clean(workoutId)||workoutId.length>128||!Array.isArray(workspace?.workouts)||!Array.isArray(workspace?.clients)||!Array.isArray(mediaRows)||!Array.isArray(receipts))return blocked("invalid_input");
 const workouts=workspace.workouts.filter(w=>w?.id===workoutId);
 if(workouts.length!==1)return blocked("workout_not_unique");
 const w=workouts[0],subject=clean(w.title),body=clean(w.details);
 if(!subject||subject.length>120||/[\r\n]/.test(subject)||!body||body.length>20000||!clean(w.target)||w.target!==clean(w.target))return blocked("invalid_content");
 let videoUrl="";
 if(w.videoLink!==undefined&&w.videoLink!==""){
  try{
   const u=new URL(w.videoLink);
   if(u.protocol!=="https:"||u.username||u.password||u.port||u.hash)throw Error();
   const id=u.hostname==="youtu.be"?u.pathname.slice(1):["youtube.com","www.youtube.com","m.youtube.com"].includes(u.hostname)&&u.pathname==="/watch"?u.searchParams.get("v"):"";
   if(!/^[A-Za-z0-9_-]{11}$/.test(id??""))throw Error();
   videoUrl="https://www.youtube.com/watch?v="+id;
  }catch{return blocked("invalid_video_link")}
 }
 const ids=new Set();
 for(const c of workspace.clients){if(!clean(c?.id)||c.id!==clean(c.id)||ids.has(c.id))return blocked("ambiguous_client");ids.add(c.id)}
 if(w.target!=="group"&&!ids.has(w.target))return blocked("client_not_found");
 const recipients=[...new Set(workspace.clients.filter(c=>(w.target==="group"||c.id===w.target)&&norm(c.status)==="active").map(c=>norm(c.email)).filter(e=>email(e)&&e!==norm(coachEmail)))];
 if(!recipients.length||recipients.length>100)return blocked("invalid_recipient_count");
 const media=w.media===undefined?[]:w.media;
 if(!Array.isArray(media))return blocked("invalid_media");
 const seen=new Set(),files=[];
 for(const m of media){
  if(!uuid.test(m?.request_id??"")||seen.has(m.request_id)||!Object.hasOwn(types,m.kind))return blocked("invalid_media");
  seen.add(m.request_id);
  const found=mediaRows.filter(r=>r?.id===m.request_id);
  if(found.length!==1)return blocked("media_not_unique");
  const f=found[0];
  if(f.coach_id!==coachId||f.kind!==m.kind||f.storage_provider!=="r2"||f.status!=="completed"||!Number.isFinite(Date.parse(f.storage_verified_at??""))||!types[m.kind].includes(f.mime_type)||!Number.isSafeInteger(f.size_bytes)||f.size_bytes<12||f.size_bytes>104857600||!/^[a-f0-9]{64}$/.test(f.sha256??"")||!clean(f.file_name)||f.file_name.length>140||/[\\/\x00-\x1f]/.test(f.file_name))return blocked("media_not_verified");
  const key="coaches/"+coachId.toLowerCase()+"/media/"+f.id.toLowerCase()+"/"+f.sha256;
  if(f.r2_object_key!==key)return blocked("media_identity_mismatch");
  files.push({id:f.id,kind:f.kind,name:f.file_name,mime:f.mime_type,size:f.size_bytes,sha256:f.sha256,key});
 }
 const prior=new Map();
 for(const row of receipts){
  if(row?.coach_id!==coachId||row.workout_id!==workoutId||!email(norm(row.recipient))||prior.has(norm(row.recipient)))return blocked("ambiguous_receipt");
  prior.set(norm(row.recipient),row);
 }
 // Never automatically replay ANY historical attempt, even a failed one.
 const skipped=recipients.filter(r=>prior.has(r));
 return {ok:true,coachId,workoutId,locale,subject,body,videoUrl,files,recipients:recipients.filter(r=>!prior.has(r)),skipped};
}
// Physical object verification is injected by the existing private media Worker.
// A metadata-only plan is not permission to send or expose any private object.
export async function verifyWorkoutObjects(plan,head){
 if(!plan?.ok||!Array.isArray(plan.files)||typeof head!=="function")return false;
 try{
  for(const f of plan.files){
   const o=await head(f.key);
   if(!o||o.size!==f.size||o.httpMetadata?.contentType!==f.mime||!o.checksums?.sha256)return false;
   const digest=Array.from(new Uint8Array(o.checksums.sha256),b=>b.toString(16).padStart(2,"0")).join("");
   if(digest!==f.sha256)return false;
  }
  return true;
 }catch{return false}
}
