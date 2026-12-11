import "./qa-coach-email-draft-persistence-sql.mjs";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {approveCoachNewClientDraft} from "../neon/functions/coach-auth-bridge/coach-draft-approval.js";
// The imported fixture enforces disposable localhost PostgreSQL and no live credentials.
const run=sql=>{const p=spawnSync("psql",["-X","-q","-A","-t","-v","ON_ERROR_STOP=1"],{input:sql,encoding:"utf8"});assert.equal(p.status,0,p.stderr);return p.stdout.trim()};
const quote=v=>"'"+String(v).replaceAll("'","''")+"'";
run("ALTER TABLE public.coach_email_queue ADD COLUMN locked_at timestamptz, ADD COLUMN sent_at timestamptz, ADD COLUMN provider_message_id text, ADD COLUMN last_error text; UPDATE public.coach_subscriptions SET checkout_verified=true;");
const owner="11111111-1111-4111-8111-111111111111",other="33333333-3333-4333-8333-333333333333";
const draft=JSON.parse(run("SELECT row_to_json(s) FROM (SELECT id,recipient,subject,body,locale FROM public.coach_email_queue) s;"));
const sql=async(strings,...args)=>{
 const q=strings.reduce((out,s,i)=>out+s+(i<args.length?quote(args[i]):""),"");
 const output=run("WITH approval AS ("+q+") SELECT row_to_json(approval) FROM approval;");
 return output?output.split("\n").map(JSON.parse):[];
};
const opts={enabled:true};
assert.equal((await approveCoachNewClientDraft(sql,owner,draft))[0],503);
assert.equal((await approveCoachNewClientDraft(sql,other,draft,opts))[0],409);
assert.equal((await approveCoachNewClientDraft(sql,owner,{...draft,body:"Changed on device"},opts))[0],409);
run("UPDATE public.coach_email_preferences SET new_client_followups=false;");
assert.equal((await approveCoachNewClientDraft(sql,owner,draft,opts))[0],409);
run("UPDATE public.coach_email_preferences SET new_client_followups=true; UPDATE public.coach_subscriptions SET checkout_verified=false;");
assert.equal((await approveCoachNewClientDraft(sql,owner,draft,opts))[0],409);
run("UPDATE public.coach_subscriptions SET checkout_verified=true;");
assert.equal(run("SELECT status FROM public.coach_email_queue;"),"needs_review");
assert.equal((await approveCoachNewClientDraft(sql,owner,draft,opts))[0],200);
assert.equal(run("SELECT status||':'||attempt_count||':'||(approved_by=coach_id)::text||':'||(provider_message_id IS NULL)::text FROM public.coach_email_queue;"),"pending:0:true:true");
assert.equal((await approveCoachNewClientDraft(sql,owner,draft,opts))[0],409);
console.log("PostgreSQL approval: gate, cross-owner rejection, stale snapshot, revocation, membership, exact approval and replay guard passed.");
