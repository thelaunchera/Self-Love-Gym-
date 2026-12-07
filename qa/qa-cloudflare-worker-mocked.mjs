import assert from "node:assert/strict";
import worker from "../cloudflare/slg-api/worker.js";

// All networking is intercepted. These tests NEVER touch Neon, Resend, Make,
// Stripe or customer mailboxes, and never send a real email.
const originalFetch = globalThis.fetch;
const originalConsoleError = console.error;
const origin = "https://gym.thelaunchera.com";
const hostname = "ep-soft-rice-beei6dq0.c-9.us-east-2.aws.neon.tech";
const env = {
  DATABASE_URL: `postgres://fake-test-user:fake-test-password@${hostname}/neondb?sslmode=require`,
  RESEND_API_KEY: "fake-test-only-key",
};
const body = {
  name: "QA Synthetic",
  email: "worker-qa@example.invalid",
  locale: "en",
  freebie_key: "better_eating",
  consent: true,
};
const makePost = (payload, targetOrigin = origin) =>
  new Request("https://worker.example.invalid/freebies", {
    method: "POST",
    headers: { Origin: targetOrigin, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
const inspect = async (request, values = env) => {
  const response = await worker.fetch(request, values);
  return { status: response.status, body: await response.json(), response };
};

let requests = [];
let deliveryLimit = false;
globalThis.fetch = async (url, options) => {
  const address = String(url);
  requests.push({ address, options });
  if (address === `https://${hostname}/sql`) {
    const { query } = JSON.parse(options.body);
    if (query.includes("INSERT INTO public.slg_freebie_orders")) {
      return Response.json({ rows: deliveryLimit ? [] : [{ id: "synthetic-queue-row" }] });
    }
    if (query.includes("UPDATE public.slg_freebie_orders")) {
      return Response.json({ rows: [] });
    }
    throw new Error("Unexpected SQL: failed closed");
  }
  if (address === "https://api.resend.com/emails") {
    return Response.json({ id: "synthetic-resend-receipt" }, { status: 202 });
  }
  throw new Error("Unexpected destination: blocked by mock network");
};
console.error = () => {}; // An expected, simulated 503 should not dump mock URLs.
try {
  const ping = await inspect(new Request("https://worker.example.invalid/"));
  assert.equal(ping.status, 200);
  assert.equal(ping.body.service, "Self Love Gym API");

  const wrongOrigin = await inspect(makePost(body, "https://untrusted.example.invalid"));
  assert.equal(wrongOrigin.status, 403);
  assert.equal(requests.length, 0);

  const options = await worker.fetch(
    new Request("https://worker.example.invalid/freebies", { method: "OPTIONS", headers: { Origin: origin } }),
    env,
  );
  assert.equal(options.status, 204);

  const missingConsent = await inspect(makePost({ ...body, consent: false }));
  assert.equal(missingConsent.status, 422);
  assert.equal(requests.length, 0);

  const success = await inspect(makePost(body));
  assert.equal(success.status, 200);
  assert.equal(success.body.ok, true);
  assert.equal(requests.length, 3, "Exactly one queued DB insert, one mock Resend call and one DB receipt update");
  assert.equal(requests[0].address, `https://${hostname}/sql`);
  assert.match(requests[0].options.body, /slg_freebie_orders/);
  assert.equal(requests[1].address, "https://api.resend.com/emails");
  assert.match(requests[1].options.headers["Idempotency-Key"], /^slg-freebie-/);
  const payload = JSON.parse(requests[1].options.body);
  assert.deepEqual(payload.to, [body.email]);
  assert.match(payload.html, /Self Love Gym/);
  assert.match(payload.html, /https:\/\/gym\.thelaunchera\.com\/eating\//);
  assert.equal(requests[2].address, `https://${hostname}/sql`);
  assert.match(requests[2].options.body, /delivery_status='sent'/);

  requests = [];
  deliveryLimit = true;
  const limited = await inspect(makePost(body));
  assert.equal(limited.status, 429);
  assert.equal(requests.length, 1, "No mock Resend call after a rejected duplicate/rate limit");
  assert.equal(requests[0].address, `https://${hostname}/sql`);

  requests = [];
  const invalidOrigin = await inspect(makePost(body, "https://thelaunchera.com"));
  assert.equal(invalidOrigin.status, 403);
  assert.equal(requests.length, 0);

  console.log("Worker synthetic QA: origin, consent, Neon routing, mock Resend receipt and idempotency path passed; zero real network calls.");
} finally {
  globalThis.fetch = originalFetch;
  console.error = originalConsoleError;
}
