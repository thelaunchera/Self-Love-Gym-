create table public.coach_manual_payment_link_locks (
 coach_id uuid not null,
 manual_payment_id text not null check (length(manual_payment_id) between 1 and 100),
 lock_token uuid not null,
 acquired_at timestamptz not null default now(),
 primary key (coach_id, manual_payment_id)
);
alter table public.coach_manual_payment_link_locks enable row level security;
revoke all on public.coach_manual_payment_link_locks from public, anon, authenticated, service_role;
grant select, insert, delete on public.coach_manual_payment_link_locks to service_role;
comment on table public.coach_manual_payment_link_locks is 'Persistent server-only mutex; never expire automatically; reconcile uncertain Stripe operations before manual release.';
