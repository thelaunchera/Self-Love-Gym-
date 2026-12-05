
alter table public.slg_usage_events
  add column if not exists session_id uuid,
  add column if not exists page_path text,
  add column if not exists referrer_host text,
  add column if not exists traffic_source text,
  add column if not exists traffic_medium text,
  add column if not exists traffic_campaign text,
  add column if not exists device_category text,
  add column if not exists language text,
  add column if not exists event_meta jsonb not null default '{}'::jsonb;

alter table public.slg_usage_events drop constraint if exists slg_usage_events_event_type_check;
alter table public.slg_usage_events add constraint slg_usage_events_event_type_check
 check (event_type = any (array[
  'app_open','workout_start','workout_complete','page_view','cta_click',
  'form_start','form_submit','contact_submit','freebie_request',
  'coach_signup_click','demo_open','navigation_click','scroll_depth',
  'session_start','session_end','external_link_click','download','purchase_click'
 ]::text[]));

alter table public.slg_usage_events drop constraint if exists slg_public_insert_usage_events_check;
drop policy if exists slg_public_insert_usage_events on public.slg_usage_events;
create policy slg_public_insert_usage_events on public.slg_usage_events
 for insert to anon, authenticated
 with check (
  event_type = any (array[
   'app_open','workout_start','workout_complete','page_view','cta_click',
   'form_start','form_submit','contact_submit','freebie_request',
   'coach_signup_click','demo_open','navigation_click','scroll_depth',
   'session_start','session_end','external_link_click','download','purchase_click'
  ]::text[])
  and surface = any (array['free_app','landing','coach_panel']::text[])
  and created_at >= now() - interval '5 minutes'
  and created_at <= now() + interval '1 minute'
  and (page_path is null or length(page_path) <= 240)
  and (traffic_source is null or length(traffic_source) <= 120)
  and (referrer_host is null or length(referrer_host) <= 160)
  and (device_category is null or device_category in ('mobile','tablet','desktop'))
  and (language is null or language in ('en','es'))
  and jsonb_typeof(event_meta) = 'object'
 );

create index if not exists slg_usage_events_created_surface_idx on public.slg_usage_events(created_at desc, surface, event_type);
create index if not exists slg_usage_events_visitor_idx on public.slg_usage_events(visitor_id, created_at desc);
create index if not exists slg_usage_events_session_idx on public.slg_usage_events(session_id, created_at desc);
create index if not exists slg_usage_events_path_idx on public.slg_usage_events(page_path, created_at desc);

create or replace function public.slg_studio_analytics(p_days integer default 30)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
 v_days integer := greatest(1, least(coalesce(p_days,30),3650));
 v_since timestamptz := now() - make_interval(days => v_days);
 v_result jsonb;
begin
 if not exists (select 1 from public.app_admins a where a.user_id = auth.uid()) then
  raise exception 'Studio admin access required' using errcode='42501';
 end if;

 select jsonb_build_object(
  'range_days',v_days,
  'totals',jsonb_build_object(
   'visitors_all_time',(select count(distinct visitor_id) from public.slg_usage_events where visitor_id is not null),
   'visitors_7d',(select count(distinct visitor_id) from public.slg_usage_events where visitor_id is not null and created_at >= now()-interval '7 days'),
   'visitors_30d',(select count(distinct visitor_id) from public.slg_usage_events where visitor_id is not null and created_at >= now()-interval '30 days'),
   'visitors_period',(select count(distinct visitor_id) from public.slg_usage_events where visitor_id is not null and created_at >= v_since),
   'page_views_period',(select count(*) from public.slg_usage_events where event_type='page_view' and created_at >= v_since),
   'sessions_period',(select count(distinct session_id) from public.slg_usage_events where session_id is not null and created_at >= v_since),
   'landing_views',(select count(*) from public.slg_usage_events where surface='landing' and event_type='page_view' and created_at >= v_since),
   'free_app_opens',(select count(*) from public.slg_usage_events where surface='free_app' and event_type in ('page_view','app_open') and created_at >= v_since),
   'coach_panel_views',(select count(*) from public.slg_usage_events where surface='coach_panel' and event_type='page_view' and created_at >= v_since),
   'workouts_started',(select count(*) from public.slg_usage_events where event_type='workout_start' and created_at >= v_since),
   'workouts_completed',(select count(*) from public.slg_usage_events where event_type='workout_complete' and created_at >= v_since),
   'inquiries',(select count(*) from public.slg_inquiries where created_at >= v_since),
   'freebie_requests',(select count(*) from public.slg_freebie_orders where created_at >= v_since),
   'inquiries_all_time',(select count(*) from public.slg_inquiries),
   'freebie_requests_all_time',(select count(*) from public.slg_freebie_orders),
   'last_activity_at',(select max(created_at) from public.slg_usage_events)
  ),
  'daily',(select coalesce(jsonb_agg(to_jsonb(d) order by d.day),'[]'::jsonb) from (
   select created_at::date as day,
    count(*) filter(where event_type='page_view') as page_views,
    count(distinct session_id) as sessions,
    count(distinct visitor_id) as visitors,
    count(*) filter(where surface='landing' and event_type='page_view') as landing,
    count(*) filter(where surface='free_app' and event_type in ('page_view','app_open')) as free_app,
    count(*) filter(where surface='coach_panel' and event_type='page_view') as coach_panel,
    count(*) filter(where event_type='workout_start') as workouts_started,
    count(*) filter(where event_type='workout_complete') as workouts_completed
   from public.slg_usage_events where created_at >= v_since group by created_at::date
  ) d),
  'pages',(select coalesce(jsonb_agg(to_jsonb(x) order by x.views desc),'[]'::jsonb) from (
   select coalesce(page_path,'(not recorded)') as page_path,count(*) as views,count(distinct visitor_id) as visitors
   from public.slg_usage_events where event_type='page_view' and created_at >= v_since
   group by page_path order by views desc limit 12
  ) x),
  'sources',(select coalesce(jsonb_agg(to_jsonb(x) order by x.visitors desc),'[]'::jsonb) from (
   select coalesce(nullif(traffic_source,''),nullif(referrer_host,''),'Direct') as source,
    count(*) filter(where event_type='page_view') as visits,count(distinct visitor_id) as visitors
   from public.slg_usage_events where created_at >= v_since group by 1 order by visitors desc limit 12
  ) x),
  'devices',(select coalesce(jsonb_agg(to_jsonb(x) order by x.visitors desc),'[]'::jsonb) from (
   select coalesce(device_category,'unknown') as device,count(distinct visitor_id) as visitors
   from public.slg_usage_events where created_at >= v_since group by 1 order by visitors desc
  ) x),
  'languages',(select coalesce(jsonb_agg(to_jsonb(x) order by x.visitors desc),'[]'::jsonb) from (
   select coalesce(language,'unknown') as language,count(distinct visitor_id) as visitors
   from public.slg_usage_events where created_at >= v_since group by 1 order by visitors desc
  ) x),
  'events',(select coalesce(jsonb_agg(to_jsonb(x) order by x.events desc),'[]'::jsonb) from (
   select event_type,count(*) as events from public.slg_usage_events
   where created_at >= v_since group by event_type order by events desc
  ) x)
 ) into v_result;
 return v_result;
end;
$$;

revoke all on function public.slg_studio_analytics(integer) from public, anon;
grant execute on function public.slg_studio_analytics(integer) to authenticated;
