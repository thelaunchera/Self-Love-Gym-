CREATE OR REPLACE FUNCTION slg_private.next_coach_media_upload()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_request public.slg_coach_media_requests%rowtype; v_folder text;
begin
 update public.slg_coach_media_requests set status='failed',completed_at=now(),content_base64=null,error_code='QUEUE_EXPIRED' where action='upload' and status in ('pending','processing') and created_at < now()-interval '24 hours';
 update public.slg_coach_media_requests r set status='failed',completed_at=now(),content_base64=null,error_code='SUBSCRIPTION_NOT_AUTHORIZED'
 where r.action='upload' and (r.status='pending' or (r.status='processing' and r.claimed_at < now()-interval '20 minutes'))
 and not (exists(select 1 from public.app_admins a where a.user_id=r.coach_id) or exists(select 1 from auth.users u join public.coach_subscriptions s on s.email=lower(btrim(u.email)) join public.slg_billing_prices p on p.stripe_price_id=s.price_id and p.status in ('active','legacy') where u.id=r.coach_id and u.email_confirmed_at is not null and s.status in ('active','trialing') and s.checkout_verified=true and s.current_period_end>now()));
 select r.* into v_request from public.slg_coach_media_requests r join public.coach_drive_folders f on f.coach_id=r.coach_id
 where r.action='upload' and (r.status='pending' or (r.status='processing' and r.claimed_at < now()-interval '20 minutes')) and r.attempt_count<3
 and (exists(select 1 from public.app_admins a where a.user_id=r.coach_id) or exists(select 1 from auth.users u join public.coach_subscriptions s on s.email=lower(btrim(u.email)) join public.slg_billing_prices p on p.stripe_price_id=s.price_id and p.status in ('active','legacy') where u.id=r.coach_id and u.email_confirmed_at is not null and s.status in ('active','trialing') and s.checkout_verified=true and s.current_period_end>now()))
 order by r.created_at for update of r skip locked limit 1;
 if v_request.id is null then return '{}'::jsonb; end if;
 select f.folder_id into v_folder from public.coach_drive_folders f where f.coach_id=v_request.coach_id;
 update public.slg_coach_media_requests set status='processing',claimed_at=now(),attempt_count=attempt_count+1,error_code=null where id=v_request.id;
 return jsonb_build_object('request_id',v_request.id,'coach_id',v_request.coach_id,'folder_id',v_folder,'filename',v_request.id::text||'--'||v_request.file_name,'base64',v_request.content_base64,'mime_type',v_request.mime_type,'sha256',v_request.sha256);
end;
$function$

