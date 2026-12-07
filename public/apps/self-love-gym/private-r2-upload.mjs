// Browser transport only: server owns authorization, request identity and persistence.
export async function uploadPrivateCoachMedia(file,kind,invoke,{signal}={}){
 if(!(file instanceof File)||file.size<12||file.size>100*1024*1024)throw new Error("Invalid file size");
 const sha256=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await file.arrayBuffer())),b=>b.toString(16).padStart(2,"0")).join("");
 const metadata={kind,file_name:file.name,mime_type:file.type,size_bytes:file.size,sha256};
 const prepared=await invoke({action:"r2_prepare",...metadata});
 if(prepared?.status==="completed"&&prepared?.verified===true)return prepared;
 if(!/^[0-9a-f-]{36}$/i.test(prepared?.request_id||"")||typeof prepared.upload_url!=="string")throw new Error("Private upload authorization unavailable");
 const url=new URL(prepared.upload_url);
 if(url.protocol!=="https:"||! /^[a-f0-9]{32}(?:\.(?:eu|us|fedramp))?\.r2\.cloudflarestorage\.com$/i.test(url.hostname)||url.username||url.password||url.port||!/^\/slg-coach-media\/coaches\/[0-9a-f-]{36}\/media\/[0-9a-f-]{36}\/[a-f0-9]{64}$/.test(url.pathname)||!url.pathname.endsWith("/"+prepared.request_id.toLowerCase()+"/"+sha256))throw new Error("Invalid private upload destination");
 const checksum=btoa(String.fromCharCode(...Uint8Array.from(sha256.match(/../g),h=>parseInt(h,16))));
 const headers={"Content-Type":file.type,"If-None-Match":"*","x-amz-checksum-sha256":checksum};
 const upload=await fetch(url,{method:"PUT",headers,body:file,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",signal});
 if(!upload.ok&&upload.status!==412)throw new Error("Private upload failed ("+upload.status+")");
 const receipt=await invoke({action:"r2_confirm",request_id:prepared.request_id});
 if(receipt?.verified!==true||receipt.status!=="completed"||receipt.request_id!==prepared.request_id)throw new Error("Upload not yet verified");
 return receipt;
}
