create table if not exists public.coach_invites (
 email text primary key,
 invited_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 constraint valid_invite_email check (email = lower(email) and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')
);
alter table public.coach_invites enable row level security;
revoke all on public.coach_invites from anon, authenticated;
grant select, insert, delete on public.coach_invites to authenticated;
create policy "Owner views invitations" on public.coach_invites for select to authenticated using (exists(select 1 from public.app_admins a where a.user_id=(select auth.uid())));
create policy "Owner creates invitations" on public.coach_invites for insert to authenticated with check (invited_by=(select auth.uid()) and exists(select 1 from public.app_admins a where a.user_id=(select auth.uid())));
create policy "Owner revokes invitations" on public.coach_invites for delete to authenticated using (exists(select 1 from public.app_admins a where a.user_id=(select auth.uid())));
create or replace function public.coach_is_approved(p_uid uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists (
 select 1 from public.app_admins a where a.user_id=p_uid
 ) or exists (
 select 1 from auth.users u join public.coach_invites i on lower(u.email)=i.email
 where u.id=p_uid and u.email_confirmed_at is not null
 );
$$;
revoke all on function public.coach_is_approved(uuid) from public, anon;
grant execute on function public.coach_is_approved(uuid) to authenticated;
drop policy if exists "Coaches read own workspace" on public.coach_workspaces;
drop policy if exists "Coaches create own workspace" on public.coach_workspaces;
drop policy if exists "Coaches update own workspace" on public.coach_workspaces;
drop policy if exists "Coaches delete own workspace" on public.coach_workspaces;
create policy "Approved coaches read own workspace" on public.coach_workspaces for select to authenticated using ((select auth.uid())=user_id and public.coach_is_approved((select auth.uid())));
create policy "Approved coaches create own workspace" on public.coach_workspaces for insert to authenticated with check ((select auth.uid())=user_id and public.coach_is_approved((select auth.uid())));
create policy "Approved coaches update own workspace" on public.coach_workspaces for update to authenticated using ((select auth.uid())=user_id and public.coach_is_approved((select auth.uid()))) with check ((select auth.uid())=user_id and public.coach_is_approved((select auth.uid())));
create policy "Approved coaches delete own workspace" on public.coach_workspaces for delete to authenticated using ((select auth.uid())=user_id and public.coach_is_approved((select auth.uid())));

