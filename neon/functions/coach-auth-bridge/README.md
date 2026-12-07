# Self Love Gym Coach Auth Bridge — staging

The Neon Function requires a short-lived Managed Better Auth JWT in `Authorization: Bearer` on every POST. It cannot be called anonymously.

## Runtime environment
Neon injects `NEON_AUTH_JWKS_URL`, `NEON_AUTH_BASE_URL`, and `DATABASE_URL` for the configured branch. This function **does not require a Supabase service-role key** and does not call Supabase or Make.

## Authorization
1. Validate the EdDSA JWT with Neon JWKS, pinned issuer, expiry, maximum age, and subject UUID.
2. Look up the historical UUID **by signed JWT subject**, never by caller-supplied email or ID.
3. Require exactly one verified identity map, an email-verified Better Auth user, a matching email in the historical `auth.users` row restored to Neon, and a valid historical UUID.
4. Mirror `coach_is_approved()` using Neon's copies of `public.app_admins`, `public.coach_subscriptions` and `public.slg_billing_prices`. Admin membership grants access. Non-admin coaches require historical email confirmation, `active`/`trialing` subscription, checkout verification, a future period end, and an active/legacy price.
5. Respond with role flags only; never return email addresses, UUIDs, JWTs, payment identifiers, or private profile data. Invalid tokens get 401, denied access gets 403, and unavailable database checks get 503.

## Cutover prerequisites
The table data was compared with Supabase on December 7, 2026 (1 administrator, 0 subscriptions and 2 prices, with matching fingerprints). **This is point-in-time parity, not continuous synchronization.** Reconcile new subscription and admin events before any production cutover.

Identity mappings remain `staging_pending_verification`; never mark them verified by comparing emails alone. A trusted user-verification ceremony and OTP acceptance tests are required.

This endpoint is an authorization decision endpoint, **not a drop-in Supabase PostgREST/RLS replacement**. Do not switch Coach Desk reads/writes to privileged access from a browser. All private data operations still need row-level authorization, either via correctly verified JWT/RLS or a separately tested server-side data gateway.

No Function has been deployed by this PR. Production Supabase Auth, Make, Resend, Stripe, and payments remain unchanged.
