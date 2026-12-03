create table if not exists public.slg_freebie_followup_events (
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null references public.slg_freebie_orders(id) on delete cascade,
 recipient_email text not null,
 freebie_key text not null,
 event_type text not null check (event_type in ('followup_day_2','followup_day_7')),
 locale text not null default 'en' check (locale in ('en','es')),
 status text not null default 'queued' check (status in ('queued','sending','sent','failed','cancelled')),
 scheduled_at timestamptz not null,
 next_attempt_at timestamptz not null,
 attempt_count integer not null default 0,
 locked_at timestamptz,
 sent_at timestamptz,
 provider_message_id text,
 idempotency_key text not null unique,
 last_error text,
 created_at timestamptz not null default now(),
 unique(order_id,event_type)
);
create index if not exists slg_freebie_followup_due_idx on public.slg_freebie_followup_events(status,next_attempt_at,scheduled_at);
alter table public.slg_freebie_followup_events enable row level security;
revoke all on public.slg_freebie_followup_events from anon, authenticated;
insert into public.slg_freebie_followup_events(order_id,recipient_email,freebie_key,event_type,locale,scheduled_at,next_attempt_at,idempotency_key)
select o.id,lower(o.email),o.freebie_key,e.event_type,case when lower(o.locale) like 'es%' then 'es' else 'en' end,
 o.delivered_at + e.delay, o.delivered_at + e.delay,
 'slg-freebie-'||o.id::text||'-'||e.event_type
from public.slg_freebie_orders o
cross join (values ('followup_day_2',interval '2 days'),('followup_day_7',interval '7 days')) e(event_type,delay)
where o.consent is true and o.delivery_status='sent' and o.delivered_at is not null
on conflict (order_id,event_type) do nothing;
