# Coach Desk — Stripe Apps OAuth

Status: design only; not registered, deployed or enabled.

Use a public backend-only Stripe App with `stripe_api_access_type: oauth` and `distribution_type: public`. Proposed ID: `com.thelaunchera.coachdesk` (availability unverified). Register and upload via authenticated Stripe Apps CLI; use External test before Marketplace review. See https://docs.stripe.com/stripe-apps/api-authentication/oauth.

## Security and release gates
- Keep existing coach restricted-key flow and SLG subscription billing unchanged until replacement passes tests.
- Server generates single-use expiring opaque state tied to authenticated coach and environment. Validate and consume atomically at callback; reject replay and account mismatch.
- Exchange code server-side using developer credential; store encrypted access/refresh tokens in private storage, never browser or logs. Serialize refresh because Stripe rotates refresh tokens. Separate sandbox and live accounts.
- Confirm minimum manifest permissions against existing API calls; no payout or refund write permission unless separately approved.
- Verify centralized event signatures and account mapping, reject ambiguous ownership, deduplicate events and preserve payment reconciliation rules.
- Test two isolated coach accounts, token expiry, concurrent refresh, uninstall, replay, and no-charge link creation before enabling onboarding. Public install link only after Stripe approval.

## Registration blocker
Authenticated Stripe CLI is required to create/upload the app. No app ID, OAuth client ID, callback endpoint, or developer credentials have been provisioned by this change. Do not expose a working Connect button until verified.
