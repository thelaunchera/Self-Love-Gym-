import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [edge, worker, app, client, css] = await Promise.all([
  readFile('supabase/functions/slg-coach-email/index.ts', 'utf8'),
  readFile('supabase/functions/slg-coach-automation-worker/index.ts', 'utf8'),
  readFile('src/App.tsx', 'utf8'),
  readFile('src/supabaseClient.ts', 'utf8'),
  readFile('src/index.css', 'utf8'),
]);

for (const action of ['queue-list', 'queue-update', 'queue-approve', 'queue-cancel', 'inquiry-list', 'inquiry-assign', 'preferences']) {
  assert(edge.includes(`action===\"${action}\"`), `slg-coach-email must implement ${action}`);
}

assert(edge.indexOf('action===\"queue-list\"') < edge.indexOf('const account=await getAccount(user.id);\n    if(action===\"disconnect\")'), 'draft listing must not require a connected mailbox');
assert(edge.includes('Connect your email to get started'), 'disconnected responses must use the friendly connection message');
assert(edge.includes('approved_at:now,approved_by:user.id'), 'queue approval must record explicit coach approval');
assert(edge.includes('coach_id=eq.\"+encodeURIComponent(user.id)'), 'queue mutations must be scoped to the signed-in coach');
assert(edge.includes('verify_jwt') === false, 'JWT verification is deployment configuration and must not be disabled in source');
assert(worker.includes('assigned_coach_id=not.is.null'), 'inquiry follow-ups must require explicit coach assignment');
assert(worker.includes('accounts.get(String(row.assigned_coach_id))'), 'inquiry drafts must route only to the assigned coach');

assert(app.includes('Your Coach Desk account') && app.includes('Direct messages use Coach Desk email.') && app.includes('account?.email || coachDisplayName'), 'Coach Desk must show the signed-in account and its managed email service');
assert(!app.includes('Connect your email to get started'), 'Coach Desk must not require obsolete mailbox connection in its UI');
assert(app.includes('coachEmailMailbox.preferences()'), 'Refresh must load preferences without OAuth');
assert(app.includes('disabled={emailQueueLoading}'), 'Refresh must prevent overlapping requests');
assert(client.includes("response.clone().json()"), 'function errors must be translated instead of exposing FunctionsHttpError');
assert(client.includes("Email tools are temporarily unavailable. Please refresh and try again."), 'frontend must have a safe technical-error fallback');
assert(css.includes('env(safe-area-inset-top)'), 'mobile header must respect the iPhone top safe area');
assert(css.includes('.email-automation-panel{min-height:0'), 'email automation layout must remove the empty minimum-height gap');

console.log('Coach email disconnected/connected-state regression checks passed.');
