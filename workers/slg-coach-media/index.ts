import {createCoachAuth,MediaAuthUnavailable} from "./auth-gateway";
import {createNeonRepository} from "./neon-repository";
import {validateMedia,privateMediaKey} from "./storage";
import {writeVerifiedObject,matchesObject,type PrivateBucket} from "./r2-binding";
export type Env={NEON_DATABASE_URL:string;NEON_AUTH_ISSUER:string;NEON_AUTH_AUDIENCE:string;NEON_AUTH_JWKS_URL:string;SLG_MEDIA_ENABLED?:string;COACH_MEDIA:PrivateBucket};
const cors={"Access-Control-Allow-Origin":"https://gym.thelaunchera.com","Vary":"Origin","Access-Control-Allow-Headers":"Authorization, Content-Type","Access-Control-Allow-Methods":"POST, PUT, OPTIONS","Cache-Control":"no-store"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenPresent=(request:Request)=>/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(request.headers.get("authorization")||"");
type Dependencies={repository:typeof createNeonRepository;auth:typeof createCoachAuth};
export async function privateMediaRequest(request:Request,env:Env,deps:Dependencies={repository:createNeonRepository,auth:createCoachAuth}):Promise<Response>{
 const path=new URL(request.url).pathname;
 const upload=/^\/api\/private-media\/([0-9a-f-]{36})$/i.exec(path);
 const diagnostic=path==="/api/private-media/auth-check";
 if(path!=="/api/private-media"&&!upload&&!diagnostic)return json({error:"Not found"},404);
 if(request.headers.get("origin")!=="https://gym.thelaunchera.com")return json({error:"Origin denied"},403);
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(diagnostic){
  if(request.method!=="POST")return json({error:"Method not allowed"},405);
  if(!tokenPresent(request))return json({error:"Unauthorized"},401);
  try{
   const repo=deps.repository(env.NEON_DATABASE_URL);
   const auth=deps.auth({issuer:env.NEON_AUTH_ISSUER,audience:env.NEON_AUTH_AUDIENCE,jwksUrl:env.NEON_AUTH_JWKS_URL},repo);
   const identity=await auth(request);
   if(!identity?.approved)return json({error:"Unauthorized"},401);
   return json({authenticated:true,approved:true,mediaEnabled:env.SLG_MEDIA_ENABLED==="true"});
  }catch{return json({error:"Diagnostic unavailable"},503)}
 }
 if(env.SLG_MEDIA_ENABLED!=="true"||!env.COACH_MEDIA)return json({error:"Private media uploads not enabled"},503);
 if((upload&&request.method!=="PUT")||(!upload&&request.method!=="POST"))return json({error:"Method not allowed"},405);
 if(!tokenPresent(request))return json({error:"Unauthorized"},401);
 try{
 const repo=deps.repository(env.NEON_DATABASE_URL);
 const auth=deps.auth({issuer:env.NEON_AUTH_ISSUER,audience:env.NEON_AUTH_AUDIENCE,jwksUrl:env.NEON_AUTH_JWKS_URL},repo);
 const identity=await auth(request);
 if(!identity?.approved)return json({error:"Unauthorized"},401);
 const coach=identity.coachId,subject=identity.neonUserId;
 if(!uuid.test(subject)||!uuid.test(coach))return json({error:"Unauthorized"},401);
 const done=(id:string)=>json({request_id:id,status:"completed",verified:true});
 if(upload){
  const id=upload[1].toLowerCase();
  if(!uuid.test(id))return json({error:"Invalid request"},400);
  const row=await repo.findOwned(subject,id);
  if(!row||row.coachId!==coach)return json({error:"Not found"},404);
  if(row.status==="completed"&&row.verified)return done(id);
  if(row.status!=="pending")return json({error:"Not pending"},409);
  let key:string;
  try{key=await writeVerifiedObject(env.COACH_MEDIA,coach,id,row,request)}catch{return json({error:"Upload integrity check failed"},409)}
  const saved=await repo.completeOwned(subject,id,key);
  if(saved.id!==id||saved.coachId!==coach||!saved.verified)return json({error:"Confirmation unavailable"},503);
  return done(id);
 }
 if(Number(request.headers.get("content-length")||0)>4096)return json({error:"Request too large"},413);
 if(!request.body)return json({error:"Missing metadata"},400);
 const reader=request.body.getReader();let size=0,raw="";const decoder=new TextDecoder();
 try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>4096){await reader.cancel();return json({error:"Request too large"},413)}raw+=decoder.decode(part.value,{stream:true})}raw+=decoder.decode()}finally{reader.releaseLock()}
 let body:Record<string,unknown>;try{body=JSON.parse(raw)}catch{return json({error:"Invalid JSON"},400)}
 if(!body||Array.isArray(body)||typeof body!=="object")return json({error:"Invalid request"},400);
 if(body.action==="r2_prepare"){
 if(Object.keys(body).some(k=>!["action","kind","file_name","mime_type","size_bytes","sha256"].includes(k)))return json({error:"Unexpected field"},400);
 let m;try{m=validateMedia(body as never)}catch{return json({error:"Invalid metadata"},400)}
 let row;try{row=await repo.reserve(subject,m);}catch{console.warn("SLG private media failure",JSON.stringify({stage:"reservation"}));return json({error:"Private media reservation unavailable",code:"reservation"},503);}
 if(row.coachId!==coach||row.sha256!==m.sha256||row.file_name!==m.file_name||row.mime_type!==m.mime_type||row.kind!==m.kind||row.size_bytes!==m.size_bytes)return json({error:"Reservation conflict"},409);
 if(row.status==="completed"&&row.verified)return done(row.id);
 if(row.status!=="pending")return json({error:"Not pending"},409);
 return json({request_id:row.id,status:"pending",upload_path:"/api/private-media/"+row.id});
 }
 if(body.action==="r2_status"||body.action==="r2_download"){
 if(Object.keys(body).some(k=>!["action","request_id"].includes(k))||typeof body.request_id!=="string"||!uuid.test(body.request_id))return json({error:"Invalid request"},400);
 const row=await repo.findOwned(subject,body.request_id.toLowerCase());
 if(!row||row.coachId!==coach)return json({error:"Not found"},404);
 if(row.status!=="completed"||!row.verified)return body.action==="r2_status"?json({request_id:row.id,status:"pending",verified:false}):json({error:"File not verified"},409);
 const key=privateMediaKey(coach,row.id,row.sha256);
 if(body.action==="r2_status"){
 if(!matchesObject(await env.COACH_MEDIA.head(key),row))return json({error:"File not verified"},409);
 return done(row.id);
 }
 const object=await env.COACH_MEDIA.get(key);
 if(!object||!matchesObject(object,row)){if(object)await object.body.cancel();return json({error:"File not verified"},409);}
 return new Response(object.body,{headers:{...cors,"Content-Type":"application/octet-stream","Content-Disposition":"attachment","X-Content-Type-Options":"nosniff","Content-Length":String(row.size_bytes)}});
 }
 if(body.action==="r2_confirm"){
 if(Object.keys(body).some(k=>!["action","request_id"].includes(k))||typeof body.request_id!=="string"||!uuid.test(body.request_id))return json({error:"Invalid request"},400);
 const row=await repo.findOwned(subject,body.request_id);
 if(!row||row.coachId!==coach)return json({error:"Not found"},404);
 if(row.status==="completed"&&row.verified)return done(row.id);
 const key=privateMediaKey(coach,row.id,row.sha256);
 if(!matchesObject(await env.COACH_MEDIA.head(key),row))return json({error:"File not verified"},409);
 const saved=await repo.completeOwned(subject,row.id,key);
 if(saved.id!==row.id||saved.coachId!==coach||!saved.verified)return json({error:"Confirmation unavailable"},503);
 return done(row.id);
 }
 return json({error:"Unsupported action"},400);
 }catch(e){const code=e instanceof MediaAuthUnavailable?e.stage:"storage_operation";console.warn("SLG private media failure",JSON.stringify({stage:code}));return json({error:"Private media request unavailable",code},503)}
}
// Candidate integration only: explicit release gate, no production activation.
export default {fetch:(request:Request,env:Env)=>privateMediaRequest(request,env)};
