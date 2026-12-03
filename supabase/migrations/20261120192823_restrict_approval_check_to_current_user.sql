create or replace function public.coach_is_approved()
returns boolean language sql stable security definer set search_path='' as $$
 select (select auth.uid()) is not null and (
 exists(select 1 from public.app_admins a where a.user_id=(select auth.uid()))
 or exists(select 1 from auth.users u join public.coach_invites i on lower(u.email)=i.email
 where u.id=(select auth.uid()) and u.email_confirmed_at is not null)
 );
$$;
revoke all on function public.coach_is_approved() from public, anon;
grant execute on function public.coach_is_approved() to authenticated;
drop policy "Approved coaches read own workspace" on public.coach_workspaces;
drop policy "Approved coaches create own workspace" on public.coach_workspaces;
drop policy "Approved coaches update own workspace" on public.coach_workspaces;
drop policy "Approved coaches delete own workspace" on public.coach_workspaces;
create policy "Approved coaches read own workspace" on public.coach_workspaces for select to authenticated using ((select auth.uid())=user_id and (select public.coach_is_approved()));
create policy "Approved coaches create own workspace" on public.coach_workspaces for insert to authenticated with check ((select auth.uid())=user_id and (select public.coach_is_approved()));
create policy "Approved coaches update own workspace" on public.coach_workspaces for update to authenticated using ((select auth.uid())=user_id and (select public.coach_is_approved())) with check ((select auth.uid())=user_id and (select public.coach_is_approved()));
create policy "Approved coaches delete own workspace" on public.coach_workspaces for delete to authenticated using ((select auth.uid())=user_id and (select public.coach_is_approved()));
drop function public.coach_is_approved(uuid);
