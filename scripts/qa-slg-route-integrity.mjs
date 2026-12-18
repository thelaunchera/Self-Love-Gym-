import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const exists = (file) => fs.existsSync(path.join(root, file));
const assert = (condition, message) => { if (!condition) throw new Error(message); };

const required = [
  "src/App.tsx",
  "src/supabaseClient.ts",
  "coach-desk.html",
  "public/demos/self-love-gym-coach-desk/index.html",
  "public/workout/index.html",
  "public/workout/app.js",
  "public/workout/sw.js",
  "public/vendor/supabase.js",
  "public/self-love-gym/index.html",
  "public/self-love-gym/studio/index.html",
  "public/self-love-gym/studio-products.json",
  "public/self-love-gym/thanks.html",
  "public/eating/index.html",
  "public/eating/account.html",
  "public/shared/slg-free-app-auth.js",
  "public/email-preferences/index.html",
  "supabase/functions/slg-coach-desk-checkout/index.ts",
  "supabase/functions/coach-desk-stripe-webhook/index.ts",
  "supabase/functions/slg-app-billing/index.ts",
  "supabase/functions/slg-app-stripe-webhook/index.ts",
  "supabase/functions/slg-app-auth-link/index.ts",
  "supabase/functions/slg-app-email/index.ts",
  "supabase/functions/slg-app-email-worker/index.ts",
  "supabase/functions/slg-app-email-unsubscribe/index.ts",
  "supabase/functions/slg-coach-email/index.ts",
  "supabase/functions/slg-coach-automation-worker/index.ts",
  "supabase/functions/slg-studio-billing/index.ts",
  "supabase/functions/slg-studio-email/index.ts",
  "supabase/functions/slg-studio-inquiry/index.ts",
  "supabase/functions/slg-freebie-delivery/index.ts",
  "supabase/functions/coach-owned-stripe/index.ts",
  "supabase/functions/coach-owned-stripe-webhook/index.ts",
  "supabase/migrations/20261202172201_create_slg_product_settings.sql",
  "supabase/migrations/20261202235900_coach_owned_stripe_billing.sql",
  ".github/workflows/coach-desk-ci.yml",
  ".github/workflows/pages.yml",
];
for (const file of required) assert(exists(file), `Missing standalone Self Love Gym resource: ${file}`);

const rootPage = read("index.html");
assert(rootPage.includes("/self-love-gym/"), "Site root must route visitors to the Self Love Gym landing page.");
const coachEntry = read("coach-desk.html");
const coachDemo = read("public/demos/self-love-gym-coach-desk/index.html");
assert(coachDemo.includes("window.location.replace('/apps/self-love-gym/?demo=1')") && coachDemo.includes('href="/apps/self-love-gym/?demo=1"'), "Coach Desk demo route must forward to the standalone preview.");
assert(coachEntry.includes("./src/main.tsx"), "Coach Desk entry must load its own React application.");
const vite = read("vite.config.ts");
assert(vite.includes("coach-desk.html") && vite.includes("index.html"), "Vite must build the landing route and Coach Desk entry separately.");
const assembler = read("scripts/assemble-static-routes.mjs");
assert(assembler.includes("coach-desk.html") && assembler.includes("apps/self-love-gym"), "Coach Desk must be assembled at its own published route.");

const workout = read("public/workout/index.html");
assert(workout.includes("../shared/slg-free-app-auth.js?v=17") && workout.includes("../shared/slg-neon-free-app-client.js?v=3") && workout.includes('data-app-id="self-love-gym-free"') && workout.includes('data-auth-provider="neon"') && workout.includes('data-api-base="https://slg-api.thelaunchera.workers.dev/"'), "Workout must use the shared free-app email sign-in gate with Neon and the trusted Gym Worker.");
assert(read("public/workout/sw.js").includes("../shared/slg-neon-free-app-client.js?v=3"), "Workout offline cache must include the active Neon Auth client.");
assert(!/vendor\/supabase\.js/.test(workout), "Workout must not load the unused Supabase browser client while using Neon.");
assert(read("public/workout/app.js").includes("self-love-gym-v1"), "Workout must preserve its existing local progress storage key.");
assert(read("public/workout/sw.js").includes("./assets/moves/wall-pushup.webp"), "Workout offline cache must include the movement library.");
assert(read("public/self-love-gym/free-app/index.html").includes("/workout/"), "Free-app access handoff must open the migrated workout app.");
const landing = read("public/self-love-gym/index.html");
for (const route of [
  'href="https://gym.thelaunchera.com/eating/"',
  'href="https://gym.thelaunchera.com/apps/self-love-gym/?demo=1"',
  'id="coach-checkout"',
  'href="#coach"',
  'id="slg-freebie-form"',
  "/functions/v1/slg-coach-desk-checkout",
]) assert(landing.includes(route), `Landing is missing required link or checkout route: ${route}`);
assert(!landing.includes("$2.99"), "Public landing must not show the retired Coach Desk price.");
const thanks = read("public/self-love-gym/thanks.html");
assert(thanks.includes("$4.99 USD/month") && !thanks.includes("$2.99"), "Coach Desk purchase confirmation must show the active $4.99 price.");
for (const photo of ["hero.png", "workouts.png", "coach.png", "how.png", "contact.png"]) {
  assert(exists(`public/self-love-gym/photos/${photo}`), `Missing landing image: ${photo}`);
}
const products = JSON.parse(read("public/self-love-gym/studio-products.json"));
for (const id of ["self-love-gym-free", "better-eating"]) {
  const app = products.products.find((item) => item.id === id);
  assert(app?.access === "email_required" && app.access_requires_auth === true, `${id} must keep email-gated free access.`);
}
const coach = products.products.find((item) => item.id === "self-love-gym-coach-desk");
assert(coach?.price_usd === 4.99 && coach.subscription_price_id === "price_1UiItsCnlGzKRSIMKSW16RXl", "Coach Desk metadata must match the active $4.99 monthly price.");
assert(coach.checkout_mode === "server_created_stripe_checkout_session", "Coach Desk must use the server-created Stripe checkout.");
assert(!coach.checkout_url, "The retired static $2.99 payment link must not be exposed.");
for (const file of Object.values(products.media.public_assets)) {
  assert(file.endsWith(".png"), "Studio media must reference the verified PNG assets.");
}

const studio = read("public/self-love-gym/studio/index.html");
assert(studio.includes("Coach Desk · $4.99") && studio.includes("Better Eating · FREE"), "Private Studio must retain its product and pricing controls.");
const eating = read("public/eating/index.html");
assert(eating.includes('data-app-id="better-eating"'), "Better Eating must retain its separate app identity.");
assert(eating.includes('data-auth-provider="neon"') && eating.includes("../shared/slg-neon-free-app-client.js?v=3") && !/vendor\/supabase\.js/.test(eating), "Better Eating must use Neon without loading the unused Supabase browser client.");
assert(/slg-free-app-auth\.js\?v=\d+/.test(eating), "Better Eating must load the shared versioned sign-in flow.");
assert(!/stripe|checkout/i.test(eating), "Better Eating must remain a free app without checkout code.");

const sharedAuth = read("public/shared/slg-free-app-auth.js");
assert(sharedAuth.includes("state.client.auth.sendOtp(email)") && !/supabase\.co|SUPABASE_|window\.supabase|\/functions\/v1\//i.test(sharedAuth), "Free apps must use Neon OTP without legacy fallback.");
assert(!sharedAuth.includes("signInWithOtp("), "Free apps must not bypass the shared email sender.");
assert(sharedAuth.includes('action:"register",marketingConsent:consent') && sharedAuth.includes('PENDING_KEY)==="1"'), "Email follow-ups must remain consent-gated.");
const appEmail = read("supabase/functions/slg-app-email/index.ts");
const worker = read("supabase/functions/slg-app-email-worker/index.ts");
assert(appEmail.includes("marketing_consent") && appEmail.includes("followups_enabled"), "Email event creation must preserve marketing consent.");
assert(worker.includes("!prefs.marketing_consent||!prefs.followups_enabled"), "The email worker must re-check consent before follow-ups.");
assert(read("supabase/functions/slg-app-email-unsubscribe/index.ts").includes("followups_enabled:false"), "Unsubscribe must stop future follow-ups.");

const checkout = read("supabase/functions/slg-coach-desk-checkout/index.ts");
const webhook = read("supabase/functions/coach-desk-stripe-webhook/index.ts");
assert(checkout.includes("slg_billing_settings") && checkout.includes("stripeCheckout"), "Coach Desk checkout must use the live Supabase price registry and Stripe Checkout Sessions.");
assert(webhook.includes("stripe-signature") && webhook.includes("HMAC"), "Stripe webhook must verify signed events.");
assert(!/sk_live_[A-Za-z0-9]{20,}/.test(checkout), "Do not commit a live Stripe secret.");
assert(!/sk_live_[A-Za-z0-9]{20,}/.test(read("supabase/functions/slg-app-billing/index.ts")), "Do not commit a live Stripe secret in app billing.");
assert(!read("src/supabaseClient.ts").includes("sb_secret_"), "Do not expose a Supabase secret key in the browser client.");

const ci = read(".github/workflows/coach-desk-ci.yml");
for (const item of ['- "public/eating/**"', "node qa/qa-better-eating.mjs", "node qa/qa-free-app-auth.mjs", "node qa/calendar-smoke.mjs"]) {
  assert(ci.includes(item), `Standalone CI is missing: ${item}`);
}
const pages = read(".github/workflows/pages.yml");
assert(pages.includes("actions/upload-pages-artifact@v3") && pages.includes("actions/deploy-pages@v4"), "Independent Pages deployment workflow is incomplete.");
assert(!exists("public/pop-and-peel/index.html"), "Pop & Peel storefront source must not be copied into the Self Love Gym repository.");

console.log("Self Love Gym route, free apps, landing, Coach Desk checkout, email consent, Stripe webhook and deployment-source integrity checks passed.");
