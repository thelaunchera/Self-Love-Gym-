import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
assert.equal(process.env.PGHOST,'127.0.0.1');
assert.equal(process.env.PGDATABASE,'slg_coach_qa');
assert.equal(process.env.PGUSER,'postgres');
for(const k of ['DATABASE_URL','NEON_DATABASE_URL','STAGING_DATABASE_URL','RESEND_API_KEY'])assert(!process.env[k]);
const run=s=>{const p=spawnSync('psql',['-X','-q','-A','-t','-v','ON_ERROR_STOP=1'],{input:s,encoding:'utf8'});assert.equal(p.status,0,p.stderr);return p.stdout.trim();};
run(`CREATE ROLE service_role;
CREATE ROLE authenticated;
CREATE TABLE public.coach_email_queue(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),event_type text NOT NULL,created_at timestamptz NOT NULL,scheduled_at timestamptz NOT NULL,next_attempt_at timestamptz NOT NULL,status text NOT NULL,attempt_count int NOT NULL,locked_at timestamptz,last_error text);
CREATE OR REPLACE FUNCTION public.slg_claim_coach_email_queue(p_limit integer DEFAULT 25)
 RETURNS SETOF coach_email_queue
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update public.coach_email_queue
     set status='needs_review',
         locked_at=null,
         last_error=coalesce(last_error,'Worker lock expired; delivery outcome requires review.')
   where status='sending'
     and locked_at < now()-interval '15 minutes';

  return query
  with picked as (
    select q.id
      from public.coach_email_queue q
     where q.status in ('pending','failed')
       and q.next_attempt_at <= now()
       and q.attempt_count < 3
     order by q.scheduled_at,q.created_at
     for update skip locked
     limit greatest(1,least(coalesce(p_limit,25),100))
  )
  update public.coach_email_queue q
     set status='sending',
         attempt_count=q.attempt_count+1,
         locked_at=now(),
         last_error=null
    from picked
   where q.id=picked.id
  returning q.*;
end;
$function$;
REVOKE ALL ON FUNCTION public.slg_claim_coach_email_queue(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.slg_claim_coach_email_queue(integer) TO service_role;
`);
const perms=()=>run("SELECT proacl::text FROM pg_proc WHERE oid='public.slg_claim_coach_email_queue(integer)'::regprocedure;");
const before=perms();
run(readFileSync('neon/sql/coach-legacy-claim-isolation.sql','utf8'));
assert.equal(perms(),before);
run(`INSERT INTO public.coach_email_queue(event_type,created_at,scheduled_at,next_attempt_at,status,attempt_count,locked_at) VALUES
 ('new_client','2026-12-11T17:54:45Z',now()-interval '2 days',now()-interval '1 day','pending',0,NULL),
 ('new_client','2026-12-11T17:54:46Z',now()-interval '2 days',now()-interval '1 day','sending',1,now()-interval '16 minutes'),
 ('new_client','2026-12-11T17:54:44Z',now()-interval '2 days',now()-interval '1 day','pending',0,NULL),
 ('session_reminder','2026-12-12T00:00:00Z',now()-interval '2 days',now()-interval '1 day','pending',0,NULL),
 ('inquiry','2026-12-12T00:00:00Z',now()-interval '2 days',now()-interval '1 day','pending',0,NULL),
 ('checkin_reminder','2026-12-12T00:00:00Z',now()-interval '2 days',now()-interval '1 day','sending',1,now()-interval '16 minutes');`);
assert.equal(run("SELECT count(*) FROM public.slg_claim_coach_email_queue(25);"),'3');
assert.equal(run("SELECT count(*) FROM public.coach_email_queue WHERE event_type='new_client' AND created_at>=TIMESTAMPTZ '2026-12-11T17:54:45Z' AND ((status='pending' AND attempt_count=0 AND locked_at IS NULL) OR (status='sending' AND attempt_count=1 AND locked_at IS NOT NULL));"),'2');
assert.equal(run("SELECT count(*) FROM public.coach_email_queue WHERE event_type='checkin_reminder' AND status='needs_review' AND locked_at IS NULL;"),'1');
assert.equal(run("SELECT has_function_privilege('authenticated','public.slg_claim_coach_email_queue(integer)','EXECUTE');"),'f');
assert.equal(run("SELECT has_function_privilege('service_role','public.slg_claim_coach_email_queue(integer)','EXECUTE');"),'t');
console.log('Legacy claim isolation: native rows and native expired locks untouched; legacy rows and grants preserved.');
