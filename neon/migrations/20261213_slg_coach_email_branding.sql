-- Coach-specific branding, independent from Studio administrator defaults.
CREATE TABLE IF NOT EXISTS slg_private.coach_email_branding (
 coach_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
 template_key text NOT NULL CHECK (template_key = 'default'),
 settings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(settings)='object'),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(coach_id,template_key)
);
CREATE TABLE IF NOT EXISTS slg_private.coach_email_assets (
 id uuid PRIMARY KEY,
 coach_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
 storage_key text NOT NULL UNIQUE CHECK (storage_key LIKE 'coach-email-assets/%'),
 mime_type text NOT NULL CHECK (mime_type IN ('image/png','image/jpeg','image/webp')),
 size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 1048576),
 created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON slg_private.coach_email_branding FROM PUBLIC, anon, authenticated;
REVOKE ALL ON slg_private.coach_email_assets FROM PUBLIC, anon, authenticated;
