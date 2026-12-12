-- Restricted media RPCs. JWT verified by existing Worker; resolve verified subject on every call.
-- Only call complete_media after physical R2 integrity check. No table grants.
BEGIN;
create function slg_media_api.reserve_media(p_subject uuid,p_kind text,p_name text,p_mime text,p_size bigint,p_hash text)
returns table(id uuid, coach_id uuid, kind text, file_name text, mime_type text, size_bytes bigint, sha256 text, status text, storage_provider text, storage_verified_at timestamptz) language plpgsql security definer set search_path='' as $fn$
declare v_owner uuid;
begin
 select case when count(*)=1 then min(historical_coach_id)::uuid else null end into v_owner from slg_media_api.resolve_coach(p_subject);
 if v_owner is null then return; end if;
 if p_name is null or length(btrim(p_name)) not between 1 and 140 or p_name ~ '[[:cntrl:]]' or strpos(p_name,'/')>0 or strpos(p_name,chr(92))>0 or p_size is null or p_size not between 12 and 104857600 or p_hash is null or p_hash !~ '^[a-f0-9]{64}$' or not coalesce((p_kind in ('photo','logo') and p_mime in ('image/png','image/jpeg','image/webp')) or (p_kind='video' and p_mime in ('video/mp4','video/quicktime','video/webm')) or (p_kind='document' and p_mime='application/pdf'),false) then return; end if;
 perform pg_advisory_xact_lock(hashtextextended('slg-media:'||v_owner::text,0));
 insert into public.slg_coach_media_requests(coach_id,action,status,kind,file_name,mime_type,size_bytes,sha256,transfer_mode,storage_provider)
 values(v_owner,'upload','pending',p_kind,btrim(p_name),p_mime,p_size,p_hash,'direct_r2','r2')
 on conflict do nothing;
 return query select r.id,r.coach_id,r.kind,r.file_name,r.mime_type,r.size_bytes::bigint,r.sha256,r.status,r.storage_provider,r.storage_verified_at from public.slg_coach_media_requests r
 where r.coach_id=v_owner and r.sha256=p_hash and r.kind=p_kind and r.file_name=btrim(p_name) and r.mime_type=p_mime and r.size_bytes=p_size and r.action='upload' and r.transfer_mode='direct_r2' and r.status in ('pending','completed');
end $fn$;

create function slg_media_api.find_media(p_subject uuid,p_id uuid)
returns table(id uuid, coach_id uuid, kind text, file_name text, mime_type text, size_bytes bigint, sha256 text, status text, storage_provider text, storage_verified_at timestamptz) language plpgsql stable security definer set search_path='' as $fn$
declare v_owner uuid;
begin
 select case when count(*)=1 then min(historical_coach_id)::uuid else null end into v_owner from slg_media_api.resolve_coach(p_subject);
 if v_owner is null then return; end if;
 return query select r.id,r.coach_id,r.kind,r.file_name,r.mime_type,r.size_bytes::bigint,r.sha256,r.status,r.storage_provider,r.storage_verified_at from public.slg_coach_media_requests r where r.coach_id=v_owner and r.id=p_id and r.action='upload' and r.transfer_mode='direct_r2' and r.status in ('pending','completed');
end $fn$;

create function slg_media_api.complete_media(p_subject uuid,p_id uuid,p_key text)
returns table(id uuid, coach_id uuid, kind text, file_name text, mime_type text, size_bytes bigint, sha256 text, status text, storage_provider text, storage_verified_at timestamptz) language plpgsql security definer set search_path='' as $fn$
declare v_owner uuid;
begin
 select case when count(*)=1 then min(historical_coach_id)::uuid else null end into v_owner from slg_media_api.resolve_coach(p_subject);
 if v_owner is null then return; end if;
 update public.slg_coach_media_requests r set status='completed',completed_at=now(),storage_verified_at=now(),r2_object_key=p_key
 where r.coach_id=v_owner and r.id=p_id and r.action='upload' and r.transfer_mode='direct_r2' and r.storage_provider='r2' and r.status='pending' and r.content_base64 is null and p_key='coaches/'||v_owner::text||'/media/'||p_id::text||'/'||r.sha256;
 return query select r.id,r.coach_id,r.kind,r.file_name,r.mime_type,r.size_bytes::bigint,r.sha256,r.status,r.storage_provider,r.storage_verified_at from public.slg_coach_media_requests r where r.coach_id=v_owner and r.id=p_id and r.transfer_mode='direct_r2' and r.status='completed' and r.storage_provider='r2' and r.storage_verified_at is not null and r.r2_object_key=p_key and p_key='coaches/'||v_owner::text||'/media/'||p_id::text||'/'||r.sha256;
end $fn$;

revoke all on function slg_media_api.reserve_media(uuid,text,text,text,bigint,text) from public;

grant execute on function slg_media_api.reserve_media(uuid,text,text,text,bigint,text) to slg_media_worker;

revoke all on function slg_media_api.find_media(uuid,uuid) from public;

grant execute on function slg_media_api.find_media(uuid,uuid) to slg_media_worker;

revoke all on function slg_media_api.complete_media(uuid,uuid,text) from public;

grant execute on function slg_media_api.complete_media(uuid,uuid,text) to slg_media_worker;
COMMIT;
