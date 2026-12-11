-- Additive private outbox for genuinely new Neon Auth registrations.
-- No backfill, triggers, real messages, or changes to historical events.
BEGIN;
CREATE TABLE IF NOT EXISTS slg_private.neon_app_email_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 neon_user_id uuid NOT NULL REFERENCES neon_auth."user"(id) ON DELETE RESTRICT,
 app_id text NOT NULL REFERENCES public.slg_product_settings(id) ON DELETE RESTRICT CHECK(app_id IN ('self-love-gym-free','better-eating')),
 event_type text NOT NULL CHECK(event_type IN ('welcome','followup_day_2','followup_day_7')),
 recipient_email text NOT NULL CHECK(length(recipient_email) BETWEEN 3 AND 180),
 idempotency_key text NOT NULL UNIQUE CHECK(length(idempotency_key) BETWEEN 1 AND 200),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sending','sent','cancelled','needs_review')),
 scheduled_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 attempt_count integer NOT NULL DEFAULT 0 CHECK(attempt_count BETWEEN 0 AND 1),
 locked_at timestamptz,
 sent_at timestamptz,
 provider_message_id text,
 finished_at timestamptz,
 UNIQUE(neon_user_id,app_id,event_type),
 CHECK((status='queued' AND attempt_count=0 AND locked_at IS NULL AND finished_at IS NULL)
 OR (status='sending' AND attempt_count=1 AND locked_at IS NOT NULL AND finished_at IS NULL)
 OR (status IN ('sent','needs_review') AND attempt_count=1 AND locked_at IS NULL AND finished_at IS NOT NULL)
 OR (status='cancelled' AND locked_at IS NULL AND finished_at IS NOT NULL)),
 CHECK((status='sent' AND sent_at IS NOT NULL AND provider_message_id IS NOT NULL) OR (status<>'sent' AND sent_at IS NULL AND provider_message_id IS NULL))
);
CREATE INDEX IF NOT EXISTS neon_app_email_events_due_idx ON slg_private.neon_app_email_events(scheduled_at,id) WHERE status='queued';
ALTER TABLE slg_private.neon_app_email_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON slg_private.neon_app_email_events FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
