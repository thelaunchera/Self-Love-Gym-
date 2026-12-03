# Self Love Gym repository rules

- This repository is the source of truth for Self Love Gym. Its public routes are `/self-love-gym/`, `/workout/`, `/eating/`, `/apps/self-love-gym/`, `/demos/self-love-gym-coach-desk/`, and `/self-love-gym/studio/`.
- Read `README.md`, `docs/MIGRATION-READINESS.md`, and relevant QA scripts before changing routes, authentication, Stripe, email, Make, Supabase, or deployment.
- Never remove or rewrite legacy Gym routes in another repository until every corresponding target route, asset, dependency, callback, auth redirect, email link, automation, and deployment has been verified.
- Do not change Pop & Peel storefront, R2 assets, catalog, purchases, bonuses, freebies, checkout, or delivery automation.
- Supabase production project is `atrkarecooxkzmpkxrdu`. Never reset it or rotate secrets to complete a repository migration. Never commit secrets.
- Keep Edge Function source synchronized with deployed production source. A source-only sync is not a deployment; report the distinction.
- Preserve Stripe checkout amounts, subscription IDs, webhook idempotency, existing customer records, OTP rate limits, email consent, unsubscribe behavior, and local Workout/Better Eating progress.
- Never send real emails or create real charges as QA without explicit approval.
- Run `npm run build`, `node qa/qa-free-app-auth.mjs`, `node qa/qa-better-eating.mjs`, `node qa/billing-regression.mjs`, `node scripts/qa-self-love-gym-studio.mjs public/self-love-gym/studio/index.html`, and `node scripts/qa-slg-route-integrity.mjs` before release. Use the CI workflow for browser smoke tests.
- Do not declare a route live based only on source code or a successful build; verify the Pages deployment and public route response.
- The currently applied Supabase migration history is not fully represented in this repository. Never reset or recreate production from the partial migration folder. See `docs/MIGRATION-READINESS.md`.
