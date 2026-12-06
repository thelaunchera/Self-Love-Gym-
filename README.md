# Self Love Gym

Standalone source repository for the complete Self Love Gym product. This repository is independent from Pop & Peel Studio and the Cleaning App. Repository visibility is intentionally public by owner decision; do not put secrets, private customer data, or private storage contents in source control.

## Published routes

- `/` — redirects to the Self Love Gym landing page
- `/self-love-gym/` — bilingual public landing page and free-app access form
- `/workout/` — free beginner/intermediate/expert Workout PWA (15 guided routines, English/Spanish, local progress and offline assets)
- `/eating/` — free Better Eating meal planner
- `/apps/self-love-gym/` — paid Coach Desk workspace
- `/demos/self-love-gym-coach-desk/` — Coach Desk demo with sample data
- `/self-love-gym/studio/` — owner-only private product Studio
- `/email-preferences/` — free-app email preference and unsubscribe page

## Runtime architecture

- Frontend: static HTML/CSS/JavaScript plus React/Vite Coach Desk
- Backend/data/auth: dedicated Supabase project `atrkarecooxkzmpkxrdu`
- Payments: Supabase Edge Functions + Stripe Checkout/webhooks
- Email: Supabase Edge Functions → Make → Resend
- Free-app access: shared app-specific email OTP flow; marketing follow-ups are consent-gated
- Workout progress: browser-local storage, with offline PWA cache
- No Pop & Peel storefront code, assets, checkout or customer data belongs here.

## Supabase production source

The `supabase/functions/` folder contains the Self Love Gym Edge Function sources. Production secrets, Stripe keys, webhook signing secrets, Resend credentials and Make webhook URLs remain in their existing secure providers. Never commit secret values here.

The live database has an independently managed migration history. See `docs/MIGRATION-READINESS.md` before any database reconstruction or migration replay. Never reset or recreate the production project from an incomplete local migration history.

## Email automations

The following Gym Make scenarios are separate from Pop & Peel delivery:

- Self Love Gym — Free App Welcome & Follow-ups (`7278191`)
- Self Love Gym — Coach Desk Email (`7277339`)
- Self Love Gym — Coach Desk Conversation (`7277404`)
- Self Love Gym — Coach Desk Reply (`7277371`)
- Self Love Gym — Coach Desk Inbox (`7277368`)

The free-app welcome/follow-up scenario is active. Its Resend connection is healthy; current execution history includes successful deliveries and one historical filter-evaluation error. Inspect current scenario configuration and execution history before changing it. The inactive combined inquiry scenario is not to be activated as part of this migration.

## Local development and QA

```bash
npm install
npm run dev
npm run build
```

The standalone CI covers the landing page, Workout PWA, Better Eating, Coach Desk, Stripe regression, free-app email authentication, private Studio routes and responsive browser smoke tests. Run the focused scripts required by `AGENTS.md` for changes, and use CI for browser smoke tests.

## Deployment

`.github/workflows/pages.yml` builds and publishes the standalone site after successful CI on `main`, and supports manual dispatch. The latest verified CI and Pages deployment runs are linked in the migration audit. Do not claim a custom-domain route is live solely from a successful build; verify the Pages deployment and public route response separately.

The repository is intentionally public. Keep secrets, private customer data, private storage contents, tokens and environment files out of source control.