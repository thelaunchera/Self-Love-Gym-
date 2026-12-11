-- Private, additive production Studio email attempt ledger. Apply after QA and before enabling production send.
BEGIN;
CREATE TABLE IF NOT EXISTS slg_private.studio_email_attempts (
 owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
 request_id uuid NOT NULL,
 inquiry_id uuid NOT NULL REFERENCES public.slg_inquiries(id) ON DELETE RESTRICT,
 mode text NOT NULL CHECK (mode IN ('reply','follow_up')),
 payload_hash text NOT NULL CHECK (payload_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 provider_id text CHECK (length(provider_id) BETWEEN 1 AND 200),
 accepted_at timestamptz,
 PRIMARY KEY(owner_id,request_id),
 CHECK ((provider_id IS NULL) = (accepted_at IS NULL))
);
ALTER TABLE slg_private.studio_email_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON slg_private.studio_email_attempts FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
