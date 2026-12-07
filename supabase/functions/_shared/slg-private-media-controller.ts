// Server-side upload controller. Integrate with verified Gym identity and a
// durable Neon repository; never accept a coach id or approval from JSON.
import {validateMedia,privateMediaKey,type MediaRequest} from "./slg-private-r2.ts";
type Identity={coachId:string;approved:boolean};
type Receipt=MediaRequest&{id:string;coachId:string;status:"pending"|"completed";verified:boolean};
type Repository={
 reserve(coachId:string,metadata:MediaRequest):Promise<Receipt>;
 findOwned(coachId:string,id:string):Promise<Receipt|null>;
 completeOwned(coachId:string,id:string,objectKey:string):Promise<Receipt>;
};
type Storage={
 prepare(coachId:string,id:string,m:MediaRequest):Promise<{upload_url:string;headers:Record<string,string>;expires_in:number;object_key:string}>;
 verify(coachId:string,id:string,m:MediaRequest):Promise<{verified:boolean;object_key:string}>;
};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function handlePrivateMediaUpload(identity:Identity|null,input:Record<string,unknown>,repo:Repository,storage:Storage){
 if(!identity||!uuid.test(identity.coachId)||identity.approved!==true)return {status:403,body:{error:"Coach access required"}};
 const coachId=identity.coachId.toLowerCase();
 if(!input||typeof input!=="object"||Array.isArray(input))return {status:400,body:{error:"Invalid request"}};
 const own=(row:Receipt|null):row is Receipt=>!!row&&row.coachId.toLowerCase()===coachId&&uuid.test(row.id);
 const done=(row:Receipt)=>({status:200,body:{request_id:row.id,status:"completed",verified:true}});
 if(input.action==="r2_prepare"){
  if(Object.keys(input).some(k=>!["action","kind","file_name","mime_type","size_bytes","sha256"].includes(k)))return {status:400,body:{error:"Invalid fields"}};
  let metadata:MediaRequest;
  try{metadata=validateMedia(input as unknown as MediaRequest);}catch{return {status:400,body:{error:"Invalid media metadata"}};}
  const row=await repo.reserve(coachId,metadata);
  if(!own(row)||row.sha256!==metadata.sha256||row.size_bytes!==metadata.size_bytes||row.mime_type!==metadata.mime_type||row.kind!==metadata.kind||row.file_name!==metadata.file_name)return {status:409,body:{error:"Upload identity conflict"}};
  if(row.status==="completed"&&row.verified)return done(row);
  if(row.status!=="pending")return {status:409,body:{error:"Upload unavailable"}};
  const prepared=await storage.prepare(coachId,row.id,metadata);
  if(prepared.object_key!==privateMediaKey(coachId,row.id,metadata.sha256))return {status:503,body:{error:"Storage identity mismatch"}};
  return {status:200,body:{...prepared,request_id:row.id,status:"pending"}};
 }
 if(input.action==="r2_confirm"){
  if(Object.keys(input).some(k=>!["action","request_id"].includes(k))||typeof input.request_id!=="string"||!uuid.test(input.request_id))return {status:400,body:{error:"Invalid request"}};
  const row=await repo.findOwned(coachId,input.request_id);
  if(!own(row)||row.id.toLowerCase()!==input.request_id.toLowerCase())return {status:404,body:{error:"Not found"}};
  if(row.status==="completed"&&row.verified)return done(row);
  if(row.status!=="pending")return {status:409,body:{error:"Upload unavailable"}};
  const checked=await storage.verify(coachId,row.id,row);
  if(!checked.verified||checked.object_key!==privateMediaKey(coachId,row.id,row.sha256))return {status:409,body:{error:"Upload not verified",status:"pending"}};
  const saved=await repo.completeOwned(coachId,row.id,checked.object_key);
  if(!own(saved)||saved.id!==row.id||saved.status!=="completed"||!saved.verified)return {status:503,body:{error:"Receipt not persisted"}};
  return done(saved);
 }
 return {status:400,body:{error:"Unsupported action"}};
}
