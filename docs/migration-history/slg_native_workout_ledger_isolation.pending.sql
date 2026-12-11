-- Staged only: preserve the existing ledger; isolate native workout receipts from legacy writers.
-- Production application requires separate reviewed release and read-back. No rows are modified here.
BEGIN;
DO $guard$
BEGIN
 IF md5(pg_get_functiondef('slg_confirm_coach_email_delivery(uuid,text)'::regprocedure)) IS DISTINCT FROM '1d2f1545a9884ac7b72749f1b46b7c1a' THEN RAISE EXCEPTION 'Unexpected legacy function drift: slg_confirm_coach_email_delivery(uuid,text)'; END IF;
 IF md5(pg_get_functiondef('slg_private.next_coach_email_delivery()'::regprocedure)) IS DISTINCT FROM 'f436fb157d3ef068d96a7703fa95dae9' THEN RAISE EXCEPTION 'Unexpected legacy function drift: slg_private.next_coach_email_delivery()'; END IF;
 IF md5(pg_get_functiondef('slg_private.next_coach_email_delivery_scoped(uuid,text)'::regprocedure)) IS DISTINCT FROM '6fa00de6978fe426e945175aab4453f7' THEN RAISE EXCEPTION 'Unexpected legacy function drift: slg_private.next_coach_email_delivery_scoped(uuid,text)'; END IF;
 IF md5(pg_get_functiondef('slg_private.prepare_coach_email_delivery(text)'::regprocedure)) IS DISTINCT FROM '4ba618a8ee9f03651e3e0315c08146e1' THEN RAISE EXCEPTION 'Unexpected legacy function drift: slg_private.prepare_coach_email_delivery(text)'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.slg_confirm_coach_email_delivery(p_request_id uuid, p_resend_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare j slg_private.coach_email_deliveries%rowtype;
begin
 if p_resend_id is null or p_resend_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then raise exception 'INVALID_RESEND_ID'; end if;
 select * into j from slg_private.coach_email_deliveries where id=p_request_id for update;
 if not found or j.idempotency_key LIKE 'slg-native-workout-%' then raise exception 'DELIVERY_NOT_FOUND'; end if;
 if j.status='sent' and j.resend_id=p_resend_id then return jsonb_build_object('status','sent','resend_id',j.resend_id); end if;
 if j.status<>'processing' or j.resend_id is not null then raise exception 'INVALID_DELIVERY_STATE'; end if;
 update slg_private.coach_email_deliveries set status='sent',resend_id=p_resend_id where id=j.id;
 return jsonb_build_object('status','sent','resend_id',p_resend_id);
end $function$;

CREATE OR REPLACE FUNCTION slg_private.next_coach_email_delivery()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j slg_private.coach_email_deliveries%rowtype; w jsonb; item jsonb; a jsonb; f text; n int; total bigint; payload jsonb; fingerprint text;
begin
 -- Only retry a known immutable payload within the original one-hour claim window.
 update slg_private.coach_email_deliveries set status='needs_review'
 where idempotency_key NOT LIKE 'slg-native-workout-%' and resend_id is null and (
   (status='processing' and claimed_at<now()-interval '5 minutes' and (attempt_count>=3 or payload_sha256 is null or created_at<=now()-interval '1 hour'))
   or (status='pending' and (attempt_count>=3 or created_at<=now()-interval '1 hour'))
 );
 select * into j from slg_private.coach_email_deliveries
 where idempotency_key NOT LIKE 'slg-native-workout-%' and resend_id is null and attempt_count<3 and created_at>now()-interval '1 hour'
 and (status='pending' or (status='processing' and claimed_at<now()-interval '5 minutes' and payload_sha256 is not null))
 order by created_at for update skip locked limit 1;
 if not found then return '{}'::jsonb; end if;
 if not (exists(select 1 from public.app_admins x where x.user_id=j.coach_id) or exists(select 1 from auth.users u join public.coach_subscriptions s on s.email=lower(btrim(u.email)) join public.slg_billing_prices p on p.stripe_price_id=s.price_id and p.status in ('active','legacy') where u.id=j.coach_id and u.email_confirmed_at is not null and s.status in ('active','trialing') and s.checkout_verified and s.current_period_end>now())) then
 update slg_private.coach_email_deliveries set status='failed' where id=j.id; return '{}'::jsonb; end if;
 select workspace into w from public.coach_workspaces where user_id=j.coach_id;
 select x into item from jsonb_array_elements(coalesce(w->'workouts','[]'::jsonb)) x where x->>'id'=j.workout_id limit 1;
 if item is null or not exists(select 1 from jsonb_array_elements(coalesce(w->'clients','[]'::jsonb)) c where c->>'status'='Active' and lower(btrim(c->>'email'))=j.recipient and (item->>'target'='group' or c->>'id'=item->>'target')) then
 update slg_private.coach_email_deliveries set status='failed' where id=j.id; return '{}'::jsonb; end if;
 select folder_id into f from public.coach_drive_folders where coach_id=j.coach_id;
 select coalesce(jsonb_agg(jsonb_build_object('request_id',r.id,'drive_file_id',r.drive_file_id,'folder_id',f,'file_name',r.file_name,'mime_type',r.mime_type,'size_bytes',r.size_bytes,'sha256',r.sha256) order by m.ord),'[]'::jsonb),count(*),coalesce(sum(r.size_bytes),0) into a,n,total
 from jsonb_array_elements(coalesce(item->'media','[]'::jsonb)) with ordinality m(value,ord)
 join public.slg_coach_media_requests r on r.id::text=m.value->>'request_id' and r.coach_id=j.coach_id and r.action='upload' and r.status='completed' and r.drive_file_id is not null and r.sha256 ~ '^[a-f0-9]{64}$' and r.size_bytes>0;
 if n<>jsonb_array_length(coalesce(item->'media','[]'::jsonb)) or (n>0 and f is null) or total>25*1024*1024 or coalesce(item->>'title','')='' or coalesce(item->>'details','')='' then
 update slg_private.coach_email_deliveries set status='failed' where id=j.id; return '{}'::jsonb; end if;
 payload:=jsonb_build_object('request_id',j.id,'coach_id',j.coach_id,'recipient',j.recipient,'recipients',jsonb_build_array(j.recipient),'subject',left(regexp_replace(item->>'title','[\r\n]','','g'),120),'text',left(item->>'details',20000),'attachments',a,'idempotency_key',j.idempotency_key);
 fingerprint:=encode(sha256(convert_to(payload::text,'UTF8')),'hex');
 if j.payload_sha256 is not null and j.payload_sha256<>fingerprint then
   update slg_private.coach_email_deliveries set status='needs_review' where id=j.id;
   return '{}'::jsonb;
 end if;
 update slg_private.coach_email_deliveries set status='processing',claimed_at=now(),attempt_count=attempt_count+1,payload_sha256=fingerprint where id=j.id;
 return payload;
end $function$;

CREATE OR REPLACE FUNCTION slg_private.next_coach_email_delivery_scoped(p_coach_id uuid, p_workout_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j slg_private.coach_email_deliveries%rowtype; w jsonb; item jsonb; a jsonb; f text; n int; total bigint; payload jsonb; fingerprint text;
begin
 -- Only retry a known immutable payload within the original one-hour claim window.
 update slg_private.coach_email_deliveries set status='needs_review'
 where coach_id=p_coach_id and workout_id=p_workout_id and idempotency_key NOT LIKE 'slg-native-workout-%' and resend_id is null and (
   (status='processing' and claimed_at<now()-interval '5 minutes' and (attempt_count>=3 or payload_sha256 is null or created_at<=now()-interval '1 hour'))
   or (status='pending' and (attempt_count>=3 or created_at<=now()-interval '1 hour'))
 );
 select * into j from slg_private.coach_email_deliveries
 where coach_id=p_coach_id and workout_id=p_workout_id and idempotency_key NOT LIKE 'slg-native-workout-%' and resend_id is null and attempt_count<3 and created_at>now()-interval '1 hour'
 and (status='pending' or (status='processing' and claimed_at<now()-interval '5 minutes' and payload_sha256 is not null))
 order by created_at for update skip locked limit 1;
 if not found then return '{}'::jsonb; end if;
 if not (exists(select 1 from public.app_admins x where x.user_id=j.coach_id) or exists(select 1 from auth.users u join public.coach_subscriptions s on s.email=lower(btrim(u.email)) join public.slg_billing_prices p on p.stripe_price_id=s.price_id and p.status in ('active','legacy') where u.id=j.coach_id and u.email_confirmed_at is not null and s.status in ('active','trialing') and s.checkout_verified and s.current_period_end>now())) then
 update slg_private.coach_email_deliveries set status='failed' where id=j.id; return '{}'::jsonb; end if;
 select workspace into w from public.coach_workspaces where user_id=j.coach_id;
 select x into item from jsonb_array_elements(coalesce(w->'workouts','[]'::jsonb)) x where x->>'id'=j.workout_id limit 1;
 if item is null or not exists(select 1 from jsonb_array_elements(coalesce(w->'clients','[]'::jsonb)) c where c->>'status'='Active' and lower(btrim(c->>'email'))=j.recipient and (item->>'target'='group' or c->>'id'=item->>'target')) then
 update slg_private.coach_email_deliveries set status='failed' where id=j.id; return '{}'::jsonb; end if;
 select folder_id into f from public.coach_drive_folders where coach_id=j.coach_id;
 select coalesce(jsonb_agg(jsonb_build_object('request_id',r.id,'drive_file_id',r.drive_file_id,'folder_id',f,'file_name',r.file_name,'mime_type',r.mime_type,'size_bytes',r.size_bytes,'sha256',r.sha256) order by m.ord),'[]'::jsonb),count(*),coalesce(sum(r.size_bytes),0) into a,n,total
 from jsonb_array_elements(coalesce(item->'media','[]'::jsonb)) with ordinality m(value,ord)
 join public.slg_coach_media_requests r on r.id::text=m.value->>'request_id' and r.coach_id=j.coach_id and r.action='upload' and r.status='completed' and r.drive_file_id is not null and r.sha256 ~ '^[a-f0-9]{64}$' and r.size_bytes>0;
 if n<>jsonb_array_length(coalesce(item->'media','[]'::jsonb)) or (n>0 and f is null) or total>25*1024*1024 or coalesce(item->>'title','')='' or coalesce(item->>'details','')='' then
 update slg_private.coach_email_deliveries set status='failed' where id=j.id; return '{}'::jsonb; end if;
 payload:=jsonb_build_object('request_id',j.id,'coach_id',j.coach_id,'recipient',j.recipient,'recipients',jsonb_build_array(j.recipient),'subject',left(regexp_replace(item->>'title','[\r\n]','','g'),120),'text',left(item->>'details',20000),'attachments',a,'idempotency_key',j.idempotency_key);
 fingerprint:=encode(sha256(convert_to(payload::text,'UTF8')),'hex');
 if j.payload_sha256 is not null and j.payload_sha256<>fingerprint then
   update slg_private.coach_email_deliveries set status='needs_review' where id=j.id;
   return '{}'::jsonb;
 end if;
 update slg_private.coach_email_deliveries set status='processing',claimed_at=now(),attempt_count=attempt_count+1,payload_sha256=fingerprint where id=j.id;
 return payload;
end $function$;

CREATE OR REPLACE FUNCTION slg_private.prepare_coach_email_delivery(p_workout_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid:=auth.uid(); w jsonb; item jsonb; c record; n integer:=0; sent_count integer:=0; expected integer; valid integer; total bigint; f text; j slg_private.coach_email_deliveries%rowtype;
begin
 if v_uid is null or not public.coach_is_approved() then raise exception 'COACH_NOT_AUTHORIZED'; end if;
 select workspace into w from public.coach_workspaces where user_id=v_uid;
 select x into item from jsonb_array_elements(coalesce(w->'workouts','[]'::jsonb)) x where x->>'id'=p_workout_id limit 1;
 if item is null or coalesce(item->>'title','')='' or coalesce(item->>'details','')='' then raise exception 'INVALID_WORKOUT'; end if;
 expected:=jsonb_array_length(coalesce(item->'media','[]'::jsonb));
 select folder_id into f from public.coach_drive_folders where coach_id=v_uid;
 select count(*),coalesce(sum(r.size_bytes),0) into valid,total from jsonb_array_elements(coalesce(item->'media','[]'::jsonb)) m join public.slg_coach_media_requests r on r.id::text=m->>'request_id' and r.coach_id=v_uid and r.action='upload' and r.status='completed' and r.drive_file_id is not null and r.sha256 ~ '^[a-f0-9]{64}$' and r.size_bytes>0;
 if valid<>expected or (expected>0 and f is null) or total>25*1024*1024 then raise exception 'MEDIA_NOT_AUTHORIZED_OR_READY'; end if;
 for c in select distinct lower(btrim(x->>'email')) as email from jsonb_array_elements(coalesce(w->'clients','[]'::jsonb)) x where x->>'status'='Active' and (item->>'target'='group' or x->>'id'=item->>'target') and length(btrim(x->>'email')) between 3 and 254 and btrim(x->>'email') ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+[.][^[:space:]@<>]+$' loop
 n:=n+1; if n>100 then raise exception 'TOO_MANY_RECIPIENTS'; end if;
 insert into slg_private.coach_email_deliveries(coach_id,workout_id,recipient,idempotency_key,status)
 values(v_uid,p_workout_id,c.email,'slg-workout-'||encode(sha256(convert_to('workout:'||v_uid::text||':'||p_workout_id||':'||c.email,'UTF8')),'hex'),'pending')
 on conflict(coach_id,workout_id,recipient) do update set status='pending',created_at=now() where coach_email_deliveries.status='prepared' and coach_email_deliveries.idempotency_key NOT LIKE 'slg-native-workout-%';
 if exists(select 1 from slg_private.coach_email_deliveries e where e.coach_id=v_uid and e.workout_id=p_workout_id and e.recipient=c.email and e.status='sent' and e.resend_id is not null) then sent_count:=sent_count+1; end if;
 end loop;
 if n=0 then raise exception 'NO_AUTHORIZED_RECIPIENTS'; end if;
 return jsonb_build_object('status',case when sent_count=n then 'sent' else 'pending' end,'recipients',n,'attachments',expected,'sent',sent_count);
end $function$;
COMMIT;
