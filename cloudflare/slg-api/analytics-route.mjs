const ORIGIN="https://gym.thelaunchera.com";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const events=new Set(["session_start","page_view","app_open","navigation_click","external_link_click","cta_click","coach_signup_click","contact_start","demo_open","form_start","form_submit","scroll_depth"]);
const bot=/bot|crawler|spider|headless|lighthouse|pagespeed|playwright|puppeteer|selenium|webdriver|monitor|uptime|facebookexternalhit|whatsapp|slackbot|discordbot|twitterbot/i;
const clean=(v,n)=>typeof v==="string"?v.trim().replace(/[\r\n\u0000-\u001f<>]/g,"").slice(0,n)||null:null;
const pathOk=p=>typeof p==="string"&&p.length<=240&&/^\/(?:workout|eating|self-love-gym|apps\/self-love-gym|demos\/self-love-gym-coach-desk)(?:\/|$)/.test(p)&&!p.startsWith("/self-love-gym/studio")&&!/[?#\s]/.test(p);
const hostOk=v=>typeof v==="string"&&/^[a-z0-9.-]{1,160}$/i.test(v)?v.toLowerCase():null;
export async function handleAnalytics(req,query){
 const headers={"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"content-type","Cache-Control":"no-store","Vary":"Origin"};
 const json=(x,s)=>Response.json(x,{status:s,headers});
 if(req.headers.get("Origin")!==ORIGIN)return json({error:"Origin not allowed"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 if(req.headers.get("DNT")==="1"||req.headers.get("Sec-GPC")==="1"||bot.test(req.headers.get("User-Agent")||""))return new Response(null,{status:204,headers});
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("Content-Type")||""))return json({error:"Invalid content type"},415);
 if(Number(req.headers.get("Content-Length"))>4096)return json({error:"Request too large"},413);
 let b;try{
  const reader=req.body?.getReader();if(!reader)return json({error:"Invalid event"},400);
  let total=0;const chunks=[];while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>4096){await reader.cancel();return json({error:"Request too large"},413);}chunks.push(value);}
  const bytes=new Uint8Array(total);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}b=JSON.parse(new TextDecoder().decode(bytes));
 }catch{return json({error:"Invalid event"},400);}
 if(!b||!uuid.test(b.visitor_id||"")||!uuid.test(b.session_id||"")||!events.has(b.event_type)||!pathOk(b.page_path)||!["mobile","tablet","desktop"].includes(b.device_category)||!["en","es"].includes(b.language))return json({error:"Invalid event"},400);
 const surface=/^\/(workout|eating)(\/|$)/.test(b.page_path)||b.page_path.includes("free-app")||b.page_path.includes("free-workout")?"free_app":/^\/(apps\/self-love-gym|demos\/self-love-gym-coach-desk|self-love-gym\/coach)(\/|$)/.test(b.page_path)?"coach_panel":"landing";
 const m=b.event_meta||{},meta={};
 // Only categorical metadata, not arbitrary labels, titles, URLs, or form values.
 if(b.event_type==="scroll_depth"){if(![25,50,75,90].includes(m.percent))return json({error:"Invalid event"},400);meta.percent=m.percent;}
 if(b.event_type==="app_open")meta.app=surface;
 if(b.event_type==="session_start")meta.entry_path=b.page_path;
 if(b.event_type==="cta_click")meta.action="free_app_access";
 if(b.event_type==="external_link_click"){const h=hostOk(m.destination);if(h)meta.destination=h;}
 if(["form_start","form_submit"].includes(b.event_type))meta.form="form";
 const source=clean(b.traffic_source,120),medium=clean(b.traffic_medium,120),campaign=clean(b.traffic_campaign,160);
 try{
  // Bounded, best-effort visitor throttling using the existing indexed table.
  // No claim of a global or IP rate limit: public identifiers can be rotated.
  const rows=await query("INSERT INTO public.slg_usage_events (visitor_id,session_id,event_type,surface,page_path,referrer_host,traffic_source,traffic_medium,traffic_campaign,device_category,language,event_meta) SELECT $1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb WHERE (SELECT count(*) FROM public.slg_usage_events WHERE visitor_id=$1::uuid AND created_at>now()-interval '1 minute')<60 RETURNING id",[b.visitor_id,b.session_id,b.event_type,surface,b.page_path,hostOk(b.referrer_host),source,medium,campaign,b.device_category,b.language,JSON.stringify(meta)]);
  if(rows.length!==1)return json({error:"Rate limited"},429);
  return new Response(null,{status:204,headers});
 }catch{return json({error:"Analytics unavailable"},503);}
}
