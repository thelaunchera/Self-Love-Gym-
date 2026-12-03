begin;
alter policy slg_product_settings_public_read on public.slg_product_settings to anon;
alter policy slg_product_settings_admin_select on public.slg_product_settings to authenticated using (id = 'better-eating'::text or exists (select 1 from public.app_admins a where a.user_id=(select auth.uid())));
alter policy slg_admin_read_checkout_archives on public.slg_checkout_archives using (exists(select 1 from public.app_admins a where a.user_id=(select auth.uid())));
alter function public.slg_archive_checkouts(date) set search_path to '';
do $fix$ declare d text; begin
select pg_get_functiondef('public.issue_coach_visit_link(text)'::regprocedure) into d;
if position('https://thelaunchera.com/apps/self-love-gym/?visit=' in d)>0 then execute replace(d,'https://thelaunchera.com/apps/self-love-gym/?visit=','https://gym.thelaunchera.com/apps/self-love-gym/?visit='); end if;
end $fix$;
commit;
