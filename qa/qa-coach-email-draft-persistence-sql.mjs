import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {coachDraftSnapshotSql,coachDraftPersistSql,prepareCoachNewClientDrafts} from "../cloudflare/slg-api/coach-email-draft-persistence.mjs";
// Local PostgreSQL only. Synthetic identities, no production credentials or provider calls.
assert.equal(process.env.PGHOST,"127.0.0.1");assert.equal(process.env.PGPORT,"5432");assert.equal(process.env.PGDATABASE,"slg_coach_qa");assert.equal(process.env.PGUSER,"postgres");
for(const k of ["DATABASE_URL","NEON_DATABASE_URL","STAGING_DATABASE_URL","RESEND_API_KEY"])assert(!process.env[k]);
const owner="11111111-1111-4111-8111-111111111111",neon="22222222-2222-4222-8222-222222222222",start="2020-01-01T00:00:00Z";
const run=(sql)=>{const p=spawnSync("psql",["-X","-q","-A","-t","-v","ON_ERROR_STOP=1"],{input:sql,encoding:"utf8"});assert.equal(p.status,0,p.stderr);return p.stdout.trim()};
const quote=v=>v===null?"NULL":"'"+String(v).replaceAll("'","''")+"'";
const bind=(sql,args)=>sql.replace(/\$(\d+)/g,(_,n)=>quote(args[Number(n)-1]));
run(`
CREATE SCHEMA auth; CREATE SCHEMA neon_auth; CREATE SCHEMA slg_private;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz,raw_user_meta_data jsonb);
CREATE TABLE neon_auth."user"(id uuid PRIMARY KEY,email text,"emailVerified" bool,banned bool);
CREATE TABLE slg_private.auth_identity_map(legacy_user_id uuid,neon_auth_user_id uuid,mapping_status text);
CREATE TABLE public.coach_workspaces(user_id uuid PRIMARY KEY,workspace jsonb);
CREATE TABLE public.coach_email_preferences(coach_id uuid PRIMARY KEY,new_client_followups bool);
CREATE TABLE public.coach_subscriptions(email text,price_id text,status text,checkout_verified bool,current_period_end timestamptz);
CREATE TABLE public.slg_billing_prices(stripe_price_id text,status text);
CREATE TABLE public.coach_email_accounts(coach_id uuid,email text);
CREATE TABLE public.coach_email_log(coach_id uuid,event_key text,recipient text,sent_at timestamptz);
CREATE TABLE slg_private.coach_email_deliveries(coach_id uuid,recipient text,created_at timestamptz,status text);
CREATE TABLE public.coach_email_queue(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),coach_id uuid,event_key text,event_type text,recipient text,subject text,body text,locale text,scheduled_at timestamptz,next_attempt_at timestamptz,status text,attempt_count int,approved_at timestamptz,approved_by uuid,UNIQUE(coach_id,event_key));
INSERT INTO auth.users VALUES ('${owner}','coach@example.invalid',now(),'{"coach_business_profile":{"name":"QA Coach"}}');
INSERT INTO neon_auth."user" VALUES ('${neon}','coach@example.invalid',true,false);
INSERT INTO slg_private.auth_identity_map VALUES ('${owner}','${neon}','verified');
INSERT INTO public.coach_workspaces VALUES ('${owner}',jsonb_build_object('clients',jsonb_build_array(jsonb_build_object('id','qa-client','name','QA Client','email','client@example.invalid','status','active','created_at',to_char(now()-interval '2 days','YYYY-MM-DD"T"HH24:MI:SS"Z"')))));
INSERT INTO public.coach_email_preferences VALUES ('${owner}',true);
INSERT INTO public.coach_subscriptions VALUES ('coach@example.invalid','synthetic-price','active',true,now()+interval '30 days');
INSERT INTO public.slg_billing_prices VALUES ('synthetic-price','active');
`);
const query=async(q,args)=>{
 if(q===coachDraftSnapshotSql){
  const rows=run("SELECT row_to_json(s) FROM ("+bind(q,args)+") s;");
  return rows?rows.split("\n").map(JSON.parse):[];
 }
 assert.equal(q,coachDraftPersistSql);
 return [{inserted:Number(run(bind(q,args)+";"))}];
};
const opts={ownerId:owner,start};
run("UPDATE public.coach_workspaces SET workspace=jsonb_set(workspace,'{clients,0,status}','\"Paused\"'::jsonb);");
assert.deepEqual(await prepareCoachNewClientDrafts(query,{...opts,mode:"drafts"}),{planned:0,inserted:0});
run("UPDATE public.coach_workspaces SET workspace=jsonb_set(workspace,'{clients,0,status}','\"Active\"'::jsonb);");
assert.deepEqual(await prepareCoachNewClientDrafts(query,opts),{planned:1,inserted:0});
assert.equal(run("SELECT count(*) FROM public.coach_email_queue;"),"0");
const revoke=async(q,args)=>{if(q===coachDraftPersistSql)run("UPDATE public.coach_email_preferences SET new_client_followups=false;");return query(q,args)};
assert.deepEqual(await prepareCoachNewClientDrafts(revoke,{...opts,mode:"drafts"}),{planned:1,inserted:0});
run("UPDATE public.coach_email_preferences SET new_client_followups=true;");
const log=async(q,args)=>{if(q===coachDraftPersistSql)run("INSERT INTO public.coach_email_log VALUES ('"+owner+"','manual','client@example.invalid',now());");return query(q,args)};
assert.deepEqual(await prepareCoachNewClientDrafts(log,{...opts,mode:"drafts"}),{planned:1,inserted:0});
run("DELETE FROM public.coach_email_log;");
assert.deepEqual(await prepareCoachNewClientDrafts(query,{...opts,mode:"drafts"}),{planned:1,inserted:1});
assert.equal(run("SELECT status||':'||attempt_count||':'||(approved_at IS NULL AND approved_by IS NULL)::text FROM public.coach_email_queue;"),"needs_review:0:true");
assert.deepEqual(await prepareCoachNewClientDrafts(query,{...opts,mode:"drafts"}),{planned:0,inserted:0});
assert.equal(run("SELECT count(*) FROM public.coach_email_queue;"),"1");
run("UPDATE public.coach_subscriptions SET checkout_verified=false;");
assert.deepEqual(await prepareCoachNewClientDrafts(query,{...opts,mode:"drafts"}),{planned:0,inserted:0});
console.log("Local PostgreSQL coach draft persistence: audit, revocation, concurrent history, single review-only insert, replay and membership guard passed.");
