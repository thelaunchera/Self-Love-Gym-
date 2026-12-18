import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const file = process.argv[2];
assert.ok(file, "Pass the archived Self Love Gym Studio index.html path");
const html = readFileSync(file, "utf8");
const studioBilling = readFileSync("supabase/functions/slg-studio-billing/index.ts", "utf8");
for (const [label, pattern] of [
  ["Better Eating link", /https:\/\/gym\.thelaunchera\.com\/eating\//],
  ["owner-only pricing panel", /id="slg-product-pricing"/],
  ["Coach Desk live pricing panel", /id="slg-coach-desk-pricing"/],
  ["Better Eating product card", /Better Eating · FREE/],
  ["admin-only Supabase table access", /slg_product_settings/],
  ["price change scope note", /Price changes apply to new subscriptions/],
]) assert.match(html, pattern, label);

const neonStudioAssertions=[
 ["production default, isolated staging path", /const STUDIO_STAGING=location\.pathname\.startsWith\("\/studio-preview\/"\)/],
 ["Neon-only Studio has no legacy client", /const client=null;/],
 ["original Studio enabled after authorized Neon owner", /activeUser=\{id:String\(authorized\.ownerId\),email:session\.user\.email\|\|""\};ownerReady=true/],
 ["original Studio navigation restored", /studioTrail=\[\];setPage\(recoverStudioPage\(\),true\);await refresh\(\);return true;/],
 ["Neon JWT locally verified", /await checkJwtLocally\(jwt,data\.user\.id,STUDIO_NEON_AUTH\)/],
 ["Neon server authorization", /await studioNeonCall\("\/studio\/session"\)/],
 ["Neon session renewal", /await refreshStudioNeonSession\(\)/],
 ["Neon session sign-out", /await neonAuthRequest\("\/sign-out",\{\}\)/],
 ["inquiries Neon read", /studioNeonCall\("\/studio\/inquiries"\)/],
 ["inquiries Neon update", /studioNeonCall\("\/studio\/inquiries\/update"/],
 ["freebies Neon read", /studioNeonCall\("\/studio\/freebies"\)/],
 ["notifications Neon read", /studioNeonCall\("\/studio\/notifications"\)/],
 ["notifications Neon update", /studioNeonCall\("\/studio\/notifications\/read"/],
 ["editorial Neon read", /studioNeonCall\("\/studio\/editorial"\)/],
 ["product draft Neon save", /studioNeonCall\("\/studio\/products",\{action:"save_draft"/],
 ["analytics authenticated Neon read", /studioNeonCall\("\/studio\/analytics",\{days\}\)/],
 ["analytics stale response guard", /if\(!current\(\)\)return;/],
 ["Stripe staging guard", /if\(STUDIO_NEON_ENABLED\)throw Error\("Stripe mutations unavailable in Neon Studio."\)/],
 ["push owner-only explicit test", /if\(STUDIO_NEON_ENABLED\)\{[\s\S]*?request=\{action:"test_push",device_id\}[\s\S]*?studioNeonCall\("\/studio\/push",request\)/],
];
for(const [name,pattern] of neonStudioAssertions)assert.match(html,pattern,name);
assert.doesNotMatch(html,/createClient\s*\(|@supabase\/supabase-js|\/vendor\/supabase\.js/,"Studio must not import or initialize the legacy SDK");
assert.match(html,/setInterval\(refreshOverviewIfIdle,120000\)/,"Overview automatic refresh is bounded");
assert.match(html,/id="system-health-check"/,"On-demand system check must be available");
assert.match(html,/const STUDIO_AUTH_TRANSPORT=STUDIO_STAGING\?STUDIO_NEON_AUTH:"\/studio-auth";/,"Production authentication must use same-origin transport, staging must remain isolated");
assert.match(html,/if\(!STUDIO_STAGING\)headers\["X-SLG-Studio-Auth"\]="1";/,"First-party CSRF guard");
assert.match(html,/fetch\(STUDIO_AUTH_TRANSPORT\+path,\{method:body\?"POST":"GET",credentials:STUDIO_STAGING\?"include":"same-origin"/,"Only the isolated staging flow uses cross-origin auth cookies");
assert.match(html,/await checkJwtLocally\(jwt,data\.user\.id,STUDIO_NEON_AUTH\)/,"JWT issuer must remain Neon, not the transport hostname");
assert.doesNotMatch(html,/client\.rpc\("slg_studio_analytics"|client\.from\("analytics_excluded_devices"|client\.from\("email_analytics_snapshot"/,"Traffic analytics must not use historical Supabase queries");
assert.doesNotMatch(html,/id="neon-preview-products"/,"Temporary Studio panel must not be rendered");
assert.doesNotMatch(html,/panel\.id="neon-preview-products"/,"Temporary Studio panel must not be generated");

assert.doesNotMatch(html, /data-page="payments"/, "Private Studio navigation must not expose coach payment administration");
assert.match(html, /<section id="page-payments" hidden inert style="display:none!important">/, "Legacy coach payment panel must remain inaccessible in private Studio");
assert.match(studioBilling, /action==="get_coach_payments"/, "Studio billing endpoint must expose owner-only Stripe monitoring");
assert.ok(!studioBilling.includes("api_key_ciphertext") && !studioBilling.includes("webhook_secret_ciphertext"), "Studio endpoint must never return encrypted coach credentials");
const productFile = file.replace(/index\.html$/, "../studio-products.json");
const productData = JSON.parse(readFileSync(productFile, "utf8"));
const productIds = new Set(productData.products.map(product => product.id));
assert.ok(productIds.has("self-love-gym-free"), "Free Workout App must remain in Studio product settings");
assert.ok(productIds.has("better-eating"), "Better Eating must remain in Studio product settings");
assert.ok(productIds.has("self-love-gym-coach-desk"), "Coach Desk must remain in Studio product settings");
const coach = productData.products.find(product => product.id === "self-love-gym-coach-desk");
assert.equal(coach.price_usd, 4.99, "Coach Desk Studio metadata must show $4.99/month");

const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
  .map(match => match[1].trim()).filter(Boolean);
assert.ok(scripts.length, "Studio should contain inline scripts");
const dir = mkdtempSync(join(tmpdir(), "slg-studio-qa-"));
try {
  for (let i = 0; i < scripts.length; i++) {
    const path = join(dir, `inline-${i}.mjs`);
    writeFileSync(path, scripts[i]);
    const result = spawnSync(process.execPath, ["--check", path], { encoding: "utf8" });
    assert.equal(result.status, 0, `Inline Studio script ${i} syntax failed:\n${result.stderr || result.stdout}`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("Self Love Gym Studio links, pricing controls and inline JavaScript syntax verified.");
