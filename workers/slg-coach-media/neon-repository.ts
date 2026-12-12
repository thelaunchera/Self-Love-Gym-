import {neon} from "@neondatabase/serverless";
import type {MediaRequest} from "./storage";
import type {Repository,Receipt} from "./media-controller";
// Auth and application queries execute with database credentials owned by the Worker.
// Never accept coach_id from client-side JSON. Callers must authenticate first.
export function createNeonRepository(url:string):Repository & {query:(sql:string,values:unknown[])=>Promise<{rows:Array<{historical_coach_id:string}>}>}{
 if(!url||!url.startsWith("postgresql://"))throw Error("Missing private Neon connection");
 const target=new URL(url);
 if(target.hostname.replace("-pooler.",".")!=="ep-soft-rice-beei6dq0.c-9.us-east-2.aws.neon.tech"||target.pathname!=="/neondb"||decodeURIComponent(target.username)!=="slg_media_worker"||!target.password||target.hash)throw Error("Invalid private Neon connection");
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
 return {
  query,
  async reserve(subject:string,m:MediaRequest){
   const result=await sql.query("select * from slg_media_api.reserve_media($1::uuid,$2,$3,$4,$5::bigint,$6)",[subject,m.kind,m.file_name,m.mime_type,m.size_bytes,m.sha256]);
   if(result.rows.length!==1)throw Error("Unique upload reservation unavailable");
   return normalize(result.rows[0] as Record<string,unknown>);
  },
  async findOwned(subject:string,id:string){
   const result=await sql.query("select * from slg_media_api.find_media($1::uuid,$2::uuid)",[subject,id]);
   return result.rows.length===1?normalize(result.rows[0] as Record<string,unknown>):null;
  },
  async completeOwned(subject:string,id:string,key:string){
   const result=await sql.query("select * from slg_media_api.complete_media($1::uuid,$2::uuid,$3)",[subject,id,key]);
   if(result.rows.length!==1)throw Error("Confirmation unavailable");
   return normalize(result.rows[0] as Record<string,unknown>);
  }
 };
}
