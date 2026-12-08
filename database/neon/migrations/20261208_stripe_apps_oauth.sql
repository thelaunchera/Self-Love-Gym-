BEGIN;
CREATE TABLE slg_private.stripe_oauth_states (
 state_hash text PRIMARY KEY CHECK(state_hash ~ '^[0-9a-f]{64}$'),
 coach_id uuid NOT NULL REFERENCES auth.users(id),
 mode text NOT NULL CHECK(mode IN ('test','live')),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes',
 used_at timestamptz,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '10 minutes')
);
CREATE TABLE slg_private.stripe_oauth_connections (
 coach_id uuid NOT NULL REFERENCES auth.users(id),
 mode text NOT NULL CHECK(mode IN ('test','live')),
 account_id text NOT NULL CHECK(account_id ~ '^acct_[A-Za-z0-9]+$'),
 access_ciphertext jsonb NOT NULL,
 refresh_ciphertext jsonb NOT NULL,
 expires_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(coach_id,mode), UNIQUE(account_id,mode)
);
ALTER TABLE slg_private.stripe_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE slg_private.stripe_oauth_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON slg_private.stripe_oauth_states FROM PUBLIC;
REVOKE ALL ON slg_private.stripe_oauth_connections FROM PUBLIC;
COMMIT;
