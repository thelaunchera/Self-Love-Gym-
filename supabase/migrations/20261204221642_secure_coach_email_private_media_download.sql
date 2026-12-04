create table if not exists public.slg_coach_email_media_downloads (
 id uuid primary key default gen_random_uuid(),
 coach_id uuid not null references auth.users(id) on delete cascade,
 workout_id text not null,
 source_upload_request_id uuid not null references public.slg_coach_media_requests(id),
 status text not null default 'pending' check (status in ('pending','processing','downloaded','failed','expired')),
 drive_file_id text,
 folder_id text,
 file_name text not null,
 mime_type text not null,
 sha256 text not null,
 content_base64 text,
 created_at timestamptz not null default now(),
 claimed_at timestamptz,
 completed_at timestamptz,
 expires_at timestamptz not null default now()+interval '30 minutes',
 attempt_count integer not null default 0,
 error_code text
);
create index if not exists slg_coach_email_media_downloads_claim_idx on public.slg_coach_email_media_downloads(status,created_at);
create index if not exists slg_coach_email_media_downloads_owner_idx on public.slg_coach_email_media_downloads(coach_id,workout_id,created_at desc);
alter table public.slg_coach_email_media_downloads enable row level security;
revoke all on public.slg_coach_email_media_downloads from anon, authenticated;
grant select,insert on public.slg_coach_email_media_downloads to service_role;
grant update on public.slg_coach_email_media_downloads to service_role;

create or replace function public.slg_queue_coach_email_media_download(p_workout_id text,p_media_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_upload public.slg_coach_media_requests%rowtype; v_folder text; v_sub_ok boolean; v_existing public.slg_coach_email_media_downloads%rowtype;
begin
 if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
 if not exists(select 1 from public.coach_workspaces w cross join lateral jsonb_array_elements(coalesce(w.workspace->'workouts','[]'::jsonb)) x cross join lateral jsonb_array_elements(coalesce(x->'media','[]'::jsonb)) m where w.user_id=v_uid and x->>'id'=p_workout_id and m->>'request_id'=p_media_request_id::text and m->>'status'='completed') then raise exception 'MEDIA_NOT_OWNED_BY_COACH'; end if;
 select * into v_upload from public.slg_coach_media_requests where id=p_media_request_id and coach_id=v_uid and action='upload' and status='completed' and drive_file_id is not null;
 if not found then raise exception 'MEDIA_NOT_READY'; end if;
 select folder_id into v_folder from public.coach_drive_folders where coach_id=v_uid;
 if v_folder is null then raise exception 'PRIVATE_FOLDER_NOT_FOUND'; end if;
 select exists(select 1 from public.app_admins a where a.user_id=v_uid) or exists(select 1 from auth.users u join public.coach_subscriptions s on s.email=lower(btrim(u.email)) join public.slg_billing_prices p on p.stripe_price_id=s.price_id and p.status in ('active','legacy') where u.id=v_uid and u.email_confirmed_at is not null and s.status in ('active','trialing') and s.checkout_verified=true and s.current_period_end>now()) into v_sub_ok;
 if not v_sub_ok then raise exception 'SUBSCRIPTION_NOT_AUTHORIZED'; end if;
 select * into v_existing from public.slg_coach_email_media_downloads where source_upload_request_id=p_media_request_id and coach_id=v_uid and status in ('pending','processing','downloaded') and expires_at>now() order by created_at desc limit 1;
 if found then return jsonb_build_object('request_id',v_existing.id,'status',v_existing.status,'duplicate',true); end if;
 insert into public.slg_coach_email_media_downloads(coach_id,workout_id,source_upload_request_id,drive_file_id,folder_id,file_name,mime_type,sha256)
 values(v_uid,p_workout_id,p_media_request_id,v_upload.drive_file_id,v_folder,v_upload.file_name,v_upload.mime_type,v_upload.sha256)
 returning * into v_existing;
 return jsonb_build_object('request_id',v_existing.id,'status',v_existing.status,'duplicate',false);
end $$;

create or replace function public.slg_next_coach_email_media_download()
returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.slg_coach_email_media_downloads%rowtype; v_ok boolean;
begin
 update public.slg_coach_email_media_downloads set status='expired',content_base64=null,error_code='REQUEST_EXPIRED' where status in ('pending','processing') and expires_at<now();
 select * into v from public.slg_coach_email_media_downloads d where d.status='pending' and d.expires_at>now() and d.attempt_count<3
 and (exists(select 1 from public.app_admins a where a.user_id=d.coach_id) or exists(select 1 from auth.users u join public.coach_subscriptions s on s.email=lower(btrim(u.email)) join public.slg_billing_prices p on p.stripe_price_id=s.price_id and p.status in ('active','legacy') where u.id=d.coach_id and u.email_confirmed_at is not null and s.status in ('active','trialing') and s.checkout_verified=true and s.current_period_end>now()))
 and exists(select 1 from public.slg_coach_media_requests u where u.id=d.source_upload_request_id and u.coach_id=d.coach_id and u.status='completed' and u.drive_file_id=d.drive_file_id)
 and exists(select 1 from public.coach_drive_folders f where f.coach_id=d.coach_id and f.folder_id=d.folder_id)
 order by d.created_at for update skip locked limit 1;
 if v.id is null then return '{}'::jsonb; end if;
 update public.slg_coach_email_media_downloads set status='processing',claimed_at=now(),attempt_count=attempt_count+1 where id=v.id;
 return jsonb_build_object('request_id',v.id,'coach_id',v.coach_id,'drive_file_id',v.drive_file_id,'folder_id',v.folder_id,'file_name',v.file_name,'mime_type',v.mime_type,'sha256',v.sha256);
end $$;

create or replace function public.slg_complete_coach_email_media_download(p_request_id uuid,p_content_base64 text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.slg_coach_email_media_downloads%rowtype; b bytea; h text;
begin
 select * into v from public.slg_coach_email_media_downloads where id=p_request_id and status='processing' and expires_at>now() for update;
 if not found then raise exception 'DOWNLOAD_REQUEST_NOT_ACTIVE'; end if;
 if p_content_base64 is null or length(p_content_base64)>22000000 then raise exception 'INVALID_DOWNLOAD_PAYLOAD'; end if;
 b:=decode(p_content_base64,'base64');
 if octet_length(b)>15728640 then raise exception 'DOWNLOAD_TOO_LARGE'; end if;
 h:=encode(digest(b,'sha256'),'hex');
 if h<>v.sha256 then update public.slg_coach_email_media_downloads set status='failed',error_code='SHA256_MISMATCH',content_base64=null,completed_at=now() where id=p_request_id; raise exception 'SHA256_MISMATCH'; end if;
 update public.slg_coach_email_media_downloads set status='downloaded',content_base64=p_content_base64,completed_at=now() where id=p_request_id;
 return jsonb_build_object('request_id',p_request_id,'status','downloaded','sha256',h);
end $$;
revoke all on function public.slg_queue_coach_email_media_download(text,uuid) from public,anon;
grant execute on function public.slg_queue_coach_email_media_download(text,uuid) to authenticated;
revoke all on function public.slg_next_coach_email_media_download() from public,anon,authenticated;
grant execute on function public.slg_next_coach_email_media_download() to service_role;
revoke all on function public.slg_complete_coach_email_media_download(uuid,text) from public,anon,authenticated;
grant execute on function public.slg_complete_coach_email_media_download(uuid,text) to service_role;
