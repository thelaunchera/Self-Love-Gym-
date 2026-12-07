# Self Love Gym Coach Auth Bridge (staging)

Public Neon Function. Every request must present a short-lived Managed Better Auth JWT in `Authorization: Bearer`.

## Required function environment
- `NEON_AUTH_JWKS_URL` and `NEON_AUTH_BASE_URL`: injected by Neon Managed Better Auth.
- `DATABASE_URL`: injected Neon database connection.
- `SLG_SUPABASE_URL`: Gym Supabase project URL.
- `SLG_SUPABASE_SERVICE_ROLE_KEY`: Gym Supabase service-role key, set only as a Neon Function secret. Never commit or paste it into chat.

## Contract
POST with Bearer JWT; no user ID/email supplied by caller. The handler verifies EdDSA signature, issuer, expiry and token age, reads the mapping by JWT subject, requires a verified one-to-one mapping and verified Neon email, then checks the exact existing Coach Desk admin/subscription rules against Gym Supabase. It returns only role flags, never UUID/email/customer data.

Access rules mirror `public.coach_is_approved()`: an `app_admins` record grants admin access; otherwise require a verified identity, active/trialing subscription, `checkout_verified=true`, unexpired `current_period_end`, and an active/legacy `slg_billing_prices` entry.

## Important rollout boundary
This endpoint is an authorization decision endpoint, not a drop-in Supabase PostgREST/RLS replacement. Do not switch Coach Desk reads/writes to service-role access from the browser. All data operations must remain behind RLS or be proxied through separately scoped server endpoints. Do not mark identity mappings verified merely because emails match; require a successful account-owner verification first.
