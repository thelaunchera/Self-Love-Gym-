import {createCoachAuth} from "./auth-gateway";
import {createNeonRepository} from "./neon-repository";
import {handlePrivateMediaUpload} from "./media-controller";
import type {Storage} from "./media-controller";
type Env={NEON_DATABASE_URL:string;NEON_AUTH_ISSUER:string;NEON_AUTH_AUDIENCE:string;NEON_AUTH_JWKS_URL:string;SLG_MEDIA_ENABLED?:string};
const cors={"Access-Control-Allow-Origin":"https://gym.thelaunchera.com","Vary":"Origin","Access-Control-Allow-Headers":"Authorization, Content-Type","Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"no-store"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
export async function privateMediaRequest(request:Request,env:Env,storage:Storage):Promise<Response>{
 if(new URL(request.url).pathname!=="/api/private-media")return json({error:"Not found"},404);
 if(request.headers.get("origin")!=="https://gym.thelaunchera.com")return json({error:"Origin denied"},403);
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(request.method!=="POST")return json({error:"Method not allowed"},405);
 if(env.SLG_MEDIA_ENABLED!=="true")return json({error:"Private media uploads not enabled"},503);
 if(Number(request.headers.get("content-length")||0)>4096)return json({error:"Request too large"},413);
 try{
  const repo=createNeonRepository(env.NEON_DATABASE_URL);
  const auth=createCoachAuth({issuer:env.NEON_AUTH_ISSUER,audience:env.NEON_AUTH_AUDIENCE,jwksUrl:env.NEON_AUTH_JWKS_URL},repo);
  const identity=await auth(request);
  if(!identity)return json({error:"Unauthorized"},401);
  const raw=await request.text();
  if(raw.length>4096)return json({error:"Request too large"},413);
  let body:Record<string,unknown>;
  try{body=JSON.parse(raw)}catch{return json({error:"Invalid JSON"},400)}
  const result=await handlePrivateMediaUpload(identity,body,repo,storage);
  return json(result.body,result.status);
 }catch{return json({error:"Private media request unavailable"},503)}
}
// Deployment entrypoint intentionally disabled until R2 signed checksum and identity
// tests pass. This module exports an injectable handler for isolated integration QA.
export default {fetch:async()=>json({error:"Private media migration not certified"},503)};
