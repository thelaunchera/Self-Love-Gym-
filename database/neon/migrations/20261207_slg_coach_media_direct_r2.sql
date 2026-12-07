-- Neon rehearsal migration: preserve legacy Coach media rows while enabling direct private R2.
-- REVIEW / APPLY ONLY AFTER the Neon owner confirms the target branch.
-- This file is additive for data: it never deletes or rewrites existing media rows.
begin;

lock table public.slg_coach_media_requests in share row exclusive mode;

alter table public.slg_coach_media_requests
  add column if not exists r2_object_key text,
  add column if not exists storage_provider text not null default 'legacy',
  add column if not exists storage_verified_at timestamptz;

-- Preserve the existing modes while adding direct_r2.
alter table public.slg_coach_media_requests
  drop constraint if exists slg_coach_media_requests_transfer_mode_check;
alter table public.slg_coach_media_requests
  add constraint slg_coach_media_requests_transfer_mode_check
  check (transfer_mode in ('legacy_queue','direct_make','direct_r2'));

-- Replace the legacy 15 MiB constraint with a 100 MiB ceiling.
-- Legacy rows keep their existing Base64 requirements; direct_r2 never stores payload bytes in Neon.
alter table public.slg_coach_media_requests
  drop constraint if exists slg_coach_media_requests_upload_check;
alter table public.slg_coach_media_requests
  add constraint slg_coach_media_requests_upload_check
  check (
    (
      action = 'connection_test'
      and kind is null and file_name is null and mime_type is null
      and size_bytes is null and sha256 is null and content_base64 is null
      and r2_object_key is null
    )
    or
    (
      action = 'upload'
      and kind in ('logo','photo','video','document')
      and file_name is not null and length(file_name) between 1 and 140
      and mime_type is not null and length(mime_type) between 3 and 150
      and size_bytes between 1 and 104857600
      and sha256 ~ '^[0-9a-f]{64}$'
      and (
        (
          transfer_mode = 'legacy_queue'
          and (
            (status in ('pending','processing') and content_base64 is not null and r2_object_key is null)
            or (status in ('completed','failed') and content_base64 is null)
          )
        )
        or
        (
          transfer_mode = 'direct_make'
          and content_base64 is null
          and (status in ('pending','processing','failed') or (status = 'completed' and drive_file_id is not null))
        )
        or
        (
          transfer_mode = 'direct_r2'
          and content_base64 is null
          and (
            (status in ('pending','processing','failed') and (r2_object_key is null or r2_object_key <> ''))
            or (status = 'completed' and r2_object_key is not null and r2_object_key <> '' and storage_provider = 'r2' and storage_verified_at is not null)
          )
        )
      )
    )
  );

alter table public.slg_coach_media_requests
  add constraint slg_coach_media_r2_key_shape
  check (
    r2_object_key is null
    or (
      storage_provider = 'r2'
      and r2_object_key ~ '^coaches/[0-9a-f-]{36}/media/[0-9a-f-]{36}/[0-9a-f]{64}$'
    )
  );

create unique index if not exists slg_coach_media_r2_object_key_uidx
  on public.slg_coach_media_requests (r2_object_key)
  where r2_object_key is not null;

-- Preserve existing RLS configuration. No client-facing policies are added here:
-- all reservation/confirmation writes must go through the authenticated server controller.

commit;
