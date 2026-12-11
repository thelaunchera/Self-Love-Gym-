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
const approval = edge.slice(edge.indexOf('if(action==="queue-approve")'), edge.indexOf('if(action==="inquiry-list")'));
assert(!/getAccount|grant_status|connectionRequired/.test(approval), 'approval must not require legacy OAuth');
assert(approval.includes('validEmail(recipient)') && approval.includes('user.email'), 'approval must reject invalid and self recipients');
assert(edge.includes('rpc/coach_is_approved'), 'membership authorization must remain');
assert(worker.includes('await hasActiveMembership(profile.email)'), 'worker must check membership');
assert(!worker.includes('await accessToken(target.account)'), 'delivery must not require OAuth');
assert(worker.includes('Membership or inbound reply verification is required before delivery.'), 'unverified follow-ups must be held');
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

// Private media transport must target only the deployed Gym Worker and keep the release gate.
const mediaTransport=client.slice(client.indexOf('async function coachR2Request('),client.indexOf('async function uploadCoachMediaR2('));
assert(mediaTransport.includes("new URL(path, 'https://slg-coach-media.thelaunchera.workers.dev')"));
assert(mediaTransport.includes("window.location.origin !== 'https://gym.thelaunchera.com'"));
assert(mediaTransport.includes("redirect: 'error'") && mediaTransport.includes("credentials: 'omit'"));
assert(client.includes("VITE_SLG_R2_MEDIA_ENABLED !== 'true'"));

const [neonData,neonSession,coachData] = await Promise.all([
 readFile('src/neonCoachDataClient.ts','utf8'),
 readFile('src/neonCoachSession.ts','utf8'),
 readFile('neon/functions/coach-auth-bridge/coach-data.js','utf8'),
]);
const approvalTransport=client.slice(client.indexOf('  async approve(item: Pick<CoachEmailQueueItem'),client.indexOf('  async cancel(id: string)',client.indexOf('  async approve(item: Pick<CoachEmailQueueItem')));
assert(approvalTransport.includes('user.userId!==expectedOwnerId'));
assert(approvalTransport.includes('createProductionCoachSession(expectedOwnerId).queue.approve(item)'));
assert(approvalTransport.indexOf('return;')<approvalTransport.indexOf("await coachEmailRequest({ action: 'queue-approve'"));
assert(neonData.includes("call('email-queue-approve',draft)") && neonData.includes("result.status!=='pending'"));
assert(neonSession.includes('guard(()=>data.approveEmailDraft(value))'));
assert(coachData.includes("approval_available:options.approval?.enabled===true"));
assert(app.includes('item.approval_available !== true'));
assert(app.includes('coachEmailQueue.approve({id:item.id,recipient:item.recipient,subject:item.subject,body:item.body,locale:item.locale},expectedOwnerId)'));
assert(app.includes('Not sent yet.'));
assert(app.includes('neonLoginEnabled ? coachEmailMailbox.status().catch'));
console.log('Neon approval UI contract, owner binding, fail-closed availability, no legacy fallback and honest queued status passed.');

const workoutTransport=await readFile('src/neonWorkoutDelivery.ts','utf8');
assert(workoutTransport.includes('https://slg-api.thelaunchera.workers.dev/coach/workout/send'));
assert(workoutTransport.includes('JSON.stringify({expectedOwnerId,workoutId,revision,locale,confirm:true})'));
assert(workoutTransport.includes("credentials:'omit'")&&workoutTransport.includes("redirect:'error'"));
assert(workoutTransport.includes("v.ownerId!==expectedOwnerId")&&workoutTransport.includes("v.sent+v.pending+v.review+v.remaining!==v.total"));
const workoutSend=client.slice(client.indexOf('export async function sendCoachWorkout'),client.indexOf('export async function getCoachWorkoutDeliveryStatus'));
assert(workoutSend.includes('user.userId!==expectedOwnerId')&&workoutSend.includes('sendNeonWorkout(expectedOwnerId,workoutId,revision,locale)'));
assert(workoutSend.indexOf('return sendNeonWorkout')<workoutSend.indexOf('legacyOnly()'));
assert(app.includes('const reviewedRevision=workspace.revision'));
assert(app.includes('sendCoachWorkout(item.id, language, owner, reviewedRevision)'));
assert(app.includes('Continuar envío')&&app.includes('receipt.native')&&app.includes('receipt.remaining>0'));
assert(neonData.includes("call('workout-delivery-status',{workoutId})"));
assert(coachData.includes("case 'workout-delivery-status'"));
console.log('Neon workout UI transport, explicit confirmation, saved revision and partial receipt contract passed.');
