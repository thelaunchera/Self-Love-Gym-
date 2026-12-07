const PROJECT=Deno.env.get("SUPABASE_URL")!, KEY=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const origins=new Set(["https://gym.thelaunchera.com"]);
function reply(req:Request,body:unknown,status=200){const code=(body as {code?:string})?.code;if(code)console.log("coach-media diagnostic",code);return new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store","Access-Control-Allow-Origin":origins.has(req.headers.get("origin")||"")?req.headers.get("origin")!:"https://gym.thelaunchera.com","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"}})}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return reply(req,{},200);
 if(req.method!=="POST")return reply(req,{error:"Method not allowed"},405);
 try{
 const token=req.headers.get("authorization")||"";
 if(!/^Bearer [^\s]+$/i.test(token))return reply(req,{error:"Sign in required"},401);
 const headers={apikey:KEY,Authorization:token,"Content-Type":"application/json"};
 const auth=await fetch(PROJECT+"/auth/v1/user",{headers});
 if(!auth.ok)return reply(req,{error:"Sign in required"},401);
 const user=await auth.json();
 if(!/^[0-9a-f-]{36}$/i.test(user.id)||user.is_anonymous)return reply(req,{error:"Sign in required"},401);
 const approved=await fetch(PROJECT+"/rest/v1/rpc/coach_is_approved",{method:"POST",headers,body:"{}"});
 if(!approved.ok||await approved.json()!==true)return reply(req,{error:"Coach access required"},403);
 const adminHeaders={apikey:KEY,Authorization:"Bearer "+KEY,"Content-Type":"application/json"};
 const queue=PROJECT+"/rest/v1/slg_coach_media_requests";
 const max=25*1024*1024;
 const maxBody=Math.ceil(max/3)*4+4096;
 const reader=req.body?.getReader();
 if(!reader)return reply(req,{error:"Missing body"},400);
 const decoder=new TextDecoder(); let raw="",total=0;
 while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>maxBody){await reader.cancel();return reply(req,{error:"File too large"},413);}raw+=decoder.decode(value,{stream:true});}
 raw+=decoder.decode();
 let data;try{data=JSON.parse(raw);}catch{return reply(req,{error:"Invalid JSON"},400);}finally{raw="";}
 if(data?.action==="upload"){
 if(Object.keys(data).some(k=>!["action","kind","file_name","mime_type","content_base64"].includes(k)))return reply(req,{error:"Unsupported field"},400);
 const {kind,file_name,mime_type,content_base64}=data;
 const allowed:Record<string,string[]>={logo:["image/png","image/jpeg","image/webp"],photo:["image/png","image/jpeg","image/webp"],video:["video/mp4","video/quicktime","video/webm"],document:["application/pdf"]};
 const fileMax=kind==="video"?25*1024*1024:15*1024*1024;
 if(typeof kind!=="string"||!Object.hasOwn(allowed,kind)||!allowed[kind].includes(mime_type)||typeof file_name!=="string"||!file_name.trim()||file_name.length>140||/[\\/\x00-\x1f]/.test(file_name)||typeof content_base64!=="string"||content_base64.length>Math.ceil(fileMax/3)*4)return reply(req,{error:"Invalid file"},400);
 // Decode bounded blocks into one preallocated buffer; avoid Uint8Array.from(string),
 // which materializes millions of temporary array entries for large uploads.
 let bytes:Uint8Array;try{
 const encodedLength=content_base64.length;
 if(!encodedLength||encodedLength%4!==0)throw Error("Invalid base64 length");
 const padding=content_base64.endsWith("==")?2:content_base64.endsWith("=")?1:0;
 const size=encodedLength/4*3-padding;
 if(size<1||size>fileMax)return reply(req,{error:"File size invalid"},413);
 bytes=new Uint8Array(size);
 const blockSize=65536;let offset=0;
 for(let start=0;start<encodedLength;start+=blockSize){
 const part=content_base64.slice(start,start+blockSize);
 if(!/^[A-Za-z0-9+/]*={0,2}$/.test(part)||(start+part.length<encodedLength&&part.includes("=")))throw Error("Invalid base64 block");
 const decoded=atob(part);
 if(offset+decoded.length>size)throw Error("Invalid decoded size");
 for(let i=0;i<decoded.length;i++)bytes[offset++]=decoded.charCodeAt(i);
 }
 if(offset!==size)throw Error("Invalid decoded size");
 }catch{return reply(req,{error:"Invalid base64"},400);}
 if(!bytes.length||bytes.length>fileMax)return reply(req,{error:"File size invalid"},413);
 const ascii=(a:number,b:number)=>String.fromCharCode(...bytes.slice(a,b));
 const valid=mime_type==="image/png"?bytes[0]===137&&ascii(1,4)==="PNG"&&bytes[4]===13&&bytes[5]===10&&bytes[6]===26&&bytes[7]===10:mime_type==="image/jpeg"?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:mime_type==="image/webp"?ascii(0,4)==="RIFF"&&ascii(8,12)==="WEBP":mime_type==="application/pdf"?ascii(0,5)==="%PDF-":mime_type==="video/webm"?bytes[0]===26&&bytes[1]===69&&bytes[2]===223&&bytes[3]===163:ascii(4,8)==="ftyp";
 if(!valid)return reply(req,{error:"File type mismatch"},400);
 const folder=await fetch(PROJECT+"/rest/v1/coach_drive_folders?coach_id=eq."+encodeURIComponent(user.id)+"&select=coach_id&limit=1",{headers:adminHeaders});
 if(!folder.ok)return reply(req,{error:"Storage unavailable"},503);
 if((await folder.json()).length!==1)return reply(req,{error:"Private folder not ready"},409);
 const sha256=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
 const lookup=async()=>{const r=await fetch(queue+"?coach_id=eq."+encodeURIComponent(user.id)+"&action=eq.upload&sha256=eq."+sha256+"&status=neq.failed&select=id,status&limit=1",{headers:adminHeaders});if(!r.ok)throw new Error("Queue lookup failed");return (await r.json())[0];};
 const existing=await lookup();if(existing)return reply(req,{request_id:existing.id,status:existing.status,duplicate:true},200);
 const id=crypto.randomUUID();
 // Direct transport is opt-in until gateway and size/isolation QA are complete.
 if(Deno.env.get("SLG_DIRECT_MAKE_UPLOAD_ENABLED")==="true" && content_base64.length < 3*1024*1024){
 const key=Deno.env.get("SLG_MAKE_UPLOAD_WEBHOOK_KEY");
 const url=Deno.env.get("SLG_MAKE_UPLOAD_WEBHOOK_URL");
 if(!key||!url)return reply(req,{code:"MAKE_CONFIGURATION"},503);
 const endpoint=new URL(url);
 if(endpoint.protocol!=="https:"||endpoint.hostname!=="hook.us2.make.com"||endpoint.username||endpoint.password||endpoint.port||endpoint.search||endpoint.hash||!/^\/[A-Za-z0-9_-]+$/.test(endpoint.pathname))return reply(req,{code:"MAKE_CONFIGURATION"},503);
 const owned=await fetch(PROJECT+"/rest/v1/coach_drive_folders?coach_id=eq."+encodeURIComponent(user.id)+"&select=folder_id&limit=1",{headers:adminHeaders});
 if(!owned.ok)return reply(req,{code:"FOLDER_LOOKUP_FAILED"},503);
 const folders=await owned.json();
 if(folders.length!==1||! /^[A-Za-z0-9_-]{10,200}$/.test(folders[0].folder_id))return reply(req,{error:"Private folder not ready"},409);
 const payload=JSON.stringify({test_only:false,request_id:id,folder_id:folders[0].folder_id,filename:id+"--"+file_name.trim(),base64:content_base64});
 if(new TextEncoder().encode(payload).length>4*1024*1024)return reply(req,{error:"File exceeds direct transfer limit"},413);
 const receipt=await fetch(queue,{method:"POST",headers:adminHeaders,body:JSON.stringify({id,coach_id:user.id,action:"upload",kind,file_name:file_name.trim(),mime_type,size_bytes:bytes.length,sha256,transfer_mode:"direct_make",status:"processing",claimed_at:new Date().toISOString(),content_base64:null})});
 if(receipt.status===409){const duplicate=await lookup();if(duplicate)return reply(req,{request_id:duplicate.id,status:duplicate.status,duplicate:true});return reply(req,{error:"Another upload is pending"},409);}
 if(!receipt.ok)return reply(req,{code:"METADATA_WRITE_FAILED"},503);
 try{
 const sent=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json","x-make-apikey":key},body:payload,redirect:"error",signal:AbortSignal.timeout(40000)});
 if(!sent.ok)throw Error("Gateway response");
 const result=await sent.json();
 if(result.ok!==true||typeof result.file_id!=="string"||! /^[A-Za-z0-9_-]{10,200}$/.test(result.file_id)||!Array.isArray(result.parents)||result.parents.length!==1||result.parents[0]!==folders[0].folder_id||!Array.isArray(result.permissions))throw Error("Invalid upload receipt");
 const privacy=await fetch(PROJECT+"/rest/v1/rpc/slg_validate_drive_permissions",{method:"POST",headers:adminHeaders,body:JSON.stringify({p_permissions:result.permissions})});
 if(!privacy.ok||await privacy.json()!==true)throw Error("Privacy validation failed");
 const completed=await fetch(PROJECT+"/rest/v1/rpc/slg_complete_coach_media_upload",{method:"POST",headers:adminHeaders,body:JSON.stringify({p_request_id:id,p_drive_file_id:result.file_id})});
 if(!completed.ok)throw Error("Completion failed");
 return reply(req,{request_id:id,status:"completed",upload_enabled:true},200);
 }catch{
 // Ambiguous remote outcome: retain receipt for reconciliation, never create a second file blindly.
 return reply(req,{request_id:id,status:"processing",code:"DIRECT_UPLOAD_RECONCILIATION_REQUIRED"},202);
 }
 }
 const inserted=await fetch(queue,{method:"POST",headers:adminHeaders,body:JSON.stringify({id,coach_id:user.id,action:"upload",kind,file_name:file_name.trim(),mime_type,size_bytes:bytes.length,sha256,content_base64})});
 if(inserted.status===409){const duplicate=await lookup();if(duplicate)return reply(req,{request_id:duplicate.id,status:duplicate.status,duplicate:true});return reply(req,{error:"Another upload is pending"},409);}
 if(!inserted.ok)return reply(req,{code:"QUEUE_WRITE_FAILED"},503);
 return reply(req,{request_id:id,status:"pending",upload_enabled:true},202);
 }
 if(data?.action==="upload_status"){
 if(Object.keys(data).some(k=>!["action","request_id"].includes(k))||typeof data.request_id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.request_id))return reply(req,{error:"Invalid request"},400);
 const r=await fetch(queue+"?id=eq."+data.request_id+"&coach_id=eq."+encodeURIComponent(user.id)+"&action=eq.upload&select=id,status,error_code&limit=1",{headers:adminHeaders});
 if(!r.ok)return reply(req,{error:"Storage unavailable"},503);
 const row=(await r.json())[0];return row?reply(req,{request_id:row.id,status:row.status,error_code:row.error_code}):reply(req,{error:"Not found"},404);
 }
 if(!data||typeof data!=="object"||Array.isArray(data)||Object.keys(data).some(k=>k!=="action")||!["status","connection_test"].includes(data.action))return reply(req,{error:"Unsupported request"},400);
 if(data.action==="connection_test"){
 const admin={apikey:KEY,Authorization:"Bearer "+KEY,"Content-Type":"application/json"};
 const base=PROJECT+"/rest/v1/slg_coach_media_requests";
 const filter="?coach_id=eq."+encodeURIComponent(user.id)+"&action=eq.connection_test";
 const latest=await fetch(base+filter+"&order=created_at.desc&limit=1",{headers:admin});
 if(!latest.ok)return reply(req,{code:"QUEUE_READ_FAILED"},503);
 const row=(await latest.json())[0];
 if(row && (row.status==="pending" || Date.now()-Date.parse(row.created_at)<20*60*1000))return reply(req,{gateway_accepted:row.status==="completed",queue_status:row.status,upload_enabled:true});
 const inserted=await fetch(base,{method:"POST",headers:admin,body:JSON.stringify({coach_id:user.id,action:"connection_test"})});
 if(!inserted.ok&&inserted.status!==409)return reply(req,{code:"QUEUE_WRITE_FAILED"},503);
 return reply(req,{gateway_accepted:false,queue_status:"pending",upload_enabled:true});
 }
 const rows=await fetch(PROJECT+"/rest/v1/coach_drive_folders?coach_id=eq."+encodeURIComponent(user.id)+"&select=coach_id&limit=1",{headers:{apikey:KEY,Authorization:"Bearer "+KEY}});
 if(!rows.ok)return reply(req,{error:"Storage unavailable"},503);
 return reply(req,{folder_ready:(await rows.json()).length===1,upload_enabled:true});
 }catch(e){return reply(req,{error:"Storage unavailable",code:e instanceof Error && e.name==="TimeoutError"?"MAKE_TIMEOUT":"MAKE_INTERNAL"},503)}
});