// The caller supplies an authenticated API transport; no token or arbitrary upload URL is accepted from server JSON.
export async function uploadPrivateCoachMedia(file,kind,invoke,{signal,upload}={}){
 if(!(file instanceof File)||file.size<12||file.size>100*1024*1024||typeof upload!=="function")throw Error("Invalid file or upload transport");
 const sha256=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await file.arrayBuffer())),b=>b.toString(16).padStart(2,"0")).join("");
 const prepared=await invoke({action:"r2_prepare",kind,file_name:file.name,mime_type:file.type,size_bytes:file.size,sha256});
 const validId=id=>typeof id==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
 if(!validId(prepared?.request_id))throw Error("Private upload reservation unavailable");
 if(prepared.status==="completed"&&prepared.verified===true)return prepared;
 const path="/api/private-media/"+prepared.request_id;
 if(prepared.status!=="pending"||prepared.upload_path!==path)throw Error("Invalid upload destination");
 const receipt=await upload(path,file,{signal});
 if(receipt?.status!=="completed"||receipt.verified!==true||receipt.request_id!==prepared.request_id)throw Error("Upload not verified");
 return receipt;
}
