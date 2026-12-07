import assert from "node:assert/strict";
import {readFileSync,existsSync} from "node:fs";
const page=readFileSync("public/auth-staging/index.html","utf8");
const landing=readFileSync("public/self-love-gym/index.html","utf8");
assert(landing.includes('params.get("auth-staging")!=="1"'),"Staging entry point must only appear behind an explicit query flag");
assert(landing.includes('link.href="/auth-staging/"'),"Landing must link to the isolated staging test route");

assert(existsSync("public/auth-staging/index.html"));
assert(!page.includes("dailinsegura17@gmail.com")&&!page.includes("value=\""),"Do not prefill personal email or any email value in the public staging UI");
assert(page.includes("https://ep-sweet-dream-be6npets.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth"),"Page must target the dedicated Neon staging Auth endpoint");
assert(page.includes("/email-otp/send-verification-otp")&&page.includes("type:'sign-in'"),"Page must request a real passwordless sign-in OTP");
assert(page.includes("/sign-in/email-otp"),"Page must verify the real OTP through Neon Auth");
assert(page.includes("credentials:'include'"),"Browser must retain the Neon Auth session cookie");
assert(page.includes("/get-session"),"Page must inspect the real session after OTP verification");
assert(page.includes("set-auth-jwt"),"Page must detect the JWKS-verifiable JWT response header without displaying it");
assert(page.includes("noindex,nofollow"),"Test page must be excluded from search indexing");
assert(!page.includes("atrkarecooxkzmpkxrdu.supabase.co"),"Staging page must not call production Supabase");
assert(!page.includes("ep-soft-rice-beei6dq0"),"Staging page must not reference the production Neon database");
console.log("Neon Auth staging page QA passed.");
