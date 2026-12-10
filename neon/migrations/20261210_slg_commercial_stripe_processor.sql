-- Atomic Coach Desk subscription event processor. Review before installation.
-- Invoker privileges only; no public execution or OAuth writes.
BEGIN;
CREATE OR REPLACE FUNCTION slg_private.apply_commercial_stripe_event(ev jsonb)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
 o jsonb := ev->'data'->'object';
 typ text := ev->>'type';
 eid text := ev->>'id';
 ts bigint := (ev->>'created')::bigint;
 sid text; cid text; pid text; mail text; st text; ending timestamptz;
 verified boolean := false;
 old public.coach_subscriptions%ROWTYPE;
 claimed text;
 app constant text := 'self-love-gym-coach-desk';
BEGIN
 IF ev->>'livemode' IS DISTINCT FROM 'true' OR ev ? 'account' OR ev ? 'context' THEN RETURN 'ignored'; END IF;
 IF eid IS NULL OR eid !~ '^evt_[A-Za-z0-9]+$' OR ts IS NULL OR ts<=0 OR o IS NULL THEN RAISE EXCEPTION 'Invalid commercial event'; END IF;
 IF typ IN ('checkout.session.completed','checkout.session.async_payment_succeeded') THEN
  IF o->>'mode' IS DISTINCT FROM 'subscription' THEN RETURN 'ignored'; END IF;
  IF o->'metadata'->>'product_code' IS DISTINCT FROM 'slg_coach_desk_monthly' AND o->>'payment_link' IS DISTINCT FROM 'plink_1UeFgmCnlGzKRSIMsW9WOjGb' THEN RETURN 'ignored'; END IF;
  IF coalesce(o->>'payment_status','') NOT IN ('paid','no_payment_required') THEN RETURN 'ignored'; END IF;
  sid:=o->>'subscription'; cid:=o->>'customer';
  pid:=coalesce(o->'metadata'->>'price_id',CASE WHEN o->>'payment_link'='plink_1UeFgmCnlGzKRSIMsW9WOjGb' THEN 'price_1UeFfsCnlGzKRSIMSwIvk1Y4' END);
  mail:=lower(btrim(coalesce(o->'customer_details'->>'email',o->>'customer_email')));
  IF mail IS NULL OR mail !~ '^[^@[:space:]]+@[^@[:space:]]+$' THEN RAISE EXCEPTION 'Missing checkout identity'; END IF;
  -- Checkout establishes identity; only subscription/invoice events establish period and status.
  st:='incomplete'; verified:=true;
 ELSIF typ IN ('customer.subscription.created','customer.subscription.updated','customer.subscription.deleted') THEN
  sid:=o->>'id'; cid:=o->>'customer';
  SELECT i->'price'->>'id' INTO pid FROM jsonb_array_elements(coalesce(o->'items'->'data','[]'::jsonb)) i
   JOIN public.slg_billing_prices p ON p.stripe_price_id=i->'price'->>'id' AND p.status IN ('active','legacy') LIMIT 1;
  st:=CASE WHEN typ='customer.subscription.deleted' THEN 'canceled' ELSE o->>'status' END;
  SELECT to_timestamp(max(v)) INTO ending FROM (SELECT (o->>'current_period_end')::bigint v UNION ALL SELECT (i->>'current_period_end')::bigint FROM jsonb_array_elements(coalesce(o->'items'->'data','[]'::jsonb)) i) q;
 ELSIF typ IN ('invoice.paid','invoice.payment_failed') THEN
  sid:=coalesce(o->>'subscription',o->'parent'->'subscription_details'->>'subscription'); cid:=o->>'customer';
  IF sid IS NULL THEN RETURN 'ignored'; END IF;
  st:=CASE WHEN typ='invoice.paid' THEN 'active' ELSE 'past_due' END;
 ELSE
  -- Refunds need verified invoice/payment attribution; do not acknowledge as applied.
  IF typ='charge.refunded' THEN RAISE EXCEPTION 'Refund reconciliation not enabled'; END IF;
  RETURN 'ignored';
 END IF;
 IF sid IS NULL OR sid !~ '^sub_[A-Za-z0-9]+$' OR cid IS NULL OR cid !~ '^cus_[A-Za-z0-9]+$' THEN RAISE EXCEPTION 'Invalid subscription identity'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(sid,0));
 SELECT * INTO old FROM public.coach_subscriptions WHERE stripe_subscription_id=sid FOR UPDATE;
 IF old.stripe_customer_id IS NOT NULL AND old.stripe_customer_id<>cid THEN RAISE EXCEPTION 'Customer mismatch'; END IF;
 pid:=coalesce(pid,old.price_id);
 IF NOT EXISTS(SELECT 1 FROM public.slg_billing_prices WHERE stripe_price_id=pid AND status IN ('active','legacy') AND billing_interval='month' AND currency='usd') THEN
  IF typ IN ('invoice.paid','invoice.payment_failed') AND old.stripe_subscription_id IS NULL THEN RAISE EXCEPTION 'Invoice before subscription'; END IF;
  RETURN 'ignored';
 END IF;
 IF old.price_id IS NOT NULL AND verified AND old.price_id<>pid THEN RAISE EXCEPTION 'Checkout price mismatch'; END IF;
 IF typ IN ('invoice.paid','invoice.payment_failed') THEN
  SELECT to_timestamp(max((i->'period'->>'end')::bigint)) INTO ending FROM jsonb_array_elements(coalesce(o->'lines'->'data','[]'::jsonb)) i WHERE coalesce(i->'price'->>'id',i->'pricing'->'price_details'->>'price',i->'plan'->>'id')=pid;
  IF old.stripe_subscription_id IS NULL THEN RAISE EXCEPTION 'Invoice before subscription'; END IF;
 END IF;
 INSERT INTO public.slg_app_billing_events(stripe_event_id,event_type,app_id) VALUES(eid,typ,app) ON CONFLICT(stripe_event_id) DO NOTHING RETURNING stripe_event_id INTO claimed;
 IF claimed IS NULL THEN RETURN 'duplicate'; END IF;
 IF verified AND old.stripe_subscription_id IS NOT NULL THEN
  IF old.email IS NOT NULL AND old.email<>mail THEN RAISE EXCEPTION 'Checkout identity mismatch'; END IF;
  UPDATE public.coach_subscriptions SET email=mail,checkout_verified=true,checkout_completed_at=coalesce(checkout_completed_at,to_timestamp(ts)),updated_at=now() WHERE stripe_subscription_id=sid;
 ELSIF old.stripe_subscription_id IS NOT NULL AND (ts<old.last_stripe_event_created OR old.status='canceled' OR (ts=old.last_stripe_event_created AND st IS DISTINCT FROM old.status AND st NOT IN ('canceled','past_due','unpaid','paused','incomplete_expired'))) THEN
  RETURN 'stale';
 ELSE
  IF st IS NULL OR st NOT IN ('active','trialing','past_due','canceled','unpaid','incomplete','incomplete_expired','paused') THEN RAISE EXCEPTION 'Invalid status'; END IF;
  INSERT INTO public.coach_subscriptions(stripe_subscription_id,stripe_customer_id,email,price_id,status,current_period_end,checkout_verified,last_stripe_event_created,checkout_completed_at)
  VALUES(sid,cid,mail,pid,st,ending,verified,CASE WHEN verified THEN 0 ELSE ts END,CASE WHEN verified THEN to_timestamp(ts) END)
  ON CONFLICT(stripe_subscription_id) DO UPDATE SET price_id=excluded.price_id,status=excluded.status,current_period_end=coalesce(excluded.current_period_end,coach_subscriptions.current_period_end),last_stripe_event_created=excluded.last_stripe_event_created,updated_at=now();
 END IF;
 RETURN 'applied';
END $$;
REVOKE ALL ON FUNCTION slg_private.apply_commercial_stripe_event(jsonb) FROM PUBLIC;
COMMIT;
