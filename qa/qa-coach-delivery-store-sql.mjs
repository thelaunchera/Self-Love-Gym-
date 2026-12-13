import "./qa-coach-draft-approval-sql.mjs";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createCoachDeliveryStore,coachDeliveryClaimSql,coachDeliveryReadSql,coachDeliveryFinishSql,coachDeliveryExpiredSql} from "../cloudflare/slg-api/coach-delivery-store.mjs";
// Imported QA enforces disposable localhost PostgreSQL and rejects live credentials.
const run=(sql,expectFailure=false)=>{
 const p=spawnSync("psql",["-X","-q","-A","-t","-F","\t","-v","ON_ERROR_STOP=1"],{input:sql,encoding:"utf8"});
 if(expectFailure){assert.notEqual(p.status,0);return "";}
 assert.equal(p.status,0,p.stderr);return p.stdout.trim();
};
const quote=v=>v===null?"NULL":"'"+String(v).replaceAll("'","''")+"'";
const bind=(sql,args)=>sql.replace(/\$(\d+)/g,(_,n)=>quote(args[Number(n)-1]));
run("ALTER TABLE public.coach_email_queue ADD COLUMN created_at timestamptz; UPDATE public.coach_email_queue SET created_at=approved_at-interval '1 second'; ALTER TABLE public.coach_email_log ADD COLUMN id uuid DEFAULT gen_random_uuid(), ADD COLUMN subject text, ADD COLUMN provider_message_id text, ADD COLUMN status text;");
const query=async(q,args)=>{
 if(q===coachDeliveryReadSql){const out=run("SELECT row_to_json(s) FROM ("+bind(q,args)+") s;");return out?out.split("\n").map(JSON.parse):[];}
 const out=run(bind(q,args)+";");
 if(!out)return [];
 if(q===coachDeliveryClaimSql)return out.split("\n").map(l=>{const [id,locked_at]=l.split("\t");return {id,locked_at}});
 if(q===coachDeliveryFinishSql){const [finished,receipts]=out.split("\t").map(Number);return [{finished,receipts}];}
 assert.equal(q,coachDeliveryExpiredSql);return out.split("\n").map(id=>({id}));
};
const store=createCoachDeliveryStore(query,"2020-01-01T00:00:00Z");
run("UPDATE public.coach_email_preferences SET new_client_followups=false;");
assert.equal(await store.claim(),null);
run("UPDATE public.coach_email_preferences SET new_client_followups=true;");
run("UPDATE public.coach_workspaces SET workspace=jsonb_set(workspace,'{clients,0,status}','\"Paused\"'::jsonb);");
assert.equal(await store.claim(),null);
run("UPDATE public.coach_workspaces SET workspace=jsonb_set(workspace,'{clients,0,status}','\"Active\"'::jsonb);");
const claim=await store.claim();assert.ok(claim?.id);
assert.equal(await store.claim(),null);
const row=await store.read(claim);assert.equal(row.status,"sending");assert.equal(row.attempt_count,1);assert.equal(row.reply_to,"coach@example.invalid");
assert.equal(await store.revalidate(row),true);
assert.equal(row.approved_design_snapshot.accent,"#123456");
assert.equal(await store.revalidate({...row,approved_design_snapshot:{accent:"#654321"}}),false);
run("UPDATE public.coach_workspaces SET workspace=jsonb_set(workspace,'{clients,0,status}','\"Paused\"'::jsonb);");
assert.equal(await store.revalidate(row),false);
run("UPDATE public.coach_workspaces SET workspace=jsonb_set(workspace,'{clients,0,status}','\"Active\"'::jsonb);");
run("UPDATE public.coach_subscriptions SET checkout_verified=false;");
assert.equal(await store.revalidate(row),false);
run("UPDATE public.coach_subscriptions SET checkout_verified=true;");
assert.equal(await store.revalidate({...row,body:"Changed"}),false);
await assert.rejects(store.finish({...claim,locked_at:"2020-01-01T00:00:00Z"},{state:"accepted",providerMessageId:"wrong-lock"}),/not committed/);
assert.equal(run("SELECT count(*) FROM public.coach_email_log;"),"0");
assert.deepEqual(await store.finish(claim,{state:"accepted",providerMessageId:"synthetic-receipt"}),{finished:1,receipts:1});
assert.equal(run("SELECT status||':'||provider_message_id FROM public.coach_email_queue;"),"sent:synthetic-receipt");
assert.equal(run("SELECT count(*) FROM public.coach_email_log WHERE status='sent' AND provider_message_id='synthetic-receipt';"),"1");
await assert.rejects(store.finish(claim,{state:"accepted",providerMessageId:"synthetic-receipt"}),/not committed/);
assert.equal(await store.claim(),null);
// Synthetic reset for independent ambiguous-outcome and expiry tests only.
run("DELETE FROM public.coach_email_log; UPDATE public.coach_email_queue SET status='pending',attempt_count=0,sent_at=NULL,provider_message_id=NULL,locked_at=NULL;");
const held=await store.claim();assert.ok(held);
assert.deepEqual(await store.finish(held,{state:"needs_review",reason:"provider_acceptance_unconfirmed"}),{finished:1,receipts:0});
assert.equal(run("SELECT status||':'||attempt_count||':'||last_error FROM public.coach_email_queue;"),"needs_review:1:provider_acceptance_unconfirmed");
assert.equal(await store.claim(),null);
assert.equal(run("SELECT count(*) FROM public.coach_email_log;"),"0");
run("UPDATE public.coach_email_queue SET status='sending',locked_at=now()-interval '16 minutes';");
assert.equal(await store.holdExpired(),1);
assert.equal(run("SELECT status||':'||attempt_count||':'||(locked_at IS NULL)::text FROM public.coach_email_queue;"),"needs_review:1:true");
assert.equal(await store.claim(),null);
console.log("Coach delivery store PostgreSQL: exclusive claim, fresh eligibility, stale lock, atomic receipt, no replay, ambiguous hold and expiry passed.");
