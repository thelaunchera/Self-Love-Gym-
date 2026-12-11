-- Commercial catalog prerequisite: prepare in draft; publication requires a separate access and billing certification.
-- No changes to existing free apps, historical prices or subscriptions.
BEGIN;
INSERT INTO public.slg_product_settings
 (id,name,price_usd,access_mode,billing_period,public_status,stripe_price_id,stripe_price_status,app_url,access_requires_auth,welcome_email_enabled,followup_email_enabled)
 SELECT 'self-love-gym-coach-desk','Self Love Gym Coach Desk',4.99,'paid','month','draft',stripe_price_id,'active','https://gym.thelaunchera.com/apps/self-love-gym/',true,false,false
 FROM public.slg_billing_prices
 WHERE stripe_price_id='price_1UiItsCnlGzKRSIMKSW16RXl' AND amount=499 AND currency='usd' AND billing_interval='month' AND status='active'
 ON CONFLICT (id) DO NOTHING;
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.slg_product_settings WHERE id='self-love-gym-coach-desk' AND access_mode='paid' AND price_usd=4.99 AND stripe_price_id='price_1UiItsCnlGzKRSIMKSW16RXl') THEN
  RAISE EXCEPTION 'Coach Desk catalog prerequisite mismatch';
 END IF;
END $$;
COMMIT;
