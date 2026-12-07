-- SLG Neon Auth -> historical Coach UUID identity map.
-- Prepare in rehearsal only. Never infer ownership from client-supplied email or coach_id.
-- Applies to production AFTER identity source records and authorization are validated.
begin;
create table if not exists public.slg_coach_identity_map (
 neon_user_id uuid primary key references neon_auth."user"(id) on delete restrict,
 historical_coach_id uuid not null unique,
 source text not null check (source in ('same_uuid','verified_migration')),
 verified_at timestamptz not null default now(),
 created_at timestamptz not null default now(),
 constraint slg_identity_direct_match_check check (source<>'same_uuid' or neon_user_id=historical_coach_id)
);
alter table public.slg_coach_identity_map enable row level security;
alter table public.slg_coach_identity_map force row level security;
revoke all on public.slg_coach_identity_map from public;
revoke all on public.slg_coach_identity_map from anon,authenticated;
-- Only identities with identical UUIDs can be seeded without account linking assumptions.
insert into public.slg_coach_identity_map(neon_user_id,historical_coach_id,source)
select n.id,o.id,'same_uuid'
from neon_auth."user" n join auth.users o on o.id=n.id
where n."emailVerified" is true
on conflict (neon_user_id) do nothing;
commit;
-- The mismatched UUID requires an independently verified one-off reconciliation.
-- It is intentionally NOT matched by email automatically.
