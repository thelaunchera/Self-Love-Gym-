create table if not exists public.coach_workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  workspace jsonb not null default '{"revision":0,"clients":[],"sessions":[],"payments":[],"checkins":[],"memberships":[],"reminders":[]}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.coach_workspaces enable row level security;
revoke all on public.coach_workspaces from anon;
grant select, insert, update, delete on public.coach_workspaces to authenticated;
create policy "Coaches read own workspace" on public.coach_workspaces for select to authenticated using ((select auth.uid()) = user_id);
create policy "Coaches create own workspace" on public.coach_workspaces for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Coaches update own workspace" on public.coach_workspaces for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Coaches delete own workspace" on public.coach_workspaces for delete to authenticated using ((select auth.uid()) = user_id);
