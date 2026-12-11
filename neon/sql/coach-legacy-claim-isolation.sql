-- Coach Desk: protect native new-client cohort from the existing generic legacy claim RPC.
-- Reviewed live owner and grants are preserved by CREATE OR REPLACE.
-- Apply only after exact production comparison and successful isolated QA.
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
     and locked_at < now()-interval '15 minutes'
     and NOT (event_type='new_client' AND created_at >= TIMESTAMPTZ '2026-12-11T17:54:45Z');

  return query
  with picked as (
    select q.id
      from public.coach_email_queue q
     where q.status in ('pending','failed')
       and q.next_attempt_at <= now()
       and q.attempt_count < 3
       and NOT (q.event_type='new_client' AND q.created_at >= TIMESTAMPTZ '2026-12-11T17:54:45Z')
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
