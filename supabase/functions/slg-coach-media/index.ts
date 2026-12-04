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
 const vault=await fetch(PROJECT+"/rest/v1/rpc/slg_coach_media_credentials",{method:"POST",headers:{apikey:KEY,Authorization:"Bearer "+KEY,"Content-Type":"application/json"},body:"{}"});
 if(!vault.ok)return reply(req,{error:"Connection not configured",code:"VAULT_READ_FAILED"},503);
 const credentials=await vault.json();
 const secret=credentials?.SLG_COACH_MAKE_SECRET?.trim(), endpoint=credentials?.SLG_COACH_MAKE_WEBHOOK_URL;
 if(!secret||!endpoint)return reply(req,{error:"Connection not configured",code:!secret?"MAKE_SECRET_MISSING":"MAKE_URL_MISSING"},503);
 let url:URL;try{url=new URL(endpoint.trim());}catch{return reply(req,{error:"Invalid webhook URL",code:"MAKE_URL_INVALID"},503);}
 if(url.origin!=="https://hook.us2.make.com"||url.username||url.password||url.search||url.hash||!/^\/[a-zA-Z0-9_-]+$/.test(url.pathname))return reply(req,{error:"Invalid webhook URL",code:"MAKE_URL_INVALID"},503);
 const result=await fetch(url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(10000),headers:{"Content-Type":"application/json","x-make-apikey":secret},body:JSON.stringify({action:"connection_test",request_id:crypto.randomUUID()})});
 return reply(req,{gateway_accepted:result.ok,code:result.ok?"MAKE_ACCEPTED":"MAKE_HTTP_"+result.status,upload_enabled:false},result.ok?200:502);
 }
 const rows=await fetch(PROJECT+"/rest/v1/coach_drive_folders?coach_id=eq."+encodeURIComponent(user.id)+"&select=coach_id&limit=1",{headers:{apikey:KEY,Authorization:"Bearer "+KEY}});
 if(!rows.ok)return reply(req,{error:"Storage unavailable"},503);
 return reply(req,{folder_ready:(await rows.json()).length===1,upload_enabled:false});
 }catch(e){return reply(req,{error:"Storage unavailable",code:e instanceof Error && e.name==="TimeoutError"?"MAKE_TIMEOUT":"MAKE_INTERNAL"},503)}
});