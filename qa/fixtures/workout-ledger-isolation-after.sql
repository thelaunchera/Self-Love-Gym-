-- Executed only in the disposable GitHub Actions PostgreSQL service.
INSERT INTO auth.users VALUES ('11111111-1111-4111-8111-111111111111','coach@example.invalid',now());
INSERT INTO public.app_admins VALUES ('11111111-1111-4111-8111-111111111111');
INSERT INTO public.coach_workspaces VALUES ('11111111-1111-4111-8111-111111111111',
 '{"workouts":[{"id":"w","title":"Routine","details":"QA","target":"group","media":[]}],"clients":[{"id":"a","status":"Active","email":"native@example.invalid"},{"id":"b","status":"Active","email":"legacy@example.invalid"}]}');
INSERT INTO slg_private.coach_email_deliveries(coach_id,workout_id,recipient,idempotency_key,status,created_at,claimed_at,attempt_count)
VALUES
 ('11111111-1111-4111-8111-111111111111','w','native@example.invalid','slg-native-workout-prepared','prepared',now()-interval '2 hours',NULL,0),
 ('11111111-1111-4111-8111-111111111111','n','pending@example.invalid','slg-native-workout-pending','pending',now(),NULL,0),
 ('11111111-1111-4111-8111-111111111111','n','expired@example.invalid','slg-native-workout-expired','pending',now()-interval '2 hours',NULL,0),
 ('11111111-1111-4111-8111-111111111111','n','processing@example.invalid','slg-native-workout-processing','processing',now()-interval '2 hours',now()-interval '10 minutes',1);
CREATE TEMP TABLE native_before AS SELECT * FROM slg_private.coach_email_deliveries;
DO $test$
DECLARE result jsonb; native_id uuid; legacy_id uuid; provider_id text:='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
BEGIN
 result:=slg_private.next_coach_email_delivery();
 IF result<>'{}'::jsonb THEN RAISE EXCEPTION 'global claim accessed native row'; END IF;
 result:=slg_private.next_coach_email_delivery_scoped('11111111-1111-4111-8111-111111111111','n');
 IF result<>'{}'::jsonb THEN RAISE EXCEPTION 'scoped claim accessed native row'; END IF;
 SELECT id INTO native_id FROM slg_private.coach_email_deliveries WHERE idempotency_key='slg-native-workout-processing';
 BEGIN
  PERFORM public.slg_confirm_coach_email_delivery(native_id,provider_id);
  RAISE EXCEPTION 'native confirmation unexpectedly accepted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'DELIVERY_NOT_FOUND' THEN RAISE; END IF;
 END;
 result:=slg_private.prepare_coach_email_delivery('w');
 IF (result->>'recipients')::int<>2 THEN RAISE EXCEPTION 'legacy prepare regression'; END IF;
 result:=slg_private.next_coach_email_delivery_scoped('11111111-1111-4111-8111-111111111111','w');
 IF result->>'recipient' IS DISTINCT FROM 'legacy@example.invalid' THEN RAISE EXCEPTION 'legacy scoped claim regression'; END IF;
 legacy_id:=(result->>'request_id')::uuid;
 result:=public.slg_confirm_coach_email_delivery(legacy_id,provider_id);
 IF result->>'status' IS DISTINCT FROM 'sent' THEN RAISE EXCEPTION 'legacy confirmation regression'; END IF;
 IF EXISTS(SELECT * FROM native_before EXCEPT SELECT * FROM slg_private.coach_email_deliveries)
 OR EXISTS(SELECT * FROM slg_private.coach_email_deliveries WHERE idempotency_key LIKE 'slg-native-workout-%' EXCEPT SELECT * FROM native_before)
 THEN RAISE EXCEPTION 'native historical snapshot changed'; END IF;
END $test$;
SELECT 'PASS: native prepared, pending, expired, and processing receipts remain unchanged; legacy prepare, scoped claim and confirmation still work' AS result;
