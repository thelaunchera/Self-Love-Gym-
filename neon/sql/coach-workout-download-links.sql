BEGIN;
CREATE TABLE IF NOT EXISTS slg_private.coach_workout_download_links (
 token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
 delivery_id uuid NOT NULL REFERENCES slg_private.coach_email_deliveries(id),
 media_id uuid NOT NULL REFERENCES public.slg_coach_media_requests(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT (now()+interval '7 days'),
 revoked_at timestamptz,
 UNIQUE(delivery_id,media_id)
);
ALTER TABLE slg_private.coach_workout_download_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON slg_private.coach_workout_download_links FROM PUBLIC,anon,authenticated;
COMMIT;
