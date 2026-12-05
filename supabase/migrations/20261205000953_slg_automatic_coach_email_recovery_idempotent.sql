alter table slg_private.coach_email_deliveries add column attempt_count integer not null default 0 check(attempt_count between 0 and 3), add column payload_sha256 text check(payload_sha256 is null or payload_sha256 ~ '^[a-f0-9]{64}$');
create index slg_coach_email_deliveries_recovery_idx on slg_private.coach_email_deliveries(status,created_at,claimed_at) where status in ('pending','processing') and resend_id is null;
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
 where resend_id is null and (
   (status='processing' and claimed_at<now()-interval '5 minutes' and (attempt_count>=3 or payload_sha256 is null or created_at<=now()-interval '1 hour'))
   or (status='pending' and (attempt_count>=3 or created_at<=now()-interval '1 hour'))
 );
 select * into j from slg_private.coach_email_deliveries
 where resend_id is null and attempt_count<3 and created_at>now()-interval '1 hour'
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
end $function$
;
