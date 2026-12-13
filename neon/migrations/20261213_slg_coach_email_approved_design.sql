-- Existing approved messages retain NULL and their original rendering.
ALTER TABLE public.coach_email_queue ADD COLUMN IF NOT EXISTS approved_design_snapshot jsonb CHECK (approved_design_snapshot IS NULL OR jsonb_typeof(approved_design_snapshot) = 'object');
