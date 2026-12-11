-- Additive, private approval ledger. No historical events are approved by this migration.
BEGIN;
CREATE TABLE IF NOT EXISTS slg_private.app_email_release (
 event_id uuid PRIMARY KEY REFERENCES public.slg_app_email_events(id) ON DELETE RESTRICT,
 state text NOT NULL DEFAULT 'approved' CHECK(state IN ('approved','claimed','accepted','needs_review','cancelled')),
 approved_at timestamptz NOT NULL DEFAULT now(),
 claimed_at timestamptz,
 finished_at timestamptz,
 CHECK ((state='approved' AND claimed_at IS NULL AND finished_at IS NULL) OR
 (state='claimed' AND claimed_at IS NOT NULL AND finished_at IS NULL) OR
 (state IN ('accepted','needs_review','cancelled') AND claimed_at IS NOT NULL AND finished_at IS NOT NULL))
);
ALTER TABLE slg_private.app_email_release ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON slg_private.app_email_release FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
