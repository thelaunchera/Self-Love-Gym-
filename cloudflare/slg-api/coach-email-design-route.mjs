import {workoutOwnerSql} from "./coach-workout-route.mjs";
import {studioEmailDesignAction,studioEmailAsset} from "./studio-email-design.mjs";
const origin="https://gym.thelaunchera.com";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,content-type","Cache-Control":"no-store","Vary":"Origin"};
const json=(v,status)=>Response.json(v,{status,headers});
// Reuse validated Studio operations with a strictly separate SQL namespace and R2 prefix.
function scopedQuery(query){
 return (sql,params=[])=>query(sql.replaceAll("slg_private.studio_email_branding","slg_private.coach_email_branding").replaceAll("slg_private.studio_email_assets","slg_private.coach_email_assets").replaceAll("owner_id","coach_id"),params.map(p=>typeof p==="string"&&p.startsWith("studio-email-assets/")?p.replace("studio-email-assets/","coach-email-assets/"):p));
}
function scopedEnv(env){
 const bucket=env.COACH_MEDIA;
 return {...env,COACH_MEDIA:bucket?{put:(key,...args)=>bucket.put(key.replace(/^studio-email-assets\//,"coach-email-assets/"),...args),get:key=>bucket.get(key.replace(/^studio-email-assets\//,"coach-email-assets/"))}:null};
}
export async function coachEmailDesignRoute(req,env,{authenticate,query}){
 if(req.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 if(env.SLG_APP_AUTH_RUNTIME!=="production"||env.STAGING_DATABASE_URL)return json({error:"Unavailable"},503);
 try{
 const subject=await authenticate(req);
 if(!subject)return json({error:"Unauthorized"},401);
 const owners=await query(workoutOwnerSql,[subject]);
 if(owners.length!==1)return json({error:"Forbidden"},403);
 const raw=await req.text();
 if(raw.length>1700000)return json({error:"Image too large"},413);
 let body;try{body=JSON.parse(raw)}catch{return json({error:"Invalid request"},400)}
 if(!body||typeof body!=="object"||Array.isArray(body)||!["read","save","upload"].includes(body.action)|| (body.template_key!==undefined&&body.template_key!=="default"))return json({error:"Invalid design action"},422);
 if(body.expectedOwnerId!==owners[0].ownerId)return json({error:"Forbidden"},403);
 delete body.expectedOwnerId;
 if(body.action==="save")body.template_key="default";
 const request=new Request(req.url,{method:"POST",headers:req.headers,body:JSON.stringify(body)});
 const result=await studioEmailDesignAction({request,env:scopedEnv(env),query:scopedQuery(query),ownerId:owners[0].ownerId});
 const data=await result.json();
 if(data.url)data.url=data.url.replace("/studio/email/asset/","/coach/email/asset/");
 return json({...data,ownerId:owners[0].ownerId},result.status);
 }catch{return json({error:"Design unavailable"},503)}
}
export async function coachEmailAsset(req,env,query){
 return studioEmailAsset(req,scopedEnv(env),async(sql,params)=>{
 const rows=await scopedQuery(query)(sql,params);
 return rows.filter(r=>String(r.storage_key).startsWith("coach-email-assets/")).map(r=>({...r,storage_key:r.storage_key.replace("coach-email-assets/","studio-email-assets/")}));
 });
}
