import {neon} from "@neondatabase/serverless";
import type {MediaRequest} from "./storage";
import type {Repository,Receipt} from "./media-controller";
// Auth and application queries execute with database credentials owned by the Worker.
// Never accept coach_id from client-side JSON. Callers must authenticate first.
export function createNeonRepository(url:string):Repository & {query:(sql:string,values:unknown[])=>Promise<{rows:Array<{historical_coach_id:string}>}>}{
 if(!url||!url.startsWith("postgresql://"))throw Error("Missing private Neon connection");
 const sql=neon(url,{fullResults:true});
 const query=async (statement:string,values:unknown[])=>{
  const result=await sql.query(statement,values);
  return {rows:result.rows as Array<{historical_coach_id:string}>};
 };
 const normalize=(r:Record<string,unknown>):Receipt=>({
  id:String(r.id),coachId:String(r.coach_id),kind:String(r.kind),file_name:String(r.file_name),
  mime_type:String(r.mime_type),size_bytes:Number(r.size_bytes),sha256:String(r.sha256),
  status:r.status==="completed"?"completed":r.status==="pending"?"pending":(()=>{throw Error("Inactive upload reservation")})(),
  verified:r.status==="completed"&&r.storage_provider==="r2"&&r.storage_verified_at!=null
 });
 const select="select id,coach_id,kind,file_name,mime_type,size_bytes,sha256,status,storage_provider,storage_verified_at from public.slg_coach_media_requests";
 return {
  query,
  async reserve(coachId:string,m:MediaRequest){
   const result=await sql.query(`insert into public.slg_coach_media_requests (coach_id,action,status,kind,file_name,mime_type,size_bytes,sha256,transfer_mode,storage_provider)
    values ($1::uuid,'upload','pending',$2,$3,$4,$5,$6,'direct_r2','r2')
    on conflict (coach_id,sha256) where action='upload' and status<>'failed'
    do nothing returning id,coach_id,kind,file_name,mime_type,size_bytes,sha256,status,storage_provider,storage_verified_at`,
    [coachId,m.kind,m.file_name,m.mime_type,m.size_bytes,m.sha256]);
   const rows=result.rows.length?result.rows:(await sql.query(`${select} where coach_id=$1::uuid and sha256=$2 and action='upload' and transfer_mode='direct_r2' and status in ('pending','completed') limit 2`,[coachId,m.sha256])).rows;
   if(rows.length!==1)throw Error("Unique upload reservation unavailable");
   return normalize(rows[0] as Record<string,unknown>);
  },
  async findOwned(coachId:string,id:string){
   const result=await sql.query(`${select} where coach_id=$1::uuid and id=$2::uuid and transfer_mode='direct_r2' and status in ('pending','completed') limit 2`,[coachId,id]);
   return result.rows.length===1?normalize(result.rows[0] as Record<string,unknown>):null;
  },
  async completeOwned(coachId:string,id:string,key:string){
   const result=await sql.query(`update public.slg_coach_media_requests set status='completed',completed_at=now(),
    storage_provider='r2',storage_verified_at=now(),r2_object_key=$3
    where coach_id=$1::uuid and id=$2::uuid and status='pending' and transfer_mode='direct_r2' and content_base64 is null
    returning id,coach_id,kind,file_name,mime_type,size_bytes,sha256,status,storage_provider,storage_verified_at`,[coachId,id,key]);
   if(result.rows.length!==1)throw Error("Confirmation failed or already completed");
   return normalize(result.rows[0] as Record<string,unknown>);
  }
 };
}
