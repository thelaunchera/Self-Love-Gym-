// Read-only inbound lookup for a single verified coach-owned mailbox.
// No connection provisioning, OAuth token refresh, token storage or message bodies.
// The trusted grant resolver must supply an authorized delegated access token
// for the exact current Neon owner and mailbox. Never use an owner/admin mailbox.
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
// Restrict provider search syntax to ordinary email addresses. Unsupported
// mailbox/recipient syntax is held, not interpolated into a provider query.
const email=v=>typeof v==="string"&&v.length<=254&&v===v.trim().toLowerCase()&&/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$/.test(v);
const timestamp=v=>typeof v==="string"?Date.parse(v):NaN;
export const coachInboundAccountSql=`SELECT a.coach_id::text AS coach_id,lower(btrim(a.email)) AS email,a.provider,a.grant_status,a.updated_at::text AS updated_at
 FROM public.coach_email_accounts a
 JOIN auth.users u ON u.id=a.coach_id AND u.email_confirmed_at IS NOT NULL
 JOIN slg_private.auth_identity_map m ON m.legacy_user_id=u.id AND m.mapping_status='verified'
 JOIN neon_auth."user" n ON n.id=m.neon_auth_user_id AND n."emailVerified"=true AND COALESCE(n.banned,false)=false
 AND lower(btrim(n.email))=lower(btrim(u.email))
 WHERE a.coach_id=$1::uuid AND lower(btrim(a.email))=lower(btrim(u.email))
 AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.legacy_user_id=u.id)=1
 AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.neon_auth_user_id=n.id)=1`;
const incomplete=()=>({complete:false,hasReply:null});
function same(a,b){return a&&b&&['coach_id','email','provider','grant_status','updated_at'].every(k=>a[k]===b[k]);}
export function createCoachInboundVerifier({query,resolveGrant,request=fetch,now=Date.now}={}){
 return async function verify({coachId,recipient,since}={}){
  if(typeof query!=="function"||typeof resolveGrant!=="function"||!uuid.test(coachId??"")||!email(recipient)||!Number.isFinite(timestamp(since))||timestamp(since)>now())return incomplete();
  try{
   const rows=await query(coachInboundAccountSql,[coachId]);
   const a=rows[0];
   if(rows.length!==1||a.coach_id!==coachId||!email(a.email)||recipient===a.email||!["google","microsoft"].includes(a.provider)||a.grant_status!=="valid"||!Number.isFinite(timestamp(a.updated_at)))return incomplete();
   // Resolver is supplied only by the private backend. It must verify delegated
   // authorization and never return an application-wide token or another owner.
   const grant=await resolveGrant({coachId,email:a.email,provider:a.provider,updatedAt:a.updated_at});
   if(grant?.delegated!==true||grant.coachId!==coachId||grant.email!==a.email||grant.provider!==a.provider||(grant.previousUpdatedAt??grant.updatedAt)!==a.updated_at||!Number.isFinite(timestamp(grant.updatedAt))||timestamp(grant.updatedAt)<timestamp(a.updated_at)||typeof grant.accessToken!=="string"||!grant.accessToken||/[\r\n]/.test(grant.accessToken)||!Number.isFinite(timestamp(grant.expiresAt))||timestamp(grant.expiresAt)<now()+30000)return incomplete();
   async function get(url){
    const res=await request(url,{method:"GET",redirect:"error",headers:{Authorization:"Bearer "+grant.accessToken,Accept:"application/json"},signal:AbortSignal.timeout(10000)});
    if(!res.ok)throw Error("mailbox_lookup_unavailable");
    return res.json();
   }
   let hasReply;
   if(a.provider==="google"){
    const profile=await get("https://gmail.googleapis.com/gmail/v1/users/me/profile");
    if(typeof profile?.emailAddress!=="string"||profile.emailAddress.toLowerCase()!==a.email)return incomplete();
    const url=new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
    url.searchParams.set("q","from:"+recipient+" after:"+Math.max(0,Math.floor(timestamp(since)/1000)-1));
    url.searchParams.set("maxResults","1");url.searchParams.set("includeSpamTrash","true");url.searchParams.set("fields","messages(id),nextPageToken,resultSizeEstimate");
    const data=await get(url.toString());
    if(!data||typeof data!=="object"||Array.isArray(data)||data.messages!==undefined&&!Array.isArray(data.messages))return incomplete();
    if(data.messages?.length){if(!data.messages.every(x=>typeof x?.id==="string"&&x.id))return incomplete();hasReply=true;}
    else if(!data.nextPageToken&&data.resultSizeEstimate===0)hasReply=false;
    else return incomplete();
   }else{
    const profile=await get("https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName");
    // Require the actual mailbox address, not only a login alias.
    if(typeof profile?.mail!=="string"||profile.mail.toLowerCase()!==a.email)return incomplete();
    const url=new URL("https://graph.microsoft.com/v1.0/me/messages");
    url.searchParams.set("$filter","receivedDateTime ge "+new Date(timestamp(since)).toISOString()+" and from/emailAddress/address eq '"+recipient+"'");
    url.searchParams.set("$top","1");url.searchParams.set("$select","id");
    const data=await get(url.toString());
    if(!Array.isArray(data?.value))return incomplete();
    if(data.value.length){if(!data.value.every(x=>typeof x?.id==="string"&&x.id))return incomplete();hasReply=true;}
    else if(!data["@odata.nextLink"])hasReply=false;
    else return incomplete();
   }
   const checkedAt=new Date(now()).toISOString();
   const fresh=await query(coachInboundAccountSql,[coachId]);
   if(fresh.length!==1||!same({...a,updated_at:grant.updatedAt},fresh[0])||now()-timestamp(checkedAt)>60000)return incomplete();
   return {complete:true,hasReply,coachId,recipient,since,checkedAt};
  }catch{return incomplete();}
 };
}
