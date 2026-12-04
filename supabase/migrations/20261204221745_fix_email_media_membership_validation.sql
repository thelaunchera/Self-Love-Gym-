create or replace function public.slg_queue_coach_email_media_download(p_workout_id text,p_media_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_upload public.slg_coach_media_requests%rowtype; v_folder text; v_sub_ok boolean; v_existing public.slg_coach_email_media_downloads%rowtype;
begin
 if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
 if not exists(select 1 from public.coach_workspaces w cross join lateral jsonb_array_elements(coalesce(w.workspace->'workouts','[]'::jsonb)) x cross join lateral jsonb_array_elements(coalesce(x->'media','[]'::jsonb)) m where w.user_id=v_uid and x->>'id'=p_workout_id and m->>'request_id'=p_media_request_id::text) then raise exception 'MEDIA_NOT_OWNED_BY_COACH'; end if;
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
