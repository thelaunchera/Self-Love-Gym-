-- Backup of the trigger installed manually and verified enabled on 2026-12-05.
-- Reference only; do not rerun against production without reviewing existing trigger.
BEGIN;
CREATE OR REPLACE FUNCTION public.slg_protect_payment_status()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF OLD.status IN ('paid', 'partially_refunded', 'refunded')
     AND NEW.status IN ('pending', 'failed') THEN RETURN OLD; END IF;
  IF OLD.status IN ('partially_refunded', 'refunded')
     AND NEW.status = 'paid' THEN RETURN OLD; END IF;
  IF OLD.status = 'refunded' AND NEW.status = 'partially_refunded'
     THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER slg_protect_payment_status
BEFORE UPDATE ON public.coach_owned_payments
FOR EACH ROW EXECUTE FUNCTION public.slg_protect_payment_status();
COMMIT;
