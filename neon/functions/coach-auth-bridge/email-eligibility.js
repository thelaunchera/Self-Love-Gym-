// Revalidate current membership, preferences, owner, recipient and schedule before sending.
const norm=v=>typeof v==='string'?v.trim().toLowerCase():'';
const list=v=>Array.isArray(v)?v:[];
function zonedDateTime(date,time,tz){
 if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return NaN;
 const [y,m,d]=date.split('-').map(Number),[hh,mm]=time.split(':').map(Number),target=Date.UTC(y,m-1,d,hh,mm);
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 let guess=target;for(let i=0;i<3;i++){const p=Object.fromEntries(fmt.formatToParts(new Date(guess)).map(x=>[x.type,x.value]));guess+=target-Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second);}
 const p=Object.fromEntries(fmt.formatToParts(new Date(guess)).map(x=>[x.type,x.value]));
 return Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second)===target?guess:NaN;
}
function isoWeek(date){const d=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate()));d.setUTCDate(d.getUTCDate()+4-(d.getUTCDay()||7));return d.getUTCFullYear()+'-'+String(Math.ceil(((d-Date.UTC(d.getUTCFullYear(),0,1))/86400000+1)/7)).padStart(2,'0');}
export function hasReminderConsent(client,recipient,now=Date.now()){
 if(!client||client.emailConsent!==true||client.email_consent===false||client.unsubscribed===true)return false;
 const email=norm(recipient),at=Date.parse(client.emailConsentAt||'');
 return !!email&&norm(client.email)===email&&norm(client.emailConsentAddress)===email&&Number.isFinite(at)&&at<=now;
}
export function eligibleEmail(item,target,now=Date.now()){
 try{
  if(!target||!target.confirmed||!target.active_membership||!target.brand||!target.email||!item||!norm(item.recipient)||norm(item.recipient)===norm(target.email)||target.already_sent)return false;
  const w=target.workspace||{},p=target.preferences||{},parts=String(item.event_key||'').split(':');
  if(parts[0]!==item.event_type||!parts[1])return false;
  const clientMatches=c=>c&&norm(c.email)===norm(item.recipient)&&norm(c.status)!=='paused'&&hasReminderConsent(c,item.recipient,now);
  if(item.event_type==='session_reminder'){
   if(p.session_reminders!==true||parts.length!==2)return false;
   const s=list(w.sessions).find(x=>String(x.id)===parts[1]);
   if(!s||['completed','cancelled','canceled','attended','noshow'].includes(norm(s.attendance??s.status).replace(/\s+/g,'')))return false;
   const c=list(w.clients).find(x=>String(x.id)===String(s.clientId??s.client_id));
   if(!clientMatches(c))return false;
   const start=zonedDateTime(s.date,s.startTime??s.time,p.timezone||'America/New_York');
   return start>now&&start-now<=86400000;
  }
  if(item.event_type==='checkin_reminder'){
   if(p.checkin_reminders!==true||parts.length!==3)return false;
   const c=list(w.clients).find(x=>String(x.id)===parts[1]);
   if(!clientMatches(c))return false;
   const rows=list(w.checkins).filter(x=>String(x.clientId??x.client_id)===String(c.id)).sort((a,b)=>Date.parse(b.date||b.created_at)-Date.parse(a.date||a.created_at));
   const base=Date.parse(rows[0]?.date||rows[0]?.created_at||c.created_at||c.createdAt||c.joined);
   const due=base+7*86400000;
   if(!Number.isFinite(due)||due>now)return false;
   const cycle=Math.floor((now-due)/(7*86400000));
   return parts[2]===isoWeek(new Date(due+cycle*7*86400000));
  }
  return false;
 }catch{return false;}
}
export async function loadEmailTarget(sql,item){
 const rows=await sql`select u.email,u.email_confirmed_at is not null as confirmed,
 u.raw_user_meta_data->'coach_business_profile'->>'name' as brand,w.workspace,
 jsonb_build_object('session_reminders',p.session_reminders,'checkin_reminders',p.checkin_reminders,'timezone',p.timezone) as preferences,
 exists(select 1 from public.coach_subscriptions s join public.slg_billing_prices b on b.stripe_price_id=s.price_id and b.status in ('active','legacy') where s.email=lower(btrim(u.email)) and s.status in ('active','trialing') and s.checkout_verified=true and s.current_period_end>now()) as active_membership,
 exists(select 1 from public.coach_email_log l where l.coach_id=q.coach_id and l.event_key=q.event_key and l.status='sent') as already_sent
 from public.coach_email_queue q join auth.users u on u.id=q.coach_id join public.coach_workspaces w on w.user_id=q.coach_id join public.coach_email_preferences p on p.coach_id=q.coach_id
 where q.id=${item.id}::uuid and q.coach_id=${item.coach_id}::uuid and q.status='sending' and q.locked_at=${item.lock_token}::timestamptz and q.approved_at is not null and q.approved_by=q.coach_id and q.sent_at is null and q.provider_message_id is null`;
 return rows.length===1?rows[0]:null;
}
