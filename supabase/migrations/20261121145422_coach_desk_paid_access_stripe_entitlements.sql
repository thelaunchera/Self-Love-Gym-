
create table if not exists public.coach_subscriptions (
 stripe_subscription_id text primary key,
 stripe_customer_id text not null,
 email text,
 status text not null default 'incomplete',
 price_id text not null,
 current_period_end timestamptz,
 checkout_verified boolean not null default false,
 last_stripe_event_created bigint not null default 0,
 updated_at timestamptz not null default now(),
 constraint coach_subscriptions_email_lowercase check (email is null or (email = lower(btrim(email)) and length(email)>3)),
 constraint coach_subscriptions_status_check check(status in ('active','trialing','incomplete','incomplete_expired','past_due','canceled','unpaid','paused'))
);
create index if not exists coach_subscriptions_entitlement_idx on public.coach_subscriptions (email,status,current_period_end);
alter table public.coach_subscriptions enable row level security;
revoke all on public.coach_subscriptions from public, anon, authenticated;
grant select,insert,update,delete on public.coach_subscriptions to service_role;

create or replace function public.coach_is_approved()
returns boolean
language sql stable security definer set search_path = ''
as $$
 select (select auth.uid()) is not null and (
   exists(select 1 from public.app_admins a where a.user_id=(select auth.uid()))
   or exists (
      select 1 from auth.users u
      join public.coach_subscriptions s on s.email=lower(btrim(u.email))
      where u.id=(select auth.uid())
        and u.email_confirmed_at is not null
        and s.status in ('active','trialing')
        and s.checkout_verified = true
        and s.price_id = 'price_1UeFfsCnlGzKRSIMSwIvk1Y4'
        and s.current_period_end > now()
   )
 );
$$;
revoke execute on function public.coach_is_approved() from public, anon;
grant execute on function public.coach_is_approved() to authenticated, service_role;

create or replace function public.coach_billing_webhook_secret()
returns text
language sql stable security definer set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets
  where name='self_love_gym_coach_stripe_webhook_live'
  order by created_at desc limit 1;
$$;
revoke all on function public.coach_billing_webhook_secret() from public, anon, authenticated;
grant execute on function public.coach_billing_webhook_secret() to service_role;

