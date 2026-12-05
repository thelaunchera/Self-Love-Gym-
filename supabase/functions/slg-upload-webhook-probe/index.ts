Deno.serve(async (req: Request) => {
  const reply = (status: number, data: object) => Response.json(data, {status, headers: {"Cache-Control":"no-store"}});
  if (req.method !== "POST") return reply(405,{ok:false});
  let keys: Record<string, unknown> = {};
  try { keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"); } catch { return reply(503,{ok:false,error:"auth_configuration"}); }
  const supplied = req.headers.get("apikey");
  const allowed = Object.values(keys).filter((k): k is string => typeof k === "string" && k.startsWith("sb_secret_"));
  if (!supplied || !allowed.some(k => k === supplied)) return reply(403,{ok:false,error:"secret_key_required"});
  const key = Deno.env.get("SLG_MAKE_UPLOAD_WEBHOOK_KEY");
  const target = Deno.env.get("SLG_MAKE_UPLOAD_WEBHOOK_URL");
  if (!key || !target) return reply(503,{ok:false,key_configured:!!key,url_configured:!!target});
  try {
    const url = new URL(target);
    if (url.protocol !== "https:" || url.hostname !== "hook.us2.make.com" || url.username || url.password || url.port || url.search || url.hash || !/^\/[a-zA-Z0-9_-]+$/.test(url.pathname)) return reply(503,{ok:false,error:"invalid_target"});
    const payload = {test_only:true,request_id:"00000000-0000-4000-8000-000000000001",folder_id:"TEST_ONLY_NOT_A_DRIVE_FOLDER",filename:"slg-probe.txt",base64:"U0xHIFRFU1Q="};
    const upstream = await fetch(url,{method:"POST",headers:{"Content-Type":"application/json","x-make-apikey":key},body:JSON.stringify(payload),redirect:"error",signal:AbortSignal.timeout(10000)});
    await upstream.body?.cancel();
    return reply(upstream.ok?200:502,{ok:upstream.ok,make_status:upstream.status,test_only:true});
  } catch { return reply(502,{ok:false,error:"probe_failed"}); }
});