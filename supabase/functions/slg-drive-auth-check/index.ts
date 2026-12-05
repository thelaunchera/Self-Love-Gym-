Deno.serve(async (req: Request) => {
  const reply = (status: number, data: object) => new Response(JSON.stringify(data), {status, headers: {"Content-Type":"application/json","Cache-Control":"no-store"}});
  if (req.method !== "POST") return reply(405,{ok:false});
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!service || req.headers.get("Authorization") !== "Bearer " + service) return reply(403,{ok:false});
  const client_id = Deno.env.get("SLG_GOOGLE_CLIENT_ID")?.trim();
  const client_secret = Deno.env.get("SLG_GOOGLE_CLIENT_SECRET")?.trim();
  const refresh_token = Deno.env.get("SLG_GOOGLE_REFRESH_TOKEN")?.trim();
  const present = {client_id:!!client_id,client_secret:!!client_secret,refresh_token:!!refresh_token};
  if (!client_id || !client_secret || !refresh_token) return reply(200,{ok:false,present,stage:"configuration"});
  try {
    const token = await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id,client_secret,refresh_token,grant_type:"refresh_token"}),signal:AbortSignal.timeout(12000),redirect:"error"});
    const result = await token.json();
    if (!token.ok || typeof result.access_token !== "string") {
      const allowed = ["invalid_client","invalid_grant","unauthorized_client","invalid_request","invalid_scope","access_denied"];
      return reply(200,{ok:false,present,stage:"token",google_status:token.status,reason:allowed.includes(result.error)?result.error:"token_rejected"});
    }
    const drive = await fetch("https://www.googleapis.com/drive/v3/about?fields=storageQuota(limit)",{headers:{Authorization:"Bearer "+result.access_token},signal:AbortSignal.timeout(12000),redirect:"error"});
    await drive.body?.cancel();
    return reply(200,{ok:drive.ok,present,token_accepted:true,drive_status:drive.status,stage:drive.ok?"verified":"drive"});
  } catch { return reply(200,{ok:false,present,stage:"network_or_response"}); }
});