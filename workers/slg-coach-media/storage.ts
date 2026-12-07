// Storage contract. R2 signing/verification implementation is a separate safety gate.
const types:Record<string,string[]>={logo:["image/png","image/jpeg","image/webp"],photo:["image/png","image/jpeg","image/webp"],video:["video/mp4","video/quicktime","video/webm"],document:["application/pdf"]};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type MediaRequest={kind:string;file_name:string;mime_type:string;size_bytes:number;sha256:string};
export function validateMedia(input:MediaRequest):MediaRequest{
 if(!input||!Object.hasOwn(types,input.kind)||!types[input.kind].includes(input.mime_type)||typeof input.file_name!=="string"||!input.file_name.trim()||input.file_name.length>140||/[\\/\x00-\x1f]/.test(input.file_name)||!Number.isSafeInteger(input.size_bytes)||input.size_bytes<12||input.size_bytes>104857600||! /^[a-f0-9]{64}$/.test(input.sha256))throw Error("Invalid media metadata");
 return {...input,file_name:input.file_name.trim()};
}
export function privateMediaKey(coachId:string,id:string,sha:string){
 if(!uuid.test(coachId)||!uuid.test(id)||! /^[a-f0-9]{64}$/.test(sha))throw Error("Invalid object identity");
 return `coaches/${coachId.toLowerCase()}/media/${id.toLowerCase()}/${sha}`;
}
