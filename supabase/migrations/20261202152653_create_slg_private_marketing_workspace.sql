
create table if not exists public.slg_marketing_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  item_type text not null check (item_type in ('post','email','campaign')),
  title text not null check (length(btrim(title)) between 1 and 180),
  channel text not null default 'instagram' check (channel in ('instagram','pinterest','email','website','youtube','other')),
  status text not null default 'draft' check (status in ('idea','draft','scheduled','published','paused','archived')),
  language text not null default 'en' check (language in ('en','es','both')),
  scheduled_for timestamptz,
  subject text not null default '' check (length(subject) <= 180),
  body text not null default '' check (length(body) <= 12000),
  notes text not null default '' check (length(notes) <= 4000),
  image_url text not null default '' check (length(image_url) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.slg_marketing_items enable row level security;
grant select, insert, update, delete on public.slg_marketing_items to authenticated;
drop policy if exists slg_marketing_admin_select on public.slg_marketing_items;
drop policy if exists slg_marketing_admin_insert on public.slg_marketing_items;
drop policy if exists slg_marketing_admin_update on public.slg_marketing_items;
drop policy if exists slg_marketing_admin_delete on public.slg_marketing_items;
create policy slg_marketing_admin_select on public.slg_marketing_items
for select to authenticated
using (owner_id = (select auth.uid()) and exists (select 1 from public.app_admins a where a.user_id = (select auth.uid())));
create policy slg_marketing_admin_insert on public.slg_marketing_items
for insert to authenticated
with check (owner_id = (select auth.uid()) and exists (select 1 from public.app_admins a where a.user_id = (select auth.uid())));
create policy slg_marketing_admin_update on public.slg_marketing_items
for update to authenticated
using (owner_id = (select auth.uid()) and exists (select 1 from public.app_admins a where a.user_id = (select auth.uid())))
with check (owner_id = (select auth.uid()) and exists (select 1 from public.app_admins a where a.user_id = (select auth.uid())));
create policy slg_marketing_admin_delete on public.slg_marketing_items
for delete to authenticated
using (owner_id = (select auth.uid()) and exists (select 1 from public.app_admins a where a.user_id = (select auth.uid())));
create index if not exists slg_marketing_items_owner_updated_idx on public.slg_marketing_items (owner_id, updated_at desc);

