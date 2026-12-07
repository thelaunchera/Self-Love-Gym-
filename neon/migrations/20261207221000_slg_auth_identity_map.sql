-- Neon staging schema for the Gym Better Auth ↔ legacy UUID bridge.
-- Do not mark rows verified based on email equality alone.
create schema if not exists slg_private;
revoke all on schema slg_private from public;
create table if not exists slg_private.auth_identity_map (
  legacy_user_id uuid primary key,
  neon_auth_user_id uuid not null unique references neon_auth."user"(id) on delete restrict,
  mapping_status text not null default 'staging_pending_verification'
    check (mapping_status in ('staging_pending_verification','verified','disabled')),
  created_at timestamptz not null default now(),
  verified_at timestamptz null,
  constraint slg_auth_identity_verified_at_check
    check ((mapping_status = 'verified' and verified_at is not null) or mapping_status <> 'verified')
);
create index if not exists slg_auth_identity_status_idx
  on slg_private.auth_identity_map(mapping_status);
revoke all on table slg_private.auth_identity_map from public;
