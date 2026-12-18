// Public RSVP capability: only the existing opaque 256-bit invitation is accepted.
// No coach ID, email address, session ID or authorization credentials from callers.
const origin="https://gym.thelaunchera.com";
const headers={"Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Vary":"Origin","Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type"};
const out=(body,status=200)=>Response.json(body,{status,headers});
export const visitReadSql="SELECT public.get_coach_visit($1::text) AS visit";
export const visitRespondSql="SELECT public.respond_coach_visit($1::text,$2::text) AS status";
export async function handlePublicCoachVisit(request,env,query){
 const url=new URL(request.url);
 if(url.pathname!=="/coach/visit")return null;
 if(request.headers.get("Origin")!==origin)return out({error:"forbidden"},403);
 if(url.search||request.headers.has("Authorization")||request.headers.has("Cookie"))return out({error:"invalid_request"},400);
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(request.method!=="POST")return out({error:"method"},405);
 if(env.SLG_APP_AUTH_RUNTIME!=="production"||env.STAGING_DATABASE_URL)return out({error:"unavailable"},503);
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type")||""))return out({error:"invalid_request"},415);
 let d;try{const body=await request.text();if(body.length>512)return out({error:"invalid_request"},400);d=JSON.parse(body);}catch{return out({error:"invalid_request"},400);}
 if(!d||typeof d!=="object"||Array.isArray(d)||Object.keys(d).some(k=>!["action","token","choice"].includes(k))||typeof d.token!=="string"||!/^[a-f0-9]{64}$/.test(d.token))return out({error:"invalid_request"},400);
 try{
  if(d.action==="get"&&!Object.hasOwn(d,"choice")){
   const rows=await query(visitReadSql,[d.token]);const v=rows?.[0]?.visit;
   if(rows?.length!==1||!v||typeof v.firstName!=="string"||typeof v.type!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v.date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(v.startTime)||!Number.isSafeInteger(v.minutes)||v.minutes<=0||!["Pending","Confirmed","CannotAttend"].includes(v.status))return out({error:"invitation_unavailable"},404);
   const {firstName,type,date,startTime,minutes,status}=v;
   return out({ok:true,visit:{firstName,type,date,startTime,minutes,status}});
  }
  if(d.action==="respond"&&["Confirmed","CannotAttend"].includes(d.choice)){
   // The existing SQL function locks the invitation and revalidates the
   // current session after locking, so a stale appointment cannot be changed.
   const rows=await query(visitRespondSql,[d.token,d.choice]);
   if(rows?.length!==1||rows[0].status!==d.choice)return out({error:"invitation_unavailable"},404);
   return out({ok:true,status:d.choice});
  }
  return out({error:"invalid_request"},400);
 }catch{return out({error:"invitation_unavailable"},503);}
}
