// Provider-neutral private media upload contract. Authentication and metadata persistence
// are supplied by the Gym server, never by the browser. No Make or Supabase binary transport.
import { AwsClient } from "npm:aws4fetch@1.0.20";
const types:Record<string,string[]>={logo:["image/png","image/jpeg","image/webp"],photo:["image/png","image/jpeg","image/webp"],video:["video/mp4","video/quicktime","video/webm"],document:["application/pdf"]};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_MEDIA_BYTES=100*1024*1024;
export type MediaRequest={kind:string;file_name:string;mime_type:string;size_bytes:number;sha256:string};
export function validateMedia(input:MediaRequest){
 if(!input||!Object.hasOwn(types,input.kind)||!types[input.kind].includes(input.mime_type)||typeof input.file_name!=="string"||!input.file_name.trim()||input.file_name.length>140||/[\\/\x00-\x1f]/.test(input.file_name)||!Number.isSafeInteger(input.size_bytes)||input.size_bytes<12||input.size_bytes>MAX_MEDIA_BYTES||! /^[a-f0-9]{64}$/.test(input.sha256))throw Error("Invalid media metadata");
 return {...input,file_name:input.file_name.trim()};
}
export function privateMediaKey(coachId:string,requestId:string,hash:string){
 if(!uuid.test(coachId)||!uuid.test(requestId)||! /^[a-f0-9]{64}$/.test(hash))throw Error("Invalid private object identity");
 return "coaches/"+coachId.toLowerCase()+"/media/"+requestId.toLowerCase()+"/"+hash;
}
export function createPrivateMediaStorage(config:{endpoint:string;bucket:string;accessKeyId:string;secretAccessKey:string}){
 const endpoint=/^[a-f0-9]{32}$/i.test(config.endpoint)?new URL("https://"+config.endpoint+".r2.cloudflarestorage.com"):new URL(config.endpoint);
 if(endpoint.protocol!=="https:"||! /^[a-f0-9]{32}(?:\.(?:eu|us|fedramp))?\.r2\.cloudflarestorage\.com$/i.test(endpoint.hostname)||endpoint.username||endpoint.password||endpoint.port||endpoint.pathname!=="/"||endpoint.search||endpoint.hash||config.bucket!=="slg-coach-media"||!config.accessKeyId||!config.secretAccessKey)throw Error("Private storage configuration invalid");
 const aws=new AwsClient({accessKeyId:config.accessKeyId,secretAccessKey:config.secretAccessKey,service:"s3",region:"auto",retries:0});
 const url=(coachId:string,id:string,sha:string)=>endpoint.origin+"/"+config.bucket+"/"+privateMediaKey(coachId,id,sha);
 return {
 async prepare(coachId:string,id:string,metadata:MediaRequest){
  const m=validateMedia(metadata);
  // R2 validates the signed SHA-256 payload checksum. Browser cannot overwrite a completed object.
  const headers={"Content-Type":m.mime_type,"If-None-Match":"*","x-amz-checksum-sha256":btoa(String.fromCharCode(...Uint8Array.from(m.sha256.match(/../g)!,h=>parseInt(h,16))))};
  const signed=await aws.sign(new Request(url(coachId,id,m.sha256)+"?X-Amz-Expires=300",{method:"PUT",headers}),{aws:{signQuery:true,allHeaders:true}});
  return {upload_url:signed.url,headers,expires_in:300,object_key:privateMediaKey(coachId,id,m.sha256)};
 },
 async verify(coachId:string,id:string,metadata:MediaRequest){
  const m=validateMedia(metadata);
  const r=await aws.fetch(url(coachId,id,m.sha256),{method:"HEAD",headers:{"x-amz-checksum-mode":"ENABLED"},redirect:"error",signal:AbortSignal.timeout(10000)});
  const checksum=btoa(String.fromCharCode(...Uint8Array.from(m.sha256.match(/../g)!,h=>parseInt(h,16))));
  const ok=r.ok&&Number(r.headers.get("content-length"))===m.size_bytes&&r.headers.get("content-type")===m.mime_type&&r.headers.get("x-amz-checksum-sha256")===checksum;
  await r.body?.cancel();
  return {verified:ok,object_key:privateMediaKey(coachId,id,m.sha256)};
 }
 };
}
