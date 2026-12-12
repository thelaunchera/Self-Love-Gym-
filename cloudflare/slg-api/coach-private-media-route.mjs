// Use only the existing production slg-api connection and fixed, owner-scoped RPCs.
// No browser-supplied SQL, no new credentials, no legacy upload fallback.
import {privateMediaRequest} from "../../workers/slg-coach-media/transport-core.ts";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function handleCoachPrivateMedia(request,env,{authenticate,query}){
 const normalize=r=>({id:String(r.id),coachId:String(r.coach_id),kind:r.kind,file_name:r.file_name,mime_type:r.mime_type,size_bytes:Number(r.size_bytes),sha256:r.sha256,status:r.status,verified:r.status==="completed"&&r.storage_provider==="r2"&&r.storage_verified_at!=null});
 const one=rows=>{if(rows.length!==1)throw Error("Private media receipt unavailable");return normalize(rows[0]);};
 const repository=()=>({
  reserve:async(subject,m)=>one(await query("select * from slg_media_api.reserve_media($1::uuid,$2,$3,$4,$5::bigint,$6)",[subject,m.kind,m.file_name,m.mime_type,m.size_bytes,m.sha256])),
  findOwned:async(subject,id)=>{const rows=await query("select * from slg_media_api.find_media($1::uuid,$2::uuid)",[subject,id]);return rows.length===1?normalize(rows[0]):null;},
  completeOwned:async(subject,id,key)=>one(await query("select * from slg_media_api.complete_media($1::uuid,$2::uuid,$3)",[subject,id,key]))
 });
 const auth=()=>async req=>{
  const subject=await authenticate(req);
  if(!uuid.test(subject??""))return null;
  const owners=await query("select historical_coach_id from slg_media_api.resolve_coach($1::uuid)",[subject]);
  if(owners.length!==1||!uuid.test(owners[0].historical_coach_id??""))return null;
  return {coachId:owners[0].historical_coach_id,neonUserId:subject,approved:true};
 };
 return privateMediaRequest(request,{...env,SLG_MEDIA_ENABLED:env.ENABLE_COACH_PRIVATE_MEDIA==="true"&&env.SLG_APP_AUTH_RUNTIME==="production"&&!env.STAGING_DATABASE_URL?"true":"false"},{repository,auth});
}
