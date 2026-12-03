drop index if exists public.slg_usage_events_visitor_idx;
drop policy if exists slg_admin_read_usage_events on public.slg_usage_events;
create policy slg_admin_read_usage_events on public.slg_usage_events
for select to authenticated
using (exists (select 1 from public.app_admins a where a.user_id = (select auth.uid())));
