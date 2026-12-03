begin;
CREATE OR REPLACE FUNCTION public.issue_coach_visit_link(p_session_id text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_owner uuid := auth.uid();
  v_workspace jsonb;
  v_session jsonb;
  v_client jsonb;
  v_token text;
begin
  if v_owner is null or not public.coach_is_approved() then raise exception 'Approved coach access required.' using errcode='42501'; end if;
  if p_session_id is null or length(p_session_id) > 100 or length(p_session_id) < 1 then
    raise exception 'Invalid session ID.';
  end if;
  select workspace into v_workspace
  from public.coach_workspaces where user_id = v_owner;
  select item into v_session from jsonb_array_elements(coalesce(v_workspace->'sessions', '[]'::jsonb)) item
  where item->>'id' = p_session_id limit 1;
  if v_session is null then raise exception 'Session not found.'; end if;
  if coalesce(v_session->>'date','') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(v_session->>'startTime','') !~ '^([01]\d|2[0-3]):[0-5]\d$' then
    raise exception 'Set a valid date and start time before making a confirmation link.';
  end if;
  if (v_session->>'date')::date < (now() at time zone 'America/New_York')::date then
    raise exception 'Past visits cannot receive invitations.';
  end if;
  select item into v_client from jsonb_array_elements(coalesce(v_workspace->'clients','[]'::jsonb)) item
  where item->>'id' = v_session->>'clientId' limit 1;
  if v_client is null then raise exception 'Client not found.'; end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.coach_visit_rsvps
    (coach_id, session_id, client_id, visit_date, visit_time, token_hash)
  values
    (v_owner, p_session_id, v_session->>'clientId',
    (v_session->>'date')::date, (v_session->>'startTime')::time,
    encode(extensions.digest(v_token, 'sha256'), 'hex'))
  on conflict (coach_id, session_id) do update set
    client_id = excluded.client_id,
    visit_date = excluded.visit_date,
    visit_time = excluded.visit_time,
    token_hash = excluded.token_hash,
    status = 'Pending',
    attendance_status = 'Scheduled',
    issued_at = now(),
    responded_at = null,
    sent_at = null;
  return 'https://gym.thelaunchera.com/apps/self-love-gym/?visit=' || v_token;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.mark_coach_visit_attendance(p_session_id text, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null or not public.coach_is_approved() then raise exception 'Approved coach access required.' using errcode='42501'; end if;
  if p_status not in ('Scheduled','Attended','NoShow') then raise exception 'Invalid attendance status.'; end if;
  update public.coach_visit_rsvps set attendance_status = p_status
  where coach_id = auth.uid() and session_id = p_session_id;
  if not found then raise exception 'Create the session invitation first.'; end if;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.slg_archive_checkouts(p_archive_date date DEFAULT ((now() AT TIME ZONE 'America/New_York'::text))::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_archived integer := 0;
  v_source text := case when auth.uid() is null then 'automatic' else 'manual' end;
  v_start timestamptz := (p_archive_date::timestamp at time zone 'America/New_York');
  v_end timestamptz := ((p_archive_date + 1)::timestamp at time zone 'America/New_York');
begin
  if auth.uid() is null and not (current_setting('role',true) = 'service_role' or (session_user = 'postgres' and current_setting('role',true) in ('none','postgres'))) then raise exception 'Studio admin access required' using errcode='42501'; end if;
  if auth.uid() is not null and not exists (
    select 1 from public.app_admins a where a.user_id = auth.uid()
  ) then
    raise exception 'Studio admin access required' using errcode = '42501';
  end if;

  insert into public.slg_checkout_archives (
    stripe_subscription_id, stripe_customer_id, email, price_id, status,
    checkout_completed_at, current_period_end, archive_date, archive_source
  )
  select
    s.stripe_subscription_id, s.stripe_customer_id, s.email, s.price_id, s.status,
    s.checkout_completed_at, s.current_period_end, p_archive_date, v_source
  from public.coach_subscriptions s
  where s.checkout_verified = true
    and s.checkout_completed_at >= v_start
    and s.checkout_completed_at < v_end
  on conflict (stripe_subscription_id) do nothing;

  get diagnostics v_archived = row_count;
  return jsonb_build_object(
    'archive_date', p_archive_date,
    'archived_count', v_archived,
    'source', v_source
  );
end;
$function$
;
alter function public.list_coach_visit_statuses() security invoker;
commit;
