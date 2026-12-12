import {privateMediaKey,validateMedia,type MediaRequest} from "./storage.ts";
// Native R2 binding checks SHA-256 on the received stream. No buffering in the Worker.
type ObjectInfo={size:number;httpMetadata?:{contentType?:string};checksums?:{sha256?:ArrayBuffer}};
export type PrivateBucket={put(key:string,body:ReadableStream,options:{sha256:ArrayBuffer;onlyIf:Headers;httpMetadata:{contentType:string}}):Promise<ObjectInfo|null>;head(key:string):Promise<ObjectInfo|null>;get(key:string):Promise<(ObjectInfo & {body:ReadableStream})|null>};
const bytes=(sha:string)=>Uint8Array.from(sha.match(/../g)!,x=>parseInt(x,16)).buffer;
export function matchesObject(obj:ObjectInfo|null,m:MediaRequest){
 return !!obj&&obj.size===m.size_bytes&&obj.httpMetadata?.contentType===m.mime_type&&!!obj.checksums?.sha256&&Array.from(new Uint8Array(obj.checksums.sha256),x=>x.toString(16).padStart(2,"0")).join("")===m.sha256;
}
export async function writeVerifiedObject(bucket:PrivateBucket,coachId:string,id:string,metadata:MediaRequest,request:Request){
 const m=validateMedia(metadata),key=privateMediaKey(coachId,id,m.sha256);
 if(request.method!=="PUT"||!request.body||request.headers.get("content-type")!==m.mime_type||request.headers.get("content-length")!==String(m.size_bytes))throw Error("Upload metadata mismatch");
 const existing=await bucket.head(key);
 if(existing){if(!matchesObject(existing,m))throw Error("Existing object conflict");return key;}
 const obj=await bucket.put(key,request.body,{sha256:bytes(m.sha256),onlyIf:new Headers({"If-None-Match":"*"}),httpMetadata:{contentType:m.mime_type}});
 if(!matchesObject(obj??await bucket.head(key),m))throw Error("R2 checksum or size mismatch");
 return key;
}
