-- Additive, not automatically applied. Enable the Worker route only after verification.
CREATE TABLE IF NOT EXISTS slg_private.free_app_progress (
 owner_id uuid NOT NULL REFERENCES neon_auth."user"(id) ON DELETE CASCADE,
 app_id text NOT NULL REFERENCES public.slg_product_settings(id) ON DELETE CASCADE
  CHECK (app_id IN ('self-love-gym-free','better-eating')),
 revision integer NOT NULL CHECK (revision > 0 AND revision < 2147483647),
 snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot)='object' AND octet_length(snapshot::text)<=262144),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (owner_id,app_id)
);
ALTER TABLE slg_private.free_app_progress ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE slg_private.free_app_progress FROM PUBLIC;
-- No browser policies or public grants. Existing privileged Worker only.
