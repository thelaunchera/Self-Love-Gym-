// Existing two-minute Worker schedule, not a second cron. Use New York calendar
// time so the previous day remains correct across daylight-saving changes.
export async function runCheckoutArchive(controller,env,query){
 if(env.SLG_APP_AUTH_RUNTIME==="staging"||env.STAGING_DATABASE_URL||
    (env.SLG_APP_AUTH_RUNTIME&&env.SLG_APP_AUTH_RUNTIME!=="production")||
    controller?.cron!=="*/2 * * * *"||!Number.isFinite(controller.scheduledTime))return {mode:"skipped"};
 const parts=Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(controller.scheduledTime)).map(({type,value})=>[type,value]));
 // Bounded retry window; inserts are idempotent by Stripe subscription ID.
 if(parts.hour!=="00"||Number(parts.minute)<5||Number(parts.minute)>19)return {mode:"skipped"};
 const localDate=parts.year+"-"+parts.month+"-"+parts.day;
 const rows=await query(`WITH day AS (SELECT $1::date-1 AS archive_date), inserted AS (
 INSERT INTO public.slg_checkout_archives
 (stripe_subscription_id,stripe_customer_id,email,price_id,status,checkout_completed_at,current_period_end,archive_date,archive_source)
 SELECT s.stripe_subscription_id,s.stripe_customer_id,s.email,s.price_id,s.status,s.checkout_completed_at,s.current_period_end,day.archive_date,'automatic'
 FROM public.coach_subscriptions s CROSS JOIN day
 WHERE s.checkout_verified=true
 AND s.checkout_completed_at >= (day.archive_date::timestamp AT TIME ZONE 'America/New_York')
 AND s.checkout_completed_at < ((day.archive_date+1)::timestamp AT TIME ZONE 'America/New_York')
 ON CONFLICT (stripe_subscription_id) DO NOTHING RETURNING 1
 ) SELECT count(*)::integer AS archived_count FROM inserted`,[localDate]);
 const count=rows?.[0]?.archived_count;
 if(!Number.isSafeInteger(Number(count))||count===null||count===undefined||Number(count)<0)throw Error("Archive result unavailable");
 return {mode:"completed",archived_count:Number(count)};
}
