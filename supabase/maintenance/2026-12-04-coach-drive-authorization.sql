create table if not exists public.coach_drive_folders (coach_id uuid primary key references auth.users(id) on delete cascade, folder_id text not null unique check (folder_id ~ '^[A-Za-z0-9_-]{10,200}$'), created_at timestamptz not null default now());
alter table public.coach_drive_folders enable row level security;
revoke all on public.coach_drive_folders from public, anon, authenticated;
grant select,insert,update,delete on public.coach_drive_folders to service_role;
