// Staging-only data operations. No payment creation, provider calls or email delivery.
const keys=['welcome','before','attendance','today','after','nutrition'];
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const text=(v,max)=>typeof v==='string'&&v.length<=max;
const defaults={coachName:'',name:'',phone:'',brandColor:'#222222',signature:''};
const prefs={inquiry_followups:false,new_client_followups:false,session_reminders:false,checkin_reminders:false,timezone:'America/New_York'};
const fail=(status,error)=>[status,{ok:false,error}];
const ok=data=>[200,{ok:true,...data}];
function profile(raw){
 const p=object(raw)?raw:{};
 return {...defaults,...Object.fromEntries(Object.keys(defaults).filter(k=>typeof p[k]==='string').map(k=>[k,p[k]])),brandColor:/^#[0-9a-f]{6}$/i.test(p.brandColor)?p.brandColor:defaults.brandColor};
}
export function cleanProfile(p){
 if(!object(p)||Object.keys(p).some(k=>!Object.hasOwn(defaults,k)))return null;
 const v={...defaults,...p};
 if(!text(v.coachName,120)||v.coachName.includes('@')||!text(v.name,120)||!text(v.phone,40)||!text(v.signature,1000)||typeof v.brandColor!=='string'||!/^#[0-9a-f]{6}$/i.test(v.brandColor))return null;
 if(!/^[+()0-9 .-]{7,40}$/.test(v.phone.trim())||v.phone.replace(/\D/g,'').length<7)return null;
 return Object.fromEntries(Object.entries(v).map(([k,s])=>[k,s.trim()]));
}
export function cleanTemplates(input){
 if(!object(input)||Object.keys(input).some(k=>!keys.includes(k)))return null;
 const result={};
 for(const [key,locales] of Object.entries(input)){
  if(!object(locales)||Object.keys(locales).some(k=>!['en','es'].includes(k)))return null;
  for(const [locale,item] of Object.entries(locales)){
   if(!object(item)||!text(item.subject,160)||!text(item.body,4000))return null;
   (result[key]??={})[locale]={subject:item.subject.trim(),body:item.body.trim()};
  }
 }
 return result;
}
function normalizeTemplates(raw){
 const out={};
 for(const key of keys){
  const item=raw?.[key];
  if(text(item?.subject,160)&&text(item?.body,4000))out[key]={en:{subject:item.subject,body:item.body}};
  else for(const locale of ['en','es'])if(text(item?.[locale]?.subject,160)&&text(item?.[locale]?.body,4000))(out[key]??={})[locale]={subject:item[locale].subject,body:item[locale].body};
 }
 return out;
}
export async function coachDataAction(sql,owner,action,data){
 switch(action){
 case 'profile-read': {
  const rows=await sql`select raw_user_meta_data->'coach_business_profile' as profile from auth.users where id=${owner}::uuid`;
  return rows.length===1?ok({data:profile(rows[0].profile)}):fail(404,'profile_not_found');
 }
 case 'profile-write': {
  const clean=cleanProfile(data);if(!clean)return fail(400,'invalid_profile');
  const rows=await sql`update auth.users set raw_user_meta_data=jsonb_set(coalesce(raw_user_meta_data,'{}'::jsonb),'{coach_business_profile}',${JSON.stringify(clean)}::jsonb,true),updated_at=now() where id=${owner}::uuid returning id`;
  return rows.length===1?ok({data:clean}):fail(404,'profile_not_found');
 }
 case 'templates-read': {
  const rows=await sql`select raw_user_meta_data->'coach_email_templates' as templates from auth.users where id=${owner}::uuid`;
  return rows.length===1?ok({data:normalizeTemplates(rows[0].templates)}):fail(404,'profile_not_found');
 }
 case 'templates-write': {
  const clean=cleanTemplates(data);if(!clean)return fail(400,'invalid_templates');
  // Merge only the recognized language entries atomically; preserve all unrelated metadata.
  const rows=await sql`update auth.users set raw_user_meta_data=jsonb_set(coalesce(raw_user_meta_data,'{}'::jsonb),'{coach_email_templates}',(
   select coalesce(jsonb_object_agg(k,coalesce(case when prior->k ? 'subject' then jsonb_build_object('en',prior->k) when jsonb_typeof(prior->k)='object' then prior->k end,'{}'::jsonb)||coalesce(patch->k,'{}'::jsonb)),'{}'::jsonb)
   from (select coalesce(raw_user_meta_data->'coach_email_templates','{}'::jsonb) prior,${JSON.stringify(clean)}::jsonb patch) v
   cross join unnest(array['welcome','before','attendance','today','after','nutrition']) as k
  ),true),updated_at=now() where id=${owner}::uuid returning raw_user_meta_data->'coach_email_templates' as templates`;
  return rows.length===1?ok({data:normalizeTemplates(rows[0].templates)}):fail(404,'profile_not_found');
 }
 case 'email-preferences-read': {
  const rows=await sql`select inquiry_followups,new_client_followups,session_reminders,checkin_reminders,timezone from public.coach_email_preferences where coach_id=${owner}::uuid`;
  return ok({preferences:rows[0]??prefs});
 }
 case 'email-queue-list': {
  const items=await sql`select id,event_type,recipient,subject,body,locale,status,scheduled_at,created_at,approved_at,approved_by,attempt_count,last_error,locked_at from public.coach_email_queue where coach_id=${owner}::uuid and status in ('pending','needs_review','failed','sending') order by created_at desc limit 100`;
  return ok({items});
 }
 case 'payment-list': {
  const [links,payments]=await Promise.all([
   sql`select id,coach_id,client_id,membership_id,stripe_payment_link_id,stripe_product_id,stripe_price_id,url,name,amount_cents,currency,billing_interval,active,created_at,updated_at,manual_payment_id from public.coach_owned_payment_links where coach_id=${owner}::uuid order by created_at desc`,
   sql`select id,coach_id,payment_link_id,client_id,membership_id,stripe_event_id,stripe_checkout_session_id,stripe_payment_intent_id,stripe_invoice_id,stripe_subscription_id,amount_cents,amount_refunded_cents,currency,status,customer_email,description,paid_at,created_at,updated_at from public.coach_owned_payments where coach_id=${owner}::uuid order by created_at desc limit 100`
  ]);return ok({links,payments});
 }
 default:return fail(400,'unsupported_action');
 }
}
