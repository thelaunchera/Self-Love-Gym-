// Worker-local controller; no Supabase or Make dependency.
import {validateMedia,privateMediaKey,type MediaRequest} from "./storage";
export type Identity={coachId:string;approved:boolean};
export type Receipt=MediaRequest&{id:string;coachId:string;status:"pending"|"completed";verified:boolean};
export type Repository={
 reserve(coachId:string,m:MediaRequest):Promise<Receipt>;
 findOwned(coachId:string,id:string):Promise<Receipt|null>;
 completeOwned(coachId:string,id:string,key:string):Promise<Receipt>;
};
export type Storage={
 prepare(coachId:string,id:string,m:MediaRequest):Promise<{upload_url:string;headers:Record<string,string>;expires_in:number;object_key:string}>;
 verify(coachId:string,id:string,m:MediaRequest):Promise<{verified:boolean;object_key:string}>;
};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function handlePrivateMediaUpload(identity:Identity|null,input:Record<string,unknown>,repo:Repository,storage:Storage){
 if(!identity?.approved||!uuid.test(identity.coachId))return {status:403,body:{error:"Coach authorization required"}};
 const coachId=identity.coachId.toLowerCase();
 if(!input||Array.isArray(input)||typeof input!=="object")return {status:400,body:{error:"Invalid request"}};
 const own=(row:Receipt|null):row is Receipt=>!!row&&uuid.test(row.id)&&row.coachId.toLowerCase()===coachId;
 const done=(row:Receipt)=>({status:200,body:{status:"completed",verified:true,request_id:row.id}});
 if(input.action==="r2_prepare"){
  if(Object.keys(input).some(k=>!["action","kind","file_name","mime_type","size_bytes","sha256"].includes(k)))return {status:400,body:{error:"Unexpected field"}};
  let m:MediaRequest;
  try{m=validateMedia(input as unknown as MediaRequest);}catch{return {status:400,body:{error:"Invalid media metadata"}};}
  const row=await repo.reserve(coachId,m);
  if(!own(row)||row.sha256!==m.sha256||row.file_name!==m.file_name||row.kind!==m.kind||row.size_bytes!==m.size_bytes||row.mime_type!==m.mime_type)return {status:409,body:{error:"Ownership or metadata conflict"}};
  if(row.status==="completed"&&row.verified)return done(row);
  if(row.status!=="pending")return {status:409,body:{error:"Upload not pending"}};
  const prepared=await storage.prepare(coachId,row.id,m);
  if(prepared.object_key!==privateMediaKey(coachId,row.id,m.sha256))return {status:503,body:{error:"Storage key mismatch"}};
  return {status:200,body:{...prepared,request_id:row.id,status:"pending"}};
 }
 if(input.action==="r2_confirm"){
  if(Object.keys(input).some(k=>!["action","request_id"].includes(k))||typeof input.request_id!=="string"||!uuid.test(input.request_id))return {status:400,body:{error:"Invalid request"}};
  const row=await repo.findOwned(coachId,input.request_id);
  if(!own(row)||row.id!==input.request_id.toLowerCase())return {status:404,body:{error:"Not found"}};
  if(row.status==="completed"&&row.verified)return done(row);
  if(row.status!=="pending")return {status:409,body:{error:"Upload not pending"}};
  const verified=await storage.verify(coachId,row.id,row);
  if(!verified.verified||verified.object_key!==privateMediaKey(coachId,row.id,row.sha256))return {status:409,body:{error:"File integrity not verified"}};
  const saved=await repo.completeOwned(coachId,row.id,verified.object_key);
  if(!own(saved)||!saved.verified||saved.status!=="completed")return {status:503,body:{error:"Confirmation not persisted"}};
  return done(saved);
 }
 return {status:400,body:{error:"Unsupported action"}};
}
