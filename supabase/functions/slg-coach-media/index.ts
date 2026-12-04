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
 const data=await req.json();
 if(!data||typeof data!=="object"||Array.isArray(data)||Object.keys(data).some(k=>k!=="action")||!["status","connection_test"].includes(data.action))return reply(req,{error:"Unsupported request"},400);
 if(data.action==="connection_test"){
 const admin={apikey:KEY,Authorization:"Bearer "+KEY,"Content-Type":"application/json"};
 const base=PROJECT+"/rest/v1/slg_coach_media_requests";
 const filter="?coach_id=eq."+encodeURIComponent(user.id)+"&action=eq.connection_test";
 const latest=await fetch(base+filter+"&order=created_at.desc&limit=1",{headers:admin});
 if(!latest.ok)return reply(req,{code:"QUEUE_READ_FAILED"},503);
 const row=(await latest.json())[0];
 if(row && (row.status==="pending" || Date.now()-Date.parse(row.created_at)<20*60*1000))return reply(req,{gateway_accepted:row.status==="completed",queue_status:row.status,upload_enabled:false});
 const inserted=await fetch(base,{method:"POST",headers:admin,body:JSON.stringify({coach_id:user.id,action:"connection_test"})});
 if(!inserted.ok&&inserted.status!==409)return reply(req,{code:"QUEUE_WRITE_FAILED"},503);
 return reply(req,{gateway_accepted:false,queue_status:"pending",upload_enabled:false});
 }
 const rows=await fetch(PROJECT+"/rest/v1/coach_drive_folders?coach_id=eq."+encodeURIComponent(user.id)+"&select=coach_id&limit=1",{headers:{apikey:KEY,Authorization:"Bearer "+KEY}});
 if(!rows.ok)return reply(req,{error:"Storage unavailable"},503);
 return reply(req,{folder_ready:(await rows.json()).length===1,upload_enabled:false});
 }catch(e){return reply(req,{error:"Storage unavailable",code:e instanceof Error && e.name==="TimeoutError"?"MAKE_TIMEOUT":"MAKE_INTERNAL"},503)}
});