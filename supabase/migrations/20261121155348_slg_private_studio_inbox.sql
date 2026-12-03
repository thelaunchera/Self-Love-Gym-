
create table if not exists public.slg_inquiries (
 id uuid primary key default gen_random_uuid(),
 submission_id uuid not null unique,
 full_name text not null check (length(btrim(full_name)) between 2 and 120),
 email text not null check (length(email) between 6 and 180 and email = lower(btrim(email)) and position('@' in email) > 1),
 phone text check (phone is null or length(phone) <= 50),
 topic text not null default 'general' check (topic in ('general','free_workout','coach_desk','billing','other')),
 message text not null check (length(btrim(message)) between 10 and 2500),
 source text not null default 'self-love-gym-landing' check (length(source) between 2 and 100),
 locale text not null default 'en' check (locale in ('en','es')),
 status text not null default 'new' check (status in ('new','contacted','in_progress','resolved')),
 admin_notes text not null default '' check (length(admin_notes)<=4000),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists slg_inquiries_created_idx on public.slg_inquiries (created_at desc);
create index if not exists slg_inquiries_status_idx on public.slg_inquiries (status,created_at desc);
create index if not exists slg_inquiries_email_created_idx on public.slg_inquiries (email,created_at desc);
alter table public.slg_inquiries enable row level security;
revoke all on public.slg_inquiries from public, anon, authenticated;
grant select, update on public.slg_inquiries to authenticated;
grant select, insert, update, delete on public.slg_inquiries to service_role;
drop policy if exists slg_inquiries_admin_select on public.slg_inquiries;
create policy slg_inquiries_admin_select on public.slg_inquiries for select to authenticated
 using (exists(select 1 from public.app_admins a where a.user_id=(select auth.uid())));
drop policy if exists slg_inquiries_admin_update on public.slg_inquiries;
create policy slg_inquiries_admin_update on public.slg_inquiries for update to authenticated
 using (exists(select 1 from public.app_admins a where a.user_id=(select auth.uid())))
 with check (exists(select 1 from public.app_admins a where a.user_id=(select auth.uid())));

