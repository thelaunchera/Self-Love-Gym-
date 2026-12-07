create or replace function public.slg_coach_queue_counts(p_coach_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
select jsonb_build_object(
 'pending',count(*) filter(where status='pending'),
 'sending',count(*) filter(where status='sending'),
 'sent',count(*) filter(where status='sent'),
 'failed',count(*) filter(where status='failed'),
 'needs_review',count(*) filter(where status='needs_review'),
 'cancelled',count(*) filter(where status='cancelled'))
from public.coach_email_queue where coach_id=p_coach_id;
$$;
revoke all on function public.slg_coach_queue_counts(uuid) from public, anon, authenticated;
grant execute on function public.slg_coach_queue_counts(uuid) to service_role;
