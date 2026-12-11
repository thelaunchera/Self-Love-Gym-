-- Production additive migration for verified Neon Auth identities. Existing Supabase-linked preferences are retained.
CREATE TABLE IF NOT EXISTS public.slg_neon_app_email_preferences (
 neon_user_id uuid NOT NULL REFERENCES neon_auth."user"(id) ON DELETE CASCADE,
 app_id text NOT NULL REFERENCES public.slg_product_settings(id) ON DELETE CASCADE,
 marketing_consent boolean NOT NULL DEFAULT false,
 followups_enabled boolean NOT NULL DEFAULT false,
 locale text NOT NULL DEFAULT 'en' CHECK (locale IN ('en','es')),
 consent_at timestamptz,
 consent_source text,
 consent_version text,
 unsubscribed_at timestamptz,
 unsubscribe_token uuid NOT NULL DEFAULT gen_random_uuid(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (neon_user_id,app_id)
);
