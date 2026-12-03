# Self Love Gym

Standalone source repository for the complete Self Love Gym product. This repository is independent from Pop & Peel Studio and the Cleaning App.

## Published routes

- `/` — redirects to the Self Love Gym landing page
- `/self-love-gym/` — bilingual public landing page and free-app access form
- `/workout/` — free beginner/intermediate/expert Workout PWA (15 guided routines, English/Spanish, local progress and offline assets)
- `/eating/` — free Better Eating meal planner
- `/apps/self-love-gym/` — paid Coach Desk workspace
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

The `supabase/functions/` folder contains all 20 active Self Love Gym Edge Functions. Their source files were compared with the deployed functions in project `atrkarecooxkzmpkxrdu`; all 20 matched the active production versions at migration time. Do not redeploy or rotate secrets just to complete the repository move.

Production secrets, Stripe keys, webhook signing secrets, Resend credentials and Make webhook URLs remain in their existing secure providers. Never commit secret values here.

The live database currently has 43 applied migrations. This repository contains the 13 Gym migration files available in the previous source repository; 30 earlier/applied migration files were not present there. The live database is preserved and must not be reset. Recover or create a verified baseline migration set before using this repository to recreate a fresh Supabase project.

## Email automations

The following Make scenarios were verified active, with the Resend connection healthy and no incomplete executions at the time of migration:

- Self Love Gym — Free App Welcome & Follow-ups (`7278191`)
- Self Love Gym — Coach Desk Email (`7277339`)
- Self Love Gym — Coach Desk Conversation (`7277404`)
- Self Love Gym — Coach Desk Reply (`7277371`)
- Self Love Gym — Coach Desk Inbox (`7277368`)

The inactive combined inquiry scenario was not activated or changed.

## Local development and QA

```bash
npm install
npm run dev
npm run build
```

The standalone CI covers the landing page, Workout PWA, Better Eating, Coach Desk, Stripe regression, free-app email authentication, private Studio routes and responsive browser smoke tests.

## Deployment

`.github/workflows/pages.yml` contains the independent GitHub Pages deployment workflow. It is manually triggered while the independent custom domain and Pages configuration are being finalized. Keep this repository private; do not publish it or expose backend credentials as a shortcut.
