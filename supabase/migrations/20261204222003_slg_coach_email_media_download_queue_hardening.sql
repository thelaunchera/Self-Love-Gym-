-- Correct the two Make-only RPCs to use the dedicated private email-download queue.
-- Requests are created by slg_queue_coach_email_media_download after coach ownership checks.

alter table public.slg_coach_media_requests drop constraint if exists slg_coach_media_requests_action_check;
alter table public.slg_coach_media_requests add constraint slg_coach_media_requests_action_check check (action = any (array['connection_test','upload']::text[]));
alter table public.slg_coach_media_requests drop constraint if exists slg_coach_media_requests_upload_check;
alter table public.slg_coach_media_requests add constraint slg_coach_media_requests_upload_check check (
 ((action='connection_test') and kind is null and file_name is null and mime_type is null and size_bytes is null and sha256 is null and content_base64 is null)
 or
 (action='upload' and kind=any(array['logo','photo','video','document']::text[]) and file_name is not null and length(file_name) between 1 and 140 and mime_type is not null and length(mime_type) between 3 and 150 and size_bytes between 1 and 15728640 and sha256 ~ '^[0-9a-f]{64}$' and ((status in ('pending','processing') and content_base64 is not null) or (status in ('completed','failed') and content_base64 is null)))
);
alter table public.slg_coach_media_requests drop column if exists content_expires_at;

create or replace function slg_private.next_coach_email_media_download()
returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare v public.slg_coach_email_media_downloads%rowtype;
begin
 update public.slg_coach_email_media_downloads set status='expired',content_base64=null,error_code='REQUEST_EXPIRED'
 where status in ('pending','processing','downloaded') and expires_at<=now();
 update public.slg_coach_email_media_downloads set status='failed',content_base64=null,error_code='RETRY_LIMIT',completed_at=coalesce(completed_at,now())
 where status='processing' and claimed_at<now()-interval '20 minutes' and attempt_count>=3 and expires_at>now();
 update public.slg_coach_email_media_downloads set status='pending',claimed_at=null,error_code='RETRYABLE_TIMEOUT'
 where status='processing' and claimed_at<now()-interval '20 minutes' and attempt_count<3 and expires_at>now();

 select d.* into v from public.slg_coach_email_media_downloads d
 where d.status='pending' and d.expires_at>now() and d.attempt_count<3
 and (exists(select 1 from public.app_admins a where a.user_id=d.coach_id) or exists(select 1 from auth.users u join public.coach_subscriptions s on s.email=lower(btrim(u.email)) join public.slg_billing_prices p on p.stripe_price_id=s.price_id and p.status in ('active','legacy') where u.id=d.coach_id and u.email_confirmed_at is not null and s.status in ('active','trialing') and s.checkout_verified=true and s.current_period_end>now()))
 and exists(select 1 from public.slg_coach_media_requests u where u.id=d.source_upload_request_id and u.coach_id=d.coach_id and u.action='upload' and u.status='completed' and u.drive_file_id=d.drive_file_id)
 and exists(select 1 from public.coach_drive_folders f where f.coach_id=d.coach_id and f.folder_id=d.folder_id)
 and exists(select 1 from public.coach_workspaces w cross join lateral jsonb_array_elements(coalesce(w.workspace->'workouts','[]'::jsonb)) x cross join lateral jsonb_array_elements(coalesce(x->'media','[]'::jsonb)) m where w.user_id=d.coach_id and x->>'id'=d.workout_id and m->>'request_id'=d.source_upload_request_id::text and m->>'status'='completed')
 order by d.created_at for update skip locked limit 1;
 if v.id is null then return '{}'::jsonb; end if;
 update public.slg_coach_email_media_downloads set status='processing',claimed_at=now(),attempt_count=attempt_count+1,error_code=null where id=v.id;
 return jsonb_build_object('request_id',v.id,'coach_id',v.coach_id,'workout_id',v.workout_id,'source_upload_request_id',v.source_upload_request_id,'drive_file_id',v.drive_file_id,'folder_id',v.folder_id,'file_name',v.file_name,'mime_type',v.mime_type,'sha256',v.sha256,'expires_at',v.expires_at);
end;
$function$;

create or replace function slg_private.complete_coach_email_media_download(p_request_id uuid,p_content_base64 text)
returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare v public.slg_coach_email_media_downloads%rowtype; v_upload public.slg_coach_media_requests%rowtype; v_bytes bytea; v_hash text; v_size integer;
begin
 if p_request_id is null or p_content_base64 is null or length(p_content_base64)<4 or length(p_content_base64)>20971520 or p_content_base64 !~ '^[A-Za-z0-9+/]*={0,2}$' or length(p_content_base64)%4<>0 then raise exception 'INVALID_DOWNLOAD_PAYLOAD' using errcode='22023'; end if;
 begin v_bytes:=decode(p_content_base64,'base64'); exception when others then raise exception 'INVALID_DOWNLOAD_ENCODING' using errcode='22023'; end;
 v_size:=octet_length(v_bytes);
 if v_size<1 or v_size>15728640 then raise exception 'DOWNLOAD_TOO_LARGE' using errcode='22023'; end if;
 v_hash:=encode(extensions.digest(v_bytes,'sha256'),'hex');
 select d.* into v from public.slg_coach_email_media_downloads d where d.id=p_request_id and d.status='processing' and d.claimed_at>now()-interval '20 minutes' and d.expires_at>now() for update;
 if v.id is null then raise exception 'DOWNLOAD_REQUEST_NOT_ACTIVE' using errcode='42501'; end if;
 select u.* into v_upload from public.slg_coach_media_requests u where u.id=v.source_upload_request_id and u.coach_id=v.coach_id and u.action='upload' and u.status='completed' and u.drive_file_id=v.drive_file_id;
 if v_upload.id is null then update public.slg_coach_email_media_downloads set status='failed',content_base64=null,error_code='FILE_OWNERSHIP_NOT_VERIFIED',completed_at=now() where id=p_request_id; return jsonb_build_object('request_id',p_request_id,'status','failed','verified',false,'error_code','FILE_OWNERSHIP_NOT_VERIFIED'); end if;
 if not (exists(select 1 from public.app_admins a where a.user_id=v.coach_id) or exists(select 1 from auth.users u join public.coach_subscriptions s on s.email=lower(btrim(u.email)) join public.slg_billing_prices p on p.stripe_price_id=s.price_id and p.status in ('active','legacy') where u.id=v.coach_id and u.email_confirmed_at is not null and s.status in ('active','trialing') and s.checkout_verified=true and s.current_period_end>now())) then
  update public.slg_coach_email_media_downloads set status='failed',content_base64=null,error_code='SUBSCRIPTION_NOT_AUTHORIZED',completed_at=now() where id=p_request_id;
  return jsonb_build_object('request_id',p_request_id,'status','failed','verified',false,'error_code','SUBSCRIPTION_NOT_AUTHORIZED');
 end if;
 if v_size<>v_upload.size_bytes or v_hash<>v.sha256 or v_hash<>v_upload.sha256 then
  update public.slg_coach_email_media_downloads set status='failed',content_base64=null,error_code='SHA256_OR_SIZE_MISMATCH',completed_at=now() where id=p_request_id;
  return jsonb_build_object('request_id',p_request_id,'status','failed','verified',false,'error_code','SHA256_OR_SIZE_MISMATCH');
 end if;
 if not exists(select 1 from public.coach_drive_folders f where f.coach_id=v.coach_id and f.folder_id=v.folder_id)
 or not exists(select 1 from public.coach_workspaces w cross join lateral jsonb_array_elements(coalesce(w.workspace->'workouts','[]'::jsonb)) x cross join lateral jsonb_array_elements(coalesce(x->'media','[]'::jsonb)) m where w.user_id=v.coach_id and x->>'id'=v.workout_id and m->>'request_id'=v.source_upload_request_id::text and m->>'status'='completed') then
  update public.slg_coach_email_media_downloads set status='failed',content_base64=null,error_code='WORKOUT_MEDIA_OWNERSHIP_CHANGED',completed_at=now() where id=p_request_id;
  return jsonb_build_object('request_id',p_request_id,'status','failed','verified',false,'error_code','WORKOUT_MEDIA_OWNERSHIP_CHANGED');
 end if;
 update public.slg_coach_email_media_downloads set status='downloaded',content_base64=p_content_base64,completed_at=now(),error_code=null where id=p_request_id;
 return jsonb_build_object('request_id',p_request_id,'status','downloaded','verified',true,'size_bytes',v_size,'sha256',v_hash,'expires_at',v.expires_at);
end;
$function$;

create or replace function public.slg_next_coach_email_media_download()
returns jsonb language sql set search_path to ''
as $function$ select slg_private.next_coach_email_media_download() $function$;
create or replace function public.slg_complete_coach_email_media_download(p_request_id uuid,p_content_base64 text)
returns jsonb language sql set search_path to ''
as $function$ select slg_private.complete_coach_email_media_download(p_request_id,p_content_base64) $function$;

revoke all on function slg_private.next_coach_email_media_download() from public,anon,authenticated;
revoke all on function slg_private.complete_coach_email_media_download(uuid,text) from public,anon,authenticated;
revoke all on function public.slg_next_coach_email_media_download() from public,anon,authenticated;
revoke all on function public.slg_complete_coach_email_media_download(uuid,text) from public,anon,authenticated;
grant usage on schema slg_private to service_role;
grant execute on function slg_private.next_coach_email_media_download() to service_role;
grant execute on function slg_private.complete_coach_email_media_download(uuid,text) to service_role;
grant execute on function public.slg_next_coach_email_media_download() to service_role;
grant execute on function public.slg_complete_coach_email_media_download(uuid,text) to service_role;