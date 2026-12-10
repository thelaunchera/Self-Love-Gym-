-- Apply to migration rehearsal only until separately approved.
BEGIN;
CREATE TABLE IF NOT EXISTS slg_private.studio_price_drafts (
 product_id text PRIMARY KEY REFERENCES public.slg_product_settings(id),
 price_usd numeric(10,2) NOT NULL CHECK (price_usd >= 0),
 access_mode text NOT NULL CHECK (access_mode IN ('free','paid')),
 updated_by uuid NOT NULL REFERENCES neon_auth."user"(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((access_mode='free' AND price_usd=0) OR (access_mode='paid' AND price_usd>0)),
 CHECK (product_id IN ('better-eating','self-love-gym-coach-desk')),
 CHECK (product_id <> 'self-love-gym-coach-desk' OR access_mode='paid')
);
REVOKE ALL ON slg_private.studio_price_drafts FROM PUBLIC;
COMMIT;
