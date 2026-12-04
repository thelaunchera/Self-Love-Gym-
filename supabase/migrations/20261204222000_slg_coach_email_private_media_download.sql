-- Server-only private Coach Desk email attachment retrieval.
-- Make claims only files already registered as completed uploads for the same coach.
alter table public.slg_coach_media_requests
  add column if not exists content_expires_at timestamptz;

alter table public.slg_coach_media_requests
  drop constraint if exists slg_coach_media_requests_action_check;
alter table public.slg_coach_media_requests
  add constraint slg_coach_media_requests_action_check
  check (action = any (array['connection_test','upload','email_download']::text[]));

alter table public.slg_coach_media_requests
  drop constraint if exists slg_coach_media_requests_upload_check;
alter table public.slg_coach_media_requests
  add constraint slg_coach_media_requests_upload_check check (
    (
      action = 'connection_test'
      and kind is null and file_name is null and mime_type is null
      and size_bytes is null and sha256 is null and content_base64 is null
      and drive_file_id is null and content_expires_at is null
    )
    or
    (
      action = 'upload'
      and kind = any (array['logo','photo','video','document']::text[])
      and file_name is not null and length(file_name) between 1 and 140
      and mime_type is not null and length(mime_type) between 3 and 150
      and size_bytes between 1 and 15728640
      and sha256 ~ '^[0-9a-f]{64}$'
      and content_expires_at is null
      and (
        (status in ('pending','processing') and content_base64 is not null)
        or (status in ('completed','failed') and content_base64 is null)
      )
    )
    or
    (
      action = 'email_download'
      and kind = any (array['logo','photo','video','document']::text[])
      and file_name is not null and length(file_name) between 1 and 140
      and mime_type is not null and length(mime_type) between 3 and 150
      and size_bytes between 1 and 15728640
      and sha256 ~ '^[0-9a-f]{64}$'
      and drive_file_id ~ '^[A-Za-z0-9_-]{10,200}$'
      and (
        (status in ('pending','processing') and content_base64 is null and content_expires_at is null)
        or (status = 'completed' and content_base64 is not null and content_expires_at is not null)
        or (status = 'failed' and content_base64 is null)
      )
    )
  );

create index if not exists slg_coach_media_email_download_queue_idx
  on public.slg_coach_media_requests (created_at)
  where action = 'email_download' and status in ('pending','processing');

create or replace function slg_private.next_coach_email_media_download()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_request public.slg_coach_media_requests%rowtype;
  v_folder text;
begin
  -- Expire temporary payloads and stale queue entries; do not leave file bytes resident.
  update public.slg_coach_media_requests
     set status='failed', completed_at=coalesce(completed_at,now()),
         content_base64=null, content_expires_at=null, error_code='DOWNLOAD_EXPIRED'
   where action='email_download' and status='completed'
     and content_expires_at <= now();

  update public.slg_coach_media_requests
     set status='failed', completed_at=now(), content_base64=null,
         content_expires_at=null, error_code='QUEUE_EXPIRED'
   where action='email_download' and status in ('pending','processing')
     and created_at < now()-interval '24 hours';

  update public.slg_coach_media_requests r
     set status='failed', completed_at=now(), content_base64=null,
         content_expires_at=null, error_code='SUBSCRIPTION_NOT_AUTHORIZED'
   where r.action='email_download'
     and (r.status='pending' or (r.status='processing' and r.claimed_at < now()-interval '20 minutes'))
     and not (
       exists(select 1 from public.app_admins a where a.user_id=r.coach_id)
       or exists(
         select 1
           from auth.users u
           join public.coach_subscriptions s on s.email=lower(btrim(u.email))
           join public.slg_billing_prices p on p.stripe_price_id=s.price_id
                and p.status in ('active','legacy')
          where u.id=r.coach_id and u.email_confirmed_at is not null
            and s.status in ('active','trialing')
            and s.checkout_verified=true and s.current_period_end>now()
       )
     );

  -- A stale claim may be retried, but a request is never claimable more than three times.
  update public.slg_coach_media_requests
     set status='failed', completed_at=now(), error_code='RETRY_LIMIT'
   where action='email_download' and status='processing'
     and claimed_at < now()-interval '20 minutes' and attempt_count >= 3;

  select r.* into v_request
    from public.slg_coach_media_requests r
    join public.coach_drive_folders f on f.coach_id=r.coach_id
   where r.action='email_download'
     and (r.status='pending' or (r.status='processing' and r.claimed_at < now()-interval '20 minutes'))
     and r.attempt_count < 3
     and r.drive_file_id ~ '^[A-Za-z0-9_-]{10,200}$'
     and (
       exists(select 1 from public.app_admins a where a.user_id=r.coach_id)
       or exists(
         select 1
           from auth.users u
           join public.coach_subscriptions s on s.email=lower(btrim(u.email))
           join public.slg_billing_prices p on p.stripe_price_id=s.price_id
                and p.status in ('active','legacy')
          where u.id=r.coach_id and u.email_confirmed_at is not null
            and s.status in ('active','trialing')
            and s.checkout_verified=true and s.current_period_end>now()
       )
     )
     and exists(
       select 1 from public.slg_coach_media_requests uploaded
        where uploaded.action='upload'
          and uploaded.status='completed'
          and uploaded.coach_id=r.coach_id
          and uploaded.drive_file_id=r.drive_file_id
     )
   order by r.created_at
   for update of r skip locked
   limit 1;

  if v_request.id is null then return '{}'::jsonb; end if;

  select f.folder_id into v_folder
    from public.coach_drive_folders f
   where f.coach_id=v_request.coach_id;

  update public.slg_coach_media_requests
     set status='processing', claimed_at=now(), attempt_count=attempt_count+1,
         error_code=null
   where id=v_request.id;

  return jsonb_build_object(
    'request_id',v_request.id,
    'coach_id',v_request.coach_id,
    'drive_file_id',v_request.drive_file_id,
    'folder_id',v_folder,
    'file_name',v_request.file_name,
    'mime_type',v_request.mime_type,
    'size_bytes',v_request.size_bytes,
    'sha256',v_request.sha256
  );
end;
$function$;

create or replace function slg_private.complete_coach_email_media_download(
  p_request_id uuid,
  p_content_base64 text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_request public.slg_coach_media_requests%rowtype;
  v_bytes bytea;
  v_size integer;
  v_hash text;
  v_expiry timestamptz;
begin
  if p_request_id is null or p_content_base64 is null
     or length(p_content_base64) < 4
     or length(p_content_base64) > 20971520
     or p_content_base64 !~ '^[A-Za-z0-9+/]*={0,2}$'
     or length(p_content_base64) % 4 <> 0 then
    raise exception 'Invalid private media payload' using errcode='22023';
  end if;

  begin
    v_bytes := decode(p_content_base64,'base64');
  exception when others then
    raise exception 'Invalid private media encoding' using errcode='22023';
  end;

  v_size := octet_length(v_bytes);
  v_hash := encode(extensions.digest(v_bytes,'sha256'),'hex');

  select r.* into v_request
    from public.slg_coach_media_requests r
   where r.id=p_request_id
     and r.action='email_download'
     and r.status='processing'
     and r.claimed_at > now()-interval '20 minutes'
   for update;

  if v_request.id is null then
    raise exception 'Private media request is not authorized or has expired' using errcode='42501';
  end if;

  if v_size <> v_request.size_bytes or v_hash <> v_request.sha256 then
    update public.slg_coach_media_requests
       set status='failed', completed_at=now(), content_base64=null,
           content_expires_at=null, error_code='INTEGRITY_MISMATCH'
     where id=p_request_id;
    raise exception 'Private media integrity verification failed' using errcode='22000';
  end if;

  if not (
    exists(select 1 from public.app_admins a where a.user_id=v_request.coach_id)
    or exists(
      select 1
        from auth.users u
        join public.coach_subscriptions s on s.email=lower(btrim(u.email))
        join public.slg_billing_prices p on p.stripe_price_id=s.price_id
             and p.status in ('active','legacy')
       where u.id=v_request.coach_id and u.email_confirmed_at is not null
         and s.status in ('active','trialing')
         and s.checkout_verified=true and s.current_period_end>now()
    )
  ) then
    update public.slg_coach_media_requests
       set status='failed', completed_at=now(), content_base64=null,
           content_expires_at=null, error_code='SUBSCRIPTION_NOT_AUTHORIZED'
     where id=p_request_id;
    raise exception 'Coach subscription is not active' using errcode='42501';
  end if;

  if not exists(
    select 1 from public.slg_coach_media_requests uploaded
     where uploaded.action='upload' and uploaded.status='completed'
       and uploaded.coach_id=v_request.coach_id
       and uploaded.drive_file_id=v_request.drive_file_id
  ) then
    update public.slg_coach_media_requests
       set status='failed', completed_at=now(), content_base64=null,
           content_expires_at=null, error_code='FILE_OWNERSHIP_NOT_VERIFIED'
     where id=p_request_id;
    raise exception 'Private file ownership could not be verified' using errcode='42501';
  end if;

  v_expiry := now()+interval '10 minutes';
  update public.slg_coach_media_requests
     set status='completed', completed_at=now(), content_base64=p_content_base64,
         content_expires_at=v_expiry, error_code=null
   where id=p_request_id;

  return jsonb_build_object(
    'request_id',p_request_id,
    'status','completed',
    'verified',true,
    'size_bytes',v_size,
    'sha256',v_hash,
    'content_expires_at',v_expiry
  );
end;
$function$;

create or replace function public.slg_next_coach_email_media_download()
returns jsonb
language sql
set search_path to ''
as $function$
  select slg_private.next_coach_email_media_download()
$function$;

create or replace function public.slg_complete_coach_email_media_download(
  p_request_id uuid,
  p_content_base64 text
)
returns jsonb
language sql
set search_path to ''
as $function$
  select slg_private.complete_coach_email_media_download(p_request_id,p_content_base64)
$function$;

revoke all on function slg_private.next_coach_email_media_download() from public,anon,authenticated;
revoke all on function slg_private.complete_coach_email_media_download(uuid,text) from public,anon,authenticated;
revoke all on function public.slg_next_coach_email_media_download() from public,anon,authenticated;
revoke all on function public.slg_complete_coach_email_media_download(uuid,text) from public,anon,authenticated;
grant usage on schema slg_private to service_role;
grant execute on function slg_private.next_coach_email_media_download() to service_role;
grant execute on function slg_private.complete_coach_email_media_download(uuid,text) to service_role;
grant execute on function public.slg_next_coach_email_media_download() to service_role;
grant execute on function public.slg_complete_coach_email_media_download(uuid,text) to service_role;
