-- Staged read-only endpoint dependency. Apply through reviewed migration tooling before deploying Edge Function.
CREATE OR REPLACE FUNCTION public.slg_coach_workout_delivery_status(p_coach_id uuid,p_workout_id text,p_recipients text[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO ''
AS $function$
WITH expected AS (SELECT DISTINCT lower(btrim(v)) AS recipient FROM unnest(p_recipients) v),
receipts AS (
 SELECT e.recipient,d.status,d.resend_id FROM expected e
 LEFT JOIN slg_private.coach_email_deliveries d ON d.coach_id=p_coach_id AND d.workout_id=p_workout_id AND d.recipient=e.recipient
)
SELECT jsonb_build_object('status',CASE
 WHEN count(*)=0 THEN 'unknown'
 WHEN count(*) FILTER (WHERE status='sent' AND resend_id IS NOT NULL)=count(*) THEN 'sent'
 WHEN count(*) FILTER (WHERE status IN ('pending','processing','prepared'))>0 THEN 'pending'
 WHEN count(*) FILTER (WHERE status IN ('failed','needs_review'))>0 THEN 'failed'
 ELSE 'unknown' END) FROM receipts
$function$;
REVOKE ALL ON FUNCTION public.slg_coach_workout_delivery_status(uuid,text,text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.slg_coach_workout_delivery_status(uuid,text,text[]) TO service_role;
