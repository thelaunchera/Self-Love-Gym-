import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {nativeRegisterSql,nativeAuditSql,nativeClaimSql,nativeReadSql,nativeFinishSql} from "../cloudflare/slg-api/native-app-email.mjs";
import {unsubscribeSql,nativeUnsubscribeSql} from "../cloudflare/slg-api/app-email-unsubscribe.mjs";

// This test deliberately cannot connect to a deployed database. It uses a
// disposable local PostgreSQL service and synthetic .invalid addresses only.
assert.equal(process.env.PGHOST,"127.0.0.1");
assert.equal(process.env.PGPORT,"5432");
assert.equal(process.env.PGDATABASE,"slg_email_qa");
assert.equal(process.env.PGUSER,"postgres");
for(const key of ["DATABASE_URL","NEON_DATABASE_URL","STAGING_DATABASE_URL","RESEND_API_KEY"])assert(!process.env[key],key+" must be absent");
const migration=readFileSync("neon/migrations/20261211_slg_neon_native_app_email_events.sql","utf8");
const a="81111111-1111-4111-8111-111111111111";
const b="82222222-2222-4222-8222-222222222222";
const old="83333333-3333-4333-8333-333333333333";
const legacy="84444444-4444-4444-8444-444444444444";
const token="85555555-5555-4555-8555-555555555555";
const start="2020-01-01T00:00:00Z";
const quote=v=>typeof v==="boolean"?String(v):v===null?"NULL":"'"+String(v).replaceAll("'","''")+"'";
const bind=(sql,args)=>sql.replace(/\$(\d+)/g,(_,n)=>quote(args[Number(n)-1]));
const reg=(id,app,consent,action="register")=>bind(nativeRegisterSql,[id,app,consent,"es",action,start,"2026-12-09"])+";";
const check=(condition,label)=>`DO $qa$ BEGIN IF NOT COALESCE((${condition}),false) THEN RAISE EXCEPTION '${label}'; END IF; END $qa$;`;
const setup=`
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA neon_auth;
CREATE SCHEMA slg_private;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text NOT NULL,email_confirmed_at timestamptz);
CREATE TABLE neon_auth."user"(id uuid PRIMARY KEY,email text NOT NULL UNIQUE,"emailVerified" boolean NOT NULL,"createdAt" timestamptz NOT NULL,banned boolean DEFAULT false);
CREATE TABLE public.slg_product_settings(id text PRIMARY KEY,public_status text NOT NULL,access_requires_auth boolean NOT NULL,access_mode text NOT NULL,name text NOT NULL,app_url text NOT NULL);
CREATE TABLE slg_private.auth_identity_map(legacy_user_id uuid,neon_auth_user_id uuid,mapping_status text);
CREATE TABLE public.slg_app_email_preferences(user_id uuid NOT NULL,app_id text NOT NULL,unsubscribe_token uuid NOT NULL DEFAULT gen_random_uuid(),marketing_consent boolean NOT NULL DEFAULT false,followups_enabled boolean NOT NULL DEFAULT false,unsubscribed_at timestamptz,updated_at timestamptz DEFAULT now(),PRIMARY KEY(user_id,app_id));
CREATE TABLE public.slg_neon_app_email_preferences(neon_user_id uuid NOT NULL REFERENCES neon_auth."user"(id),app_id text NOT NULL REFERENCES public.slg_product_settings(id),marketing_consent boolean NOT NULL DEFAULT false,followups_enabled boolean NOT NULL DEFAULT false,locale text NOT NULL DEFAULT 'en',consent_at timestamptz,consent_source text,consent_version text,unsubscribed_at timestamptz,unsubscribe_token uuid NOT NULL DEFAULT gen_random_uuid(),updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(neon_user_id,app_id));
CREATE TABLE public.slg_app_email_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL,app_id text NOT NULL,event_type text NOT NULL,status text NOT NULL DEFAULT 'queued',last_error text,locked_at timestamptz,sent_at timestamptz,provider_message_id text);
INSERT INTO public.slg_product_settings VALUES ('better-eating','published',true,'free','Better Eating','https://example.invalid/eating/'),('self-love-gym-free','published',true,'free','Workout','https://example.invalid/workout/');
INSERT INTO neon_auth."user"(id,email,"emailVerified","createdAt") VALUES ('${a}','slg-local-qa-a@example.invalid',true,now()),('${b}','slg-local-qa-b@example.invalid',true,now()),('${old}','slg-local-qa-old@example.invalid',true,'2019-01-01');
INSERT INTO auth.users VALUES ('${legacy}','slg-local-qa-legacy@example.invalid',now());
INSERT INTO public.slg_app_email_preferences(user_id,app_id,unsubscribe_token,marketing_consent,followups_enabled) VALUES ('${legacy}','better-eating','${token}',true,true);
INSERT INTO public.slg_app_email_events(user_id,app_id,event_type,status) VALUES ('${legacy}','better-eating','followup_day_7','queued');
`;
const revocation=nativeUnsubscribeSql.replaceAll("$1",`(SELECT unsubscribe_token FROM public.slg_neon_app_email_preferences WHERE neon_user_id='${a}'::uuid AND app_id='better-eating')`) + ";";
const statements=[
 setup,migration,
 reg(a,"better-eating",true),
 reg(b,"self-love-gym-free",false),
 reg(old,"better-eating",true),
 check(`(SELECT count(*) FROM slg_private.neon_app_email_events WHERE neon_user_id='${a}')=3 AND (SELECT count(*) FROM slg_private.neon_app_email_events WHERE neon_user_id='${b}')=1 AND NOT EXISTS(SELECT 1 FROM slg_private.neon_app_email_events WHERE neon_user_id='${old}')`,"new registration and consent boundaries"),
 check(`(SELECT count(*) FROM slg_private.neon_app_email_events WHERE neon_user_id='${a}' AND event_type='followup_day_2' AND scheduled_at-created_at=interval '2 days')=1 AND (SELECT count(*) FROM slg_private.neon_app_email_events WHERE neon_user_id='${a}' AND event_type='followup_day_7' AND scheduled_at-created_at=interval '7 days')=1`,"followup dates"),
 reg(a,"better-eating",true),
 check(`(SELECT count(*) FROM slg_private.neon_app_email_events WHERE neon_user_id='${a}')=3`,"duplicate registration"),
 revocation,
 check(`(SELECT count(*) FROM slg_private.neon_app_email_events WHERE neon_user_id='${a}' AND status='cancelled')=2 AND EXISTS(SELECT 1 FROM slg_private.neon_app_email_events WHERE neon_user_id='${a}' AND event_type='welcome' AND status='queued') AND EXISTS(SELECT 1 FROM public.slg_neon_app_email_preferences WHERE neon_user_id='${a}' AND NOT marketing_consent AND NOT followups_enabled AND unsubscribed_at IS NOT NULL)`,"native unsubscribe cancels followups only"),
 reg(a,"better-eating",true),
 check(`(SELECT count(*) FROM slg_private.neon_app_email_events WHERE neon_user_id='${a}' AND status='cancelled')=2 AND EXISTS(SELECT 1 FROM public.slg_neon_app_email_preferences WHERE neon_user_id='${a}' AND NOT marketing_consent)`,"restore does not reactivate consent"),
 reg(a,"better-eating",true,"preferences"),
 check(`(SELECT count(*) FROM slg_private.neon_app_email_events WHERE neon_user_id='${a}' AND status='cancelled')=2 AND EXISTS(SELECT 1 FROM public.slg_neon_app_email_preferences WHERE neon_user_id='${a}' AND marketing_consent AND unsubscribed_at IS NULL)`,"explicit opt-in does not replay cancelled events"),
 bind(nativeUnsubscribeSql,[token])+";",
 check(`EXISTS(SELECT 1 FROM public.slg_app_email_preferences WHERE user_id='${legacy}' AND marketing_consent AND followups_enabled) AND EXISTS(SELECT 1 FROM public.slg_app_email_events WHERE user_id='${legacy}' AND status='queued')`,"native endpoint must preserve legacy token and pending event"),
 bind(unsubscribeSql,[token])+";",
 check(`EXISTS(SELECT 1 FROM public.slg_app_email_preferences WHERE user_id='${legacy}' AND NOT marketing_consent AND unsubscribed_at IS NOT NULL) AND EXISTS(SELECT 1 FROM public.slg_app_email_events WHERE user_id='${legacy}' AND status='cancelled')`,"historical unmapped unsubscribe preserved"),
 check(`NOT EXISTS(SELECT 1 FROM public.slg_neon_app_email_preferences WHERE neon_user_id='${b}' AND marketing_consent)`,"other app and identity unchanged"),
 bind(nativeAuditSql,[start])+";",
 bind(nativeClaimSql,[start])+";",
 check("(SELECT count(*) FROM slg_private.neon_app_email_events WHERE status='sending' AND attempt_count=1)=1","claim once"),
 nativeReadSql.replaceAll("$1",quote(start)).replaceAll("$2","(SELECT id FROM slg_private.neon_app_email_events WHERE status='sending')")+";",
 nativeFinishSql.replaceAll("$1","(SELECT id FROM slg_private.neon_app_email_events WHERE status='sending')").replaceAll("$2","'needs_review'").replaceAll("$3","NULL")+";",
 check("(SELECT count(*) FROM slg_private.neon_app_email_events WHERE status='needs_review' AND attempt_count=1)=1","ambiguous receipt held for review"),
 bind(nativeClaimSql,[start])+";",
 check("(SELECT count(*) FROM slg_private.neon_app_email_events WHERE status='sending')=1 AND (SELECT count(*) FROM slg_private.neon_app_email_events WHERE status='needs_review')=1","no retry after ambiguous delivery"),
 "SELECT 'Native and historical email SQL integration passed. No external connections or email.' AS result;"
];
const result=spawnSync("psql",["-X","-v","ON_ERROR_STOP=1","-q"],{input:statements.join("\n"),encoding:"utf8",env:{PATH:process.env.PATH,PGHOST:"127.0.0.1",PGPORT:"5432",PGDATABASE:"slg_email_qa",PGUSER:"postgres",PGPASSWORD:process.env.PGPASSWORD},maxBuffer:1024*1024});
if(result.error)throw result.error;
if(result.status!==0){console.error(result.stderr);process.exit(1);}
assert(result.stdout.includes("Native and historical email SQL integration passed."));
console.log("SQL integration passed: signup, dates, explicit consent, deduplication, historical and native unsubscribe, claim, ambiguous delivery and no replay.");
