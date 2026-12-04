create function slg_private.prepare_coach_email_delivery(p_workout_id text) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare v_uid uuid:=auth.uid(); w jsonb; item jsonb; c record; n integer:=0; expected integer; valid integer; total bigint; f text; j slg_private.coach_email_deliveries%rowtype;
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
 values(v_uid,p_workout_id,c.email,'slg-workout-'||encode(sha256(convert_to('workout:'||v_uid::text||':'||p_workout_id||':'||c.email,'UTF8')),'hex'),'prepared')
 on conflict(coach_id,workout_id,recipient) do nothing;
 end loop;
 if n=0 then raise exception 'NO_AUTHORIZED_RECIPIENTS'; end if;
 return jsonb_build_object('status','prepared','recipients',n,'attachments',expected,'sent',0);
end $fn$;
revoke all on function slg_private.prepare_coach_email_delivery(text) from public,anon,authenticated;
grant usage on schema slg_private to authenticated;
grant execute on function slg_private.prepare_coach_email_delivery(text) to authenticated;
create function public.slg_prepare_coach_email_delivery(p_workout_id text) returns jsonb language sql security invoker set search_path='' as $fn$ select slg_private.prepare_coach_email_delivery(p_workout_id) $fn$;
revoke all on function public.slg_prepare_coach_email_delivery(text) from public,anon;
grant execute on function public.slg_prepare_coach_email_delivery(text) to authenticated;
