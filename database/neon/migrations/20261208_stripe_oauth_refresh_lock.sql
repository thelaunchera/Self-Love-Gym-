BEGIN;
ALTER TABLE slg_private.stripe_oauth_connections
 ADD COLUMN IF NOT EXISTS refresh_claim uuid,
 ADD COLUMN IF NOT EXISTS refresh_claimed_at timestamptz;
-- A claim deliberately never expires automatically: a timed-out exchange may
-- already have rotated the token. Recovery requires a new authorization.
COMMIT;
