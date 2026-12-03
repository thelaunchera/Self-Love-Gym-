alter table public.slg_usage_events drop constraint if exists slg_usage_events_event_type_check;
alter table public.slg_usage_events add constraint slg_usage_events_event_type_check
 check (event_type = any (array[
  'app_open','workout_start','workout_complete','page_view','cta_click',
  'form_start','form_submit','contact_start','contact_submit','freebie_request',
  'coach_signup_click','demo_open','navigation_click','scroll_depth',
  'session_start','session_end','external_link_click','download','purchase_click'
 ]::text[]));
drop policy if exists slg_public_insert_usage_events on public.slg_usage_events;
create policy slg_public_insert_usage_events on public.slg_usage_events
 for insert to anon, authenticated with check (
  event_type = any (array[
   'app_open','workout_start','workout_complete','page_view','cta_click',
   'form_start','form_submit','contact_start','contact_submit','freebie_request',
   'coach_signup_click','demo_open','navigation_click','scroll_depth',
   'session_start','session_end','external_link_click','download','purchase_click'
  ]::text[])
  and surface = any (array['free_app','landing','coach_panel']::text[])
  and created_at >= now() - interval '5 minutes' and created_at <= now() + interval '1 minute'
  and (page_path is null or length(page_path) <= 240)
  and (traffic_source is null or length(traffic_source) <= 120)
  and (referrer_host is null or length(referrer_host) <= 160)
  and (device_category is null or device_category in ('mobile','tablet','desktop'))
  and (language is null or language in ('en','es'))
  and jsonb_typeof(event_meta) = 'object'
 );
