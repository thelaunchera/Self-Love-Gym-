-- Owner-only email design configuration for the existing Self Love Gym Studio.
-- No existing inquiry, payment, or email-delivery records are modified.
CREATE TABLE IF NOT EXISTS slg_private.studio_email_branding (
 owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
 template_key text NOT NULL CHECK (template_key IN ('default','inquiry_reply','inquiry_follow_up')),
 settings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(settings)='object'),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,template_key)
);
CREATE TABLE IF NOT EXISTS slg_private.studio_email_assets (
 id uuid PRIMARY KEY,
 owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
 storage_key text NOT NULL UNIQUE CHECK (storage_key LIKE 'studio-email-assets/%'),
 mime_type text NOT NULL CHECK (mime_type IN ('image/png','image/jpeg','image/webp')),
 size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 1048576),
 created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON slg_private.studio_email_branding FROM PUBLIC, anon, authenticated;
REVOKE ALL ON slg_private.studio_email_assets FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE slg_private.studio_email_assets IS 'Only assets intentionally uploaded for public email rendering; private Coach Desk media never uses this prefix.';
