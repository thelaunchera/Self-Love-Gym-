import {nativeIsolationReady,nativeStart,nativeAuditSql,nativeClaimSql,nativeReadSql,nativeFinishSql} from "./native-app-email.mjs";
import {emailDesignDefaults,normalizeDesign,assetUrl} from "./studio-email-design.mjs";
// Preserve the existing EN/ES Workout and Better Eating templates, ported from
// supabase/functions/slg-app-email-worker/index.ts. No provider access in audit mode.
const esc=(v)=>v.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const validEmail=(v)=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)&&v.length<=180;
function copy(appId,eventType,locale) {
 const es=locale==="es",better=appId==="better-eating";
 if(appId!=="better-eating"&&appId!=="self-love-gym-free") {
  if(eventType==="welcome")return es?{subject:"Bienvenida — tu cuenta ya está lista",title:"Tu espacio ya está preparado.",body:"Tu cuenta está lista. Explora la aplicación a tu ritmo y vuelve cuando quieras.",cta:"ABRIR LA APLICACIÓN"}:{subject:"Welcome — your account is ready",title:"Your space is ready.",body:"Your account is ready. Explore the app at your own pace and come back whenever you like.",cta:"OPEN THE APP"};
  if(eventType==="followup_day_2")return es?{subject:"Un pequeño paso para hoy",title:"No hace falta hacerlo todo de una vez.",body:"Prueba una sola función de la aplicación y descubre cómo puede ayudarte. Los pasos pequeños también cuentan.",cta:"VOLVER A LA APLICACIÓN"}:{subject:"One small step for today",title:"You don't have to do everything at once.",body:"Try just one feature in the app and see how it can help. Small steps count, too.",cta:"RETURN TO THE APP"};
  return es?{subject:"¿Cómo va tu primera semana?",title:"Tu próxima visita puede ser sencilla.",body:"Vuelve a la aplicación, revisa lo que te ha resultado útil y elige un próximo paso que encaje contigo.",cta:"ABRIR LA APLICACIÓN"}:{subject:"How is your first week going?",title:"Your next visit can be simple.",body:"Open the app again, revisit what has been useful and choose a next step that works for you.",cta:"OPEN THE APP"};
 }
 if(better) {
  if(eventType==="welcome")return es?{subject:"Bienvenida a Better Eating — una semana más sencilla",title:"Tu semana puede empezar con algo pequeño.",body:"Tu cuenta gratuita ya está lista. Planifica unas pocas comidas, guarda tus ideas favoritas y crea una lista de compras sin complicarte.",cta:"ABRIR BETTER EATING"}:{subject:"Welcome to Better Eating — make this week a little easier",title:"Your week can start with one small step.",body:"Your free account is ready. Plan a few meals, save favorite ideas and build a grocery list without overthinking it.",cta:"OPEN BETTER EATING"};
  if(eventType==="followup_day_2")return es?{subject:"No necesitas planificarlo todo",title:"Una comida planeada ya es un buen comienzo.",body:"Elige una receta que te guste y deja listos solo los ingredientes principales. Better Eating está ahí para ayudarte a simplificar, no para añadir presión.",cta:"PLANIFICAR UNA COMIDA"}:{subject:"You don't have to plan everything",title:"One planned meal is a good start.",body:"Choose one recipe you enjoy and get just the main ingredients ready. Better Eating is here to make things simpler, not add pressure.",cta:"PLAN ONE MEAL"};
  return es?{subject:"Un pequeño reinicio para tu próxima semana",title:"Haz que la próxima semana sea un poco más fácil.",body:"Revisa tus comidas favoritas, reutiliza lo que ya tienes y añade solo lo que falta a tu lista. Pequeños pasos también cuentan.",cta:"PREPARAR MI SEMANA"}:{subject:"A gentle reset for your next week",title:"Make next week a little easier.",body:"Review your favorite meals, reuse what you already have and add only what is missing to your list. Small steps count, too.",cta:"PLAN MY WEEK"};
 }
 if(eventType==="welcome")return es?{subject:"Bienvenida a Self Love Gym — tu espacio empieza aquí",title:"Empieza a tu ritmo. Este espacio es tuyo.",body:"Tu cuenta gratuita ya está lista. Explora los entrenamientos para principiantes, guarda tus favoritos y celebra cada pequeño paso.",cta:"ABRIR MIS ENTRENAMIENTOS"}:{subject:"Welcome to Self Love Gym — your little space starts here",title:"Start at your own pace. This space is yours.",body:"Your free account is ready. Explore beginner-friendly workouts, save your favorites and celebrate every small step.",cta:"OPEN MY WORKOUTS"};
 if(eventType==="followup_day_2")return es?{subject:"Un entrenamiento corto también cuenta",title:"Cinco minutos siguen siendo cinco minutos para ti.",body:"No necesitas un día perfecto ni una rutina larga. Elige un entrenamiento suave, muévete a tu ritmo y para si algo no se siente bien.",cta:"ELEGIR UN ENTRENAMIENTO"}:{subject:"A short workout still counts",title:"Five minutes are still five minutes for you.",body:"You don't need a perfect day or a long routine. Choose a gentle workout, move at your own pace and stop if something doesn't feel right.",cta:"PICK A WORKOUT"};
 return es?{subject:"¿Cómo te has sentido esta semana?",title:"Cada pequeño paso merece reconocimiento.",body:"Vuelve a revisar tus entrenamientos, observa qué te hizo sentir bien y elige un próximo paso que encaje con tu semana real.",cta:"VOLVER A SELF LOVE GYM"}:{subject:"How has your week been feeling?",title:"Every small step deserves a little credit.",body:"Take another look at your workouts, notice what felt good and choose a next step that fits your real week.",cta:"RETURN TO SELF LOVE GYM"};
}
function emailMarkup(app,event,prefs,locale,native=false,branding=null) {
 const better=event.app_id==="better-eating";
  const c=copy(event.app_id,event.event_type,locale),name=String(app.name||"Self Love Gym"),url=event.app_id==="self-love-gym-free"?"https://gym.thelaunchera.com/workout/":event.app_id==="better-eating"?"https://gym.thelaunchera.com/eating/":String(app.app_url),unsubscribe="https://gym.thelaunchera.com/email-preferences/"+(native?"native/":"")+"?token="+encodeURIComponent(String(prefs.unsubscribe_token));
 const isFollowup=event.event_type!=="welcome";
 const greeting=locale==="es"?"Hola":"Hi";
 const footer=locale==="es"?(isFollowup?"Recibes estos consejos porque aceptaste recibir seguimientos de esta aplicación gratuita. Puedes darte de baja cuando quieras.":"Este es el correo de bienvenida de tu cuenta. Puedes administrar tus preferencias de correo aquí."):(isFollowup?"You're receiving these tips because you opted in to follow-up emails from this free app. You can unsubscribe at any time.":"This is your account welcome email. You can manage your email preferences here.");
 const photo=better?(event.event_type==="welcome"?"eating-2026.jpeg":event.event_type==="followup_day_2"?"contact-2026.png":"hero-2026.jpeg"):(event.event_type==="welcome"?"workouts-2026.jpeg":event.event_type==="followup_day_2"?"hero-2026.jpeg":"coach-2026.jpeg");
 const accent=branding?.accent||(better?"#35634b":"#9b365b"),soft=better?"#e4eddf":"#f5dce5",page=branding?.background||(better?"#f5f7f1":"#fbf8fc");
 const cardColor=branding?.card||"#fffefa",textColor=branding?.text||"#514c46",buttonColor=branding?.button||accent;
 const heroUrl=branding?.hero_asset_id?assetUrl(branding.hero_asset_id):"https://gym.thelaunchera.com/self-love-gym/photos/"+photo;
 const logoUrl=branding?.logo_asset_id?assetUrl(branding.logo_asset_id):"https://gym.thelaunchera.com/self-love-gym/photos/0A23A1F3-5229-43C2-AECF-26A5D28A9E3F.png";
 const logoMarkup=branding?(branding.logo_asset_id&&branding.logo_visible?'<img src="'+esc(logoUrl)+'" alt="Self Love Gym" width="72" height="72" style="display:block;width:72px;height:auto;border:0">':'<strong style="color:'+accent+';font-size:13px">SLG</strong>'):'<img src="'+logoUrl+'" alt="Self Love Gym" width="72" height="72" style="display:block;width:72px;height:72px;border:0;outline:none;text-decoration:none">';
  const foodHero=branding?.hero_visible===false?"":'<div style="width:100%;max-height:260px;overflow:hidden;background:'+soft+'"><img src="'+esc(heroUrl)+'" alt="'+(better?'Fresh meal planning inspiration':'Beginner-friendly workout inspiration')+'" width="580" style="display:block;width:100%;height:auto;max-height:260px;object-fit:cover"></div>';
 const html='<div style="margin:0;padding:28px 14px;background:'+page+';font-family:Arial,Helvetica,sans-serif;color:#242321"><div style="max-width:580px;margin:0 auto;background:'+cardColor+';border:1px solid #e5dfd6;border-radius:18px;overflow:hidden">'+foodHero+'<div style="padding:28px 28px 12px"><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px"><tr><td valign="middle" width="72" style="padding:0 12px 0 0">'+logoMarkup+'</td><td valign="middle" style="font-size:11px;font-weight:bold;letter-spacing:2px;color:#a85e70">'+esc(name.toUpperCase())+'</td></tr></table><p style="margin:0 0 10px;color:#77716a;font-size:14px">'+greeting+',</p><h1 style="margin:0 0 16px;font-size:28px;line-height:1.2;font-weight:600">'+esc(c.title)+'</h1><p style="margin:0;color:'+textColor+';font-size:15px;line-height:1.75">'+esc(c.body)+'</p><p style="margin:28px 0"><a href="'+esc(url)+'" style="display:inline-block;padding:14px 22px;background:'+buttonColor+';color:#fff;border-radius:999px;text-decoration:none;font-weight:bold;font-size:12px;letter-spacing:.5px">'+esc(c.cta)+'</a></p><p style="margin:0 0 24px;color:#77716a;font-size:13px;line-height:1.6">'+(locale==="es"?"Con cariño,":"With care,")+'<br><strong>'+esc(name)+'</strong></p></div><div style="border-top:1px solid #e5dfd6;padding:18px 28px;background:'+page+'"><p style="margin:0;color:#77716a;font-size:11px;line-height:1.6">'+esc(footer)+' <a href="'+esc(unsubscribe)+'" style="color:'+accent+'"> '+(locale==="es"?"Administrar preferencias":"Manage preferences")+'</a></p></div></div></div>';
 const textBody=c.title+"\n\n"+c.body+"\n\n"+c.cta+": "+url+"\n\n"+footer+"\n"+unsubscribe;
 return {subject:c.subject,html,text:textBody,unsubscribe};
}

const eligibility = `
 JOIN slg_private.auth_identity_map m ON m.legacy_user_id=e.user_id AND m.mapping_status='verified'
 JOIN auth.users a ON a.id=m.legacy_user_id AND a.email_confirmed_at IS NOT NULL
 JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id AND u."emailVerified"=true
  AND lower(btrim(a.email))=lower(btrim(u.email)) AND lower(btrim(e.recipient_email))=lower(btrim(u.email))
 JOIN public.slg_app_email_preferences p ON p.user_id=e.user_id AND p.app_id=e.app_id
 JOIN public.slg_neon_app_email_preferences np ON np.neon_user_id=m.neon_auth_user_id AND np.app_id=e.app_id
 JOIN public.slg_product_settings app ON app.id=e.app_id AND app.public_status='published'
 WHERE e.app_id IN ('better-eating','self-love-gym-free')
 AND e.event_type IN ('followup_day_2','followup_day_7')
 AND e.provider_message_id IS NULL AND e.sent_at IS NULL
 AND p.marketing_consent AND p.followups_enabled AND p.unsubscribed_at IS NULL
 AND np.marketing_consent AND np.followups_enabled AND np.unsubscribed_at IS NULL
 AND p.unsubscribe_token=np.unsubscribe_token
 AND (app.access_mode='free' OR (app.access_mode='paid' AND EXISTS (
  SELECT 1 FROM public.slg_app_entitlements ent WHERE ent.user_id=e.user_id AND ent.app_id=e.app_id
  AND ent.status IN ('active','trialing') AND (ent.current_period_end IS NULL OR ent.current_period_end>now()))))
`;
const auditSql=`SELECT count(*)::int AS eligible FROM public.slg_app_email_events e ${eligibility}
 AND e.status IN ('queued','failed') AND e.scheduled_at<=now() AND COALESCE(e.next_attempt_at,e.scheduled_at)<=now()`;
const claimSql=`WITH eligible AS (
 SELECT e.id FROM public.slg_app_email_events e
 JOIN slg_private.app_email_release r ON r.event_id=e.id AND r.state='approved'
 ${eligibility}
 AND e.status='queued' AND e.attempt_count=0 AND e.locked_at IS NULL
 AND e.scheduled_at<=now() AND COALESCE(e.next_attempt_at,e.scheduled_at)<=now()
 AND length(e.idempotency_key) BETWEEN 1 AND 200
 ORDER BY e.scheduled_at,e.id LIMIT 1 FOR UPDATE OF e,r SKIP LOCKED
 ), claim AS (
 UPDATE slg_private.app_email_release r SET state='claimed',claimed_at=now()
 FROM eligible x WHERE r.event_id=x.id AND r.state='approved' RETURNING r.event_id
 ) UPDATE public.slg_app_email_events e SET status='sending',locked_at=now(),attempt_count=attempt_count+1
 FROM claim c WHERE e.id=c.event_id RETURNING e.id`;
const readSql=`SELECT e.id,e.app_id,e.event_type,e.recipient_email,e.idempotency_key,np.locale,
 np.unsubscribe_token,app.name,app.app_url FROM public.slg_app_email_events e
 JOIN slg_private.app_email_release r ON r.event_id=e.id AND r.state='claimed'
 ${eligibility} AND e.id=$1::uuid AND e.status='sending'`;
const finishSql=`WITH finished AS (UPDATE slg_private.app_email_release SET state=$2,finished_at=now()
 WHERE event_id=$1::uuid AND state='claimed' RETURNING event_id)
 UPDATE public.slg_app_email_events e SET status=CASE WHEN $2='accepted' THEN 'sent' WHEN $2='cancelled' THEN 'cancelled' ELSE 'failed' END,
 sent_at=CASE WHEN $2='accepted' THEN now() ELSE e.sent_at END,
 provider_message_id=CASE WHEN $2='accepted' THEN $3 ELSE e.provider_message_id END,
 locked_at=NULL,last_error=CASE WHEN $2='accepted' THEN NULL ELSE $2 END
 FROM finished f WHERE e.id=f.event_id AND e.status='sending' RETURNING e.id`;
// A saved Studio-wide design is optional; missing settings or a query outage
// must never interrupt previously approved welcome or follow-up delivery.
async function activeGymEmailBranding(query){
 try{
  const rows=await query("SELECT settings FROM slg_private.studio_email_branding WHERE template_key='default' ORDER BY updated_at DESC LIMIT 2",[]);
  if(rows.length!==1)return null;
  return {...emailDesignDefaults,...normalizeDesign(rows[0].settings)};
 }catch{return null}
}
async function deliverAppEmail(env,e,send,native=false,branding=null){
 const content=emailMarkup({name:e.name,app_url:e.app_url},e,e,e.locale==="es"?"es":"en",native,branding);
 let receipt=null;
 try{
  const response=await send("https://api.resend.com/emails",{method:"POST",redirect:"manual",signal:AbortSignal.timeout(15000),headers:{Authorization:"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":e.idempotency_key},body:JSON.stringify({from:"Self Love Gym <hello@thelaunchera.com>",to:[e.recipient_email],reply_to:"hello@thelaunchera.com",subject:content.subject,html:content.html,text:content.text,headers:{"List-Unsubscribe":"<"+content.unsubscribe+">"}})});
  const result=await response.json().catch(()=>null);
  if(response.ok&&typeof result?.id==="string"&&result.id.trim()&&result.id.length<=200)receipt=result.id;
 }catch{}
 return receipt;
}
async function runNativeQueue(env,query,send,start,branding){
 let claimed=0,accepted=0,cancelled=0,needsReview=0;
 for(let i=0;i<10;i++){
  const rows=await query(nativeClaimSql,[start]);
  if(rows.length===0)break;
  if(rows.length!==1)throw Error("Unexpected native claim");
  const id=rows[0].id;claimed++;
  const candidates=await query(nativeReadSql,[start,id]);
  const e=candidates[0];
  if(candidates.length!==1||!validEmail(String(e?.recipient_email||""))||!/^[a-f0-9-]{36}$/i.test(String(e?.unsubscribe_token||""))||typeof e?.idempotency_key!=="string"||!e.idempotency_key||e.idempotency_key.length>200){
   const result=await query(nativeFinishSql,[id,"cancelled",null]);
   if(result.length!==1)throw Error("Native cancellation not confirmed");
   cancelled++;continue;
  }
  const receipt=await deliverAppEmail(env,e,send,true,branding);
  const result=await query(nativeFinishSql,[id,receipt?"accepted":"needs_review",receipt]);
  if(result.length!==1)throw Error("Native provider result not recorded; manual reconciliation required");
  if(receipt)accepted++;else needsReview++;
 }
 return {claimed,accepted,cancelled,needsReview};
}
export async function runAppEmailCron(env,query,send=fetch){
 const mode=env.ENABLE_APP_EMAIL_CRON;
 if(mode!=="audit"&&mode!=="send"&&mode!=="native-send")return {mode:"disabled"};
 if(env.STAGING_DATABASE_URL||env.SLG_APP_AUTH_RUNTIME==="staging")throw Error("Cron production isolation guard");
 if(mode==="audit"){
  const counts=await query(auditSql,[]);
  const start=nativeStart(env);
  const native=start?await query(nativeAuditSql,[start]):null;
  return {mode:"audit",eligible:Number(counts[0]?.eligible||0),...(native?{nativeEligible:Number(native[0]?.eligible||0)}:{}),sent:0};
 }
 if(mode==="native-send"){
  const start=nativeStart(env);
  if(!nativeIsolationReady(env)||!start||!env.RESEND_API_KEY)return {mode:"blocked",sent:0};
  const branding=await activeGymEmailBranding(query);
  const native=await runNativeQueue(env,query,send,start,branding);
  return {mode:"native-send",native};
 }
 // Activation requires a separate verified legacy cutover and functioning Neon unsubscribe.
 // Both flags remain absent until those checks are certified. Historical rows are never approved here.
 if(env.APP_EMAIL_LEGACY_RETIRED!=="true"||env.APP_EMAIL_NEON_UNSUBSCRIBE_VERIFIED!=="true"||!env.RESEND_API_KEY)return {mode:"blocked",sent:0};
 const branding=await activeGymEmailBranding(query);
 let claimed=0,accepted=0,cancelled=0,needsReview=0;
 for(let i=0;i<10;i++){
  const rows=await query(claimSql,[]);
  if(rows.length===0)break;
  if(rows.length!==1)throw Error("Unexpected claim");
  const id=rows[0].id;claimed++;
  const candidates=await query(readSql,[id]);
  if(candidates.length!==1){
   const result=await query(finishSql,[id,"cancelled",null]);
   if(result.length!==1)throw Error("Cancellation not confirmed");
   cancelled++;continue;
  }
  const e=candidates[0];
  if(!validEmail(String(e.recipient_email||""))||!/^[a-f0-9-]{36}$/i.test(String(e.unsubscribe_token||""))||typeof e.idempotency_key!=="string"||!e.idempotency_key||e.idempotency_key.length>200){
   const result=await query(finishSql,[id,"cancelled",null]);
   if(result.length!==1)throw Error("Cancellation not confirmed");
   cancelled++;continue;
  }
  const receipt=await deliverAppEmail(env,e,send,false,branding);
  // Never auto-retry ambiguous provider results, including a crash after acceptance.
  const result=await query(finishSql,[id,receipt?"accepted":"needs_review",receipt]);
  if(result.length!==1)throw Error("Provider result not recorded; manual reconciliation required");
  if(receipt)accepted++;else needsReview++;
 }
 const start=nativeStart(env);
 const native=start?await runNativeQueue(env,query,send,start,branding):null;
 return {mode:"send",claimed,accepted,cancelled,needsReview,...(native?{native}:{})};
}
