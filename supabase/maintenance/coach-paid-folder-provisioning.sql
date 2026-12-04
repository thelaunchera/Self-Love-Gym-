-- Production maintenance snapshot: applied 2026-12-04.
-- Self Love Gym only. Do not reset production or grant auth.users access.
-- Make 7305984 polls every 15 minutes, POST /rest/v1/rpc/slg_next_paid_coach_folder.
-- If body.coach_id exists, call scenario 7305354 with data.coach_id.
-- No eligible buyer returns {}; existing folders are excluded.
begin;
create schema if not exists slg_private;
revoke all on schema slg_private from public,anon,authenticated;
grant usage on schema slg_private to service_role;
create or replace function slg_private.next_paid_coach_folder() returns jsonb
language sql stable security definer set search_path='' as $$
select coalesce((select jsonb_build_object('coach_id',u.id)
from auth.users u where u.email_confirmed_at is not null
and exists(select 1 from public.coach_subscriptions s
join public.slg_billing_prices p on p.stripe_price_id=s.price_id and p.status in ('active','legacy')
where s.email=lower(btrim(u.email)) and s.checkout_verified and s.status='active' and s.current_period_end>now())
and not exists(select 1 from public.coach_drive_folders f where f.coach_id=u.id)
order by u.id limit 1),'{}'::jsonb)
$$;
revoke all on function slg_private.next_paid_coach_folder() from public,anon,authenticated;
grant execute on function slg_private.next_paid_coach_folder() to service_role;
create or replace function public.slg_next_paid_coach_folder() returns jsonb
language sql stable security invoker set search_path='' as $$
select slg_private.next_paid_coach_folder()
$$;
revoke all on function public.slg_next_paid_coach_folder() from public,anon,authenticated;
grant execute on function public.slg_next_paid_coach_folder() to service_role;
commit;
