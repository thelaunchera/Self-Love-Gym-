import assert from "node:assert/strict";
import {readFileSync,existsSync} from "node:fs";
const page=readFileSync("public/auth-staging/index.html","utf8");

assert(existsSync("public/auth-staging/index.html"));
assert(!page.includes("dailinsegura17@gmail.com")&&!page.includes("value=\""),"Do not prefill personal email or any email value in the public staging UI");
assert(page.includes("https://ep-sweet-dream-be6npets.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth"),"Page must target the dedicated Neon staging Auth endpoint");
assert(page.includes("/email-otp/send-verification-otp")&&page.includes("type:'sign-in'"),"Page must request a real passwordless sign-in OTP");
assert(page.includes("/sign-in/email-otp"),"Page must verify the real OTP through Neon Auth");
assert(page.includes("credentials:'include'"),"Browser must retain the Neon Auth session cookie");
assert(page.includes("/get-session"),"Page must inspect the real session after OTP verification");
assert(page.includes("set-auth-jwt"),"Page must detect the JWKS-verifiable JWT response header without displaying it");
assert(page.includes('id="existing"')&&page.includes("existing.addEventListener('click'"),"A current Neon Auth session must be verifiable without sending another OTP");
assert(page.includes("import {checkJwtLocally} from './jwt-verifier.js'"),"Browser must validate JWT cryptographically");
const verifier=readFileSync("public/auth-staging/jwt-verifier.js","utf8");
assert(verifier.includes("crypto.subtle.verify")&&verifier.includes("Ed25519"),"Browser verifier must validate Ed25519 signatures");
assert(verifier.includes("/.well-known/jwks.json")&&verifier.includes("payload?.sub!==sessionUserId"),"Browser verifier must pin staging JWKS and session subject");

assert(page.includes("noindex,nofollow"),"Test page must be excluded from search indexing");
assert(!page.includes("atrkarecooxkzmpkxrdu.supabase.co"),"Staging page must not call production Supabase");
assert(!page.includes("ep-soft-rice-beei6dq0"),"Staging page must not reference the production Neon database");
console.log("Neon Auth staging page QA passed.");

assert(page.includes("const BRIDGE='https://br-young-shape-betnktlh-coachauthbridge.compute.c-9.us-east-2.aws.neon.tech/'"),"Bridge must target staging only");
assert(page.includes("Authorization:'Bearer '+jwt")&&page.includes("redirect:'error'")&&page.includes("credentials:'omit'"),"JWT must go only to explicit staging bridge");
assert(page.includes("body.canAccessCoachDesk===true")&&page.includes("SERVER ACCESS NOT CERTIFIED"),"Do not report permission success when denied");

assert(page.includes("action:'workspace-read'")&&page.includes("new URL('workspace',BRIDGE)"),"Read workspace via staging bridge");
assert(!page.includes("action:'workspace-write'"),"Staging browser read test must not mutate data");
assert(page.includes("NEON WORKSPACE READ PASSED")&&page.includes("w[k].length"),"Display counts only after valid response");
