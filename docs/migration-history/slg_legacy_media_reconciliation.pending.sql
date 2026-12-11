-- Pending review: archive original source references privately before converting existing receipt.
-- Never run this migration against production before SQL and physical-storage QA.
BEGIN;
CREATE TABLE IF NOT EXISTS slg_private.coach_media_migration_history (
 media_id uuid PRIMARY KEY REFERENCES public.slg_coach_media_requests(id),
 coach_id uuid NOT NULL,
 drive_file_id text NOT NULL,
 folder_id text NOT NULL,
 original_transfer_mode text NOT NULL,
 sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 size_bytes integer NOT NULL CHECK(size_bytes BETWEEN 12 AND 104857600),
 mime_type text NOT NULL,
 r2_object_key text NOT NULL,
 migrated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON slg_private.coach_media_migration_history FROM PUBLIC, anon, authenticated;
-- Invoke only from the trusted production backend after physical R2 verification.
-- One transaction, same media ID, no overwrite, no deletion of original Drive objects.
CREATE OR REPLACE FUNCTION slg_private.commit_verified_legacy_media(
 p_coach uuid,p_media uuid,p_drive text,p_folder text,p_mode text,p_sha text,p_size integer,p_mime text,p_key text
) RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE m public.slg_coach_media_requests%ROWTYPE;
BEGIN
 SELECT * INTO m FROM public.slg_coach_media_requests WHERE id=p_media AND coach_id=p_coach FOR UPDATE;
 IF NOT FOUND OR p_key IS DISTINCT FROM ('coaches/'||p_coach::text||'/media/'||p_media::text||'/'||p_sha)
 OR m.action IS DISTINCT FROM 'upload' OR m.status IS DISTINCT FROM 'completed'
 OR m.sha256 IS DISTINCT FROM p_sha OR m.size_bytes IS DISTINCT FROM p_size OR m.mime_type IS DISTINCT FROM p_mime THEN RETURN false; END IF;
 IF m.storage_provider='r2' THEN
  RETURN m.transfer_mode='direct_r2' AND m.r2_object_key=p_key AND m.storage_verified_at IS NOT NULL AND EXISTS(
    SELECT 1 FROM slg_private.coach_media_migration_history h WHERE h.media_id=p_media AND h.coach_id=p_coach AND h.drive_file_id=p_drive AND h.folder_id=p_folder AND h.original_transfer_mode=p_mode AND h.sha256=p_sha AND h.size_bytes=p_size AND h.mime_type=p_mime AND h.r2_object_key=p_key);
 END IF;
 IF m.storage_provider IS DISTINCT FROM 'legacy' OR m.transfer_mode IS DISTINCT FROM p_mode OR p_mode NOT IN ('legacy_queue','direct_make')
 OR m.drive_file_id IS DISTINCT FROM p_drive OR p_drive IS NULL OR p_folder IS NULL OR m.r2_object_key IS NOT NULL OR m.storage_verified_at IS NOT NULL OR m.content_base64 IS NOT NULL
 OR NOT EXISTS(SELECT 1 FROM public.coach_drive_folders f WHERE f.coach_id=p_coach AND f.folder_id=p_folder) THEN RETURN false; END IF;
 INSERT INTO slg_private.coach_media_migration_history(media_id,coach_id,drive_file_id,folder_id,original_transfer_mode,sha256,size_bytes,mime_type,r2_object_key)
 VALUES(p_media,p_coach,p_drive,p_folder,p_mode,p_sha,p_size,p_mime,p_key);
 UPDATE public.slg_coach_media_requests SET storage_provider='r2',transfer_mode='direct_r2',drive_file_id=NULL,r2_object_key=p_key,storage_verified_at=now() WHERE id=p_media AND coach_id=p_coach;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION slg_private.commit_verified_legacy_media(uuid,uuid,text,text,text,text,integer,text,text) FROM PUBLIC, anon, authenticated;
COMMIT;
