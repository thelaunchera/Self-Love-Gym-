-- Synthetic only. Exact existing production constraints are loaded before this script.
DO $test$
DECLARE
 owner_id uuid:='11111111-1111-4111-8111-111111111111';
 other_id uuid:='22222222-2222-4222-8222-222222222222';
 media_id uuid:='33333333-3333-4333-8333-333333333333';
 pending_id uuid:='44444444-4444-4444-8444-444444444444';
 broken_id uuid:='55555555-5555-4555-8555-555555555555';
 digest text:=repeat('a',64);
 obj_key text;
 prior_completed timestamptz:=now()-interval '1 day';
BEGIN
 obj_key:='coaches/'||owner_id||'/media/'||media_id||'/'||digest;
 INSERT INTO public.coach_drive_folders(coach_id,folder_id) VALUES(owner_id,'synthetic-folder-id'),(other_id,'other-folder-id');
 INSERT INTO public.slg_coach_media_requests(id,coach_id,action,status,completed_at,kind,file_name,mime_type,size_bytes,sha256,drive_file_id,transfer_mode,storage_provider)
 VALUES(media_id,owner_id,'upload','completed',prior_completed,'photo','fixture.png','image/png',128,digest,'synthetic-drive-id','direct_make','legacy'),
 (pending_id,owner_id,'upload','processing',NULL,'photo','pending.png','image/png',128,repeat('b',64),NULL,'direct_make','legacy'),
 (broken_id,owner_id,'upload','completed',prior_completed,'photo','unsupported.gif','image/gif',128,repeat('c',64),'synthetic-other-id','direct_make','legacy');
 IF slg_private.commit_verified_legacy_media(other_id,media_id,'synthetic-drive-id','other-folder-id','direct_make',digest,128,'image/png',obj_key) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Foreign owner accepted'; END IF;
 IF slg_private.commit_verified_legacy_media(owner_id,media_id,'synthetic-drive-id','wrong-folder','direct_make',digest,128,'image/png',obj_key) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Wrong folder accepted'; END IF;
 IF slg_private.commit_verified_legacy_media(owner_id,media_id,'synthetic-drive-id','synthetic-folder-id','direct_make',digest,129,'image/png',obj_key) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Wrong size accepted'; END IF;
 IF slg_private.commit_verified_legacy_media(owner_id,media_id,'synthetic-drive-id','synthetic-folder-id','direct_make',digest,128,'image/png','wrong-key') IS DISTINCT FROM false THEN RAISE EXCEPTION 'Wrong key accepted'; END IF;
 IF slg_private.commit_verified_legacy_media(owner_id,pending_id,NULL,'synthetic-folder-id','direct_make',repeat('b',64),128,'image/png','coaches/'||owner_id||'/media/'||pending_id||'/'||repeat('b',64)) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Processing record accepted'; END IF;
 BEGIN
  PERFORM slg_private.commit_verified_legacy_media(owner_id,broken_id,'synthetic-other-id','synthetic-folder-id','direct_make',repeat('c',64),128,'image/gif','coaches/'||owner_id||'/media/'||broken_id||'/'||repeat('c',64));
  RAISE EXCEPTION 'Invalid R2 MIME accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM slg_private.coach_media_migration_history) THEN RAISE EXCEPTION 'Failed attempts mutated history'; END IF;
 IF slg_private.commit_verified_legacy_media(owner_id,media_id,'synthetic-drive-id','synthetic-folder-id','direct_make',digest,128,'image/png',obj_key) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Eligible receipt rejected'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.slg_coach_media_requests WHERE id=media_id AND coach_id=owner_id AND storage_provider='r2' AND transfer_mode='direct_r2' AND r2_object_key=obj_key AND storage_verified_at IS NOT NULL AND drive_file_id IS NULL AND completed_at=prior_completed AND sha256=digest) THEN RAISE EXCEPTION 'Canonical receipt incorrect'; END IF;
 IF NOT EXISTS(SELECT 1 FROM slg_private.coach_media_migration_history WHERE coach_media_migration_history.media_id='33333333-3333-4333-8333-333333333333'::uuid AND drive_file_id='synthetic-drive-id') THEN RAISE EXCEPTION 'Source history missing'; END IF;
 IF slg_private.commit_verified_legacy_media(owner_id,media_id,'synthetic-drive-id','synthetic-folder-id','direct_make',digest,128,'image/png',obj_key) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Exact repeat not idempotent'; END IF;
 IF slg_private.commit_verified_legacy_media(owner_id,media_id,'wrong-drive-id','synthetic-folder-id','direct_make',digest,128,'image/png',obj_key) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Different original accepted'; END IF;
 IF (SELECT count(*) FROM slg_private.coach_media_migration_history)<>1 THEN RAISE EXCEPTION 'Duplicate archive'; END IF;
 IF has_function_privilege('anon','slg_private.commit_verified_legacy_media(uuid,uuid,text,text,text,text,integer,text,text)','EXECUTE') OR has_function_privilege('authenticated','slg_private.commit_verified_legacy_media(uuid,uuid,text,text,text,text,integer,text,text)','EXECUTE') OR has_table_privilege('anon','slg_private.coach_media_migration_history','SELECT') OR has_table_privilege('authenticated','slg_private.coach_media_migration_history','SELECT') THEN RAISE EXCEPTION 'Client role privilege leak'; END IF;
END $test$;
SELECT 'PASS: atomic same-ID conversion, exact source archive, invalid attempts rolled back, repeat safe, client roles denied';
