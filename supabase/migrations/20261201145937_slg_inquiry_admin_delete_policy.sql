drop policy if exists slg_inquiries_admin_delete on public.slg_inquiries;
create policy slg_inquiries_admin_delete on public.slg_inquiries
for delete to authenticated
using (exists (select 1 from public.app_admins a where a.user_id = auth.uid()));
