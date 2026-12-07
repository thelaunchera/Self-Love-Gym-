import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const [client, app, worker] = await Promise.all([
 readFile('src/supabaseClient.ts','utf8'),
 readFile('src/App.tsx','utf8'),
 readFile('cloudflare/slg-api/worker.js','utf8')
]);
// Coach Desk is still deliberately on its current Supabase production auth until Neon cutover is certified.
assert(client.includes("supabase.auth.getUser()"),'Coach Desk must require a verified signed-in identity');
assert(client.includes(".eq('user_id', user.user.id)"),'Workspace reads must be scoped to the signed-in user');
assert(client.includes("supabase.rpc('coach_is_approved')"),'Paid Coach Desk access must retain approval entitlement');
assert(client.includes("user_id: user.user.id"),'Workspace writes must be owned by the signed-in user');
assert(client.includes("supabase.from('coach_workspaces').insert") && client.includes("supabase.from('coach_workspaces').update"),'Workspace persistence must use owner-scoped table operations');
assert(app.includes("await ownerAccess.isOwner()"),'Owner-only controls must retain a separate owner check');
assert(worker.includes('claims.iss!==env.NEON_JWT_ISSUER') && worker.includes('claims.aud===env.NEON_JWT_AUDIENCE'),'Worker must validate configured issuer and audience');
assert(worker.includes('crypto.subtle.verify("Ed25519"'),'Worker must cryptographically verify JWT signature');
console.log('Coach Desk auth, paid entitlement, owner scope and Worker JWT guard checks passed.');
