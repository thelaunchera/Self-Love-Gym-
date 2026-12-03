alter table public.slg_usage_events
  add column if not exists surface text not null default 'free_app';

alter table public.slg_usage_events
  drop constraint if exists slg_usage_events_event_type_check;

alter table public.slg_usage_events
  add constraint slg_usage_events_event_type_check
  check (event_type in ('app_open','workout_start','workout_complete','page_view'));

alter table public.slg_usage_events
  drop constraint if exists slg_usage_events_surface_check;

alter table public.slg_usage_events
  add constraint slg_usage_events_surface_check
  check (surface in ('free_app','landing','coach_panel'));

create index if not exists slg_usage_events_surface_created_at_idx
  on public.slg_usage_events (surface, created_at desc);

grant insert on table public.slg_usage_events to anon, authenticated;

drop policy if exists slg_public_insert_usage_events on public.slg_usage_events;
create policy slg_public_insert_usage_events
  on public.slg_usage_events
  for insert
  to anon, authenticated
  with check (
    event_type in ('app_open','workout_start','workout_complete','page_view')
    and surface in ('free_app','landing','coach_panel')
    and created_at >= now() - interval '5 minutes'
    and created_at <= now() + interval '1 minute'
  );
