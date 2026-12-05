revoke all privileges on table public.app_admins, public.slg_freebie_orders from public, anon, authenticated;
grant select on table public.app_admins, public.slg_freebie_orders to authenticated;