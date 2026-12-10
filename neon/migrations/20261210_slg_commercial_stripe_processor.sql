-- Atomic Coach Desk subscription event processor. Review before installation.
-- Invoker privileges only; no public execution or OAuth writes.
BEGIN;
CREATE TABLE IF NOT EXISTS slg_private.commercial_payment_attribution(payment_intent_id text PRIMARY KEY,stripe_subscription_id text NOT NULL REFERENCES public.coach_subscriptions(stripe_subscription_id),stripe_customer_id text NOT NULL,current_period_end timestamptz NOT NULL);
REVOKE ALL ON slg_private.commercial_payment_attribution FROM PUBLIC;
CREATE TABLE IF NOT EXISTS slg_private.commercial_refunds (
 stripe_charge_id text PRIMARY KEY,
 payment_intent_id text NOT NULL,
 stripe_customer_id text NOT NULL,
 amount_original bigint NOT NULL CHECK(amount_original>0),
 amount_refunded bigint NOT NULL CHECK(amount_refunded>0 AND amount_refunded<=amount_original),
 currency text NOT NULL CHECK(currency ~ '^[a-z]{3}$'),
 stripe_subscription_id text REFERENCES public.coach_subscriptions(stripe_subscription_id),
 current_period_end timestamptz,
 last_event_created bigint NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((stripe_subscription_id IS NULL)=(current_period_end IS NULL))
);
REVOKE ALL ON slg_private.commercial_refunds FROM PUBLIC;
CREATE TABLE IF NOT EXISTS slg_private.commercial_paid_invoices (
 stripe_invoice_id text PRIMARY KEY,
 stripe_subscription_id text NOT NULL REFERENCES public.coach_subscriptions(stripe_subscription_id),
 stripe_customer_id text NOT NULL,
 stripe_price_id text NOT NULL,
 payment_intent_id text,
 amount_paid bigint NOT NULL CHECK(amount_paid>=0),
 currency text NOT NULL CHECK(currency='usd'),
 current_period_end timestamptz NOT NULL,
 paid_at timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON slg_private.commercial_paid_invoices FROM PUBLIC;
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
 uid uuid; identity_count integer; current_sub public.coach_subscriptions%ROWTYPE;
 payment_id text; refund_sub text; refund_period timestamptz;
 invoice_id text; invoice_amount bigint; invoice_paid_at timestamptz;
 charge_id text; refund_amount bigint; original_amount bigint; refund_currency text; ledger slg_private.commercial_refunds%ROWTYPE;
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
  IF pid IS NULL THEN RETURN 'ignored'; END IF;
  st:=CASE WHEN typ='customer.subscription.deleted' THEN 'canceled' ELSE o->>'status' END;
  SELECT to_timestamp(max(v)) INTO ending FROM (SELECT (o->>'current_period_end')::bigint v UNION ALL SELECT (i->>'current_period_end')::bigint FROM jsonb_array_elements(coalesce(o->'items'->'data','[]'::jsonb)) i) q;
 ELSIF typ IN ('invoice.paid','invoice.payment_failed') THEN
  sid:=coalesce(o->>'subscription',o->'parent'->'subscription_details'->>'subscription'); cid:=o->>'customer';
  IF sid IS NULL THEN RETURN 'ignored'; END IF;
  -- A shared Stripe account delivers invoices from unrelated products as well.
  SELECT coalesce(i->'price'->>'id',i->'pricing'->'price_details'->>'price',i->'plan'->>'id') INTO pid
  FROM jsonb_array_elements(coalesce(o->'lines'->'data','[]'::jsonb)) i
  JOIN public.slg_billing_prices p ON p.stripe_price_id=coalesce(i->'price'->>'id',i->'pricing'->'price_details'->>'price',i->'plan'->>'id')
  WHERE p.status IN ('active','legacy') AND p.billing_interval='month' AND p.currency='usd' LIMIT 1;
  IF pid IS NULL THEN RETURN 'ignored'; END IF;
  -- Mixed or truncated invoice lines cannot safely attribute the entire amount to Gym.
  IF o->'lines'->>'has_more'='true' OR EXISTS(
   SELECT 1 FROM jsonb_array_elements(coalesce(o->'lines'->'data','[]'::jsonb)) i
   WHERE NOT EXISTS(SELECT 1 FROM public.slg_billing_prices p WHERE p.stripe_price_id=coalesce(i->'price'->>'id',i->'pricing'->'price_details'->>'price',i->'plan'->>'id') AND p.status IN ('active','legacy') AND p.billing_interval='month' AND p.currency='usd')
  ) THEN RAISE EXCEPTION 'Unresolved mixed commercial invoice'; END IF;
  st:=CASE WHEN typ='invoice.paid' THEN 'active' ELSE 'past_due' END;
 ELSIF typ='charge.refunded' THEN
  payment_id:=o->>'payment_intent'; cid:=o->>'customer'; charge_id:=o->>'id';
  IF payment_id IS NULL OR cid IS NULL THEN RETURN 'ignored'; END IF;
  IF payment_id !~ '^pi_[A-Za-z0-9]+$' OR cid !~ '^cus_[A-Za-z0-9]+$' OR charge_id IS NULL OR charge_id !~ '^ch_[A-Za-z0-9]+$' THEN RAISE EXCEPTION 'Invalid refund identity'; END IF;
  -- Customer identity alone is insufficient: the same customer can buy other brands.
  SELECT stripe_subscription_id,current_period_end INTO refund_sub,refund_period FROM slg_private.commercial_payment_attribution WHERE payment_intent_id=payment_id AND stripe_customer_id=cid;
  IF refund_sub IS NULL THEN RETURN 'ignored'; END IF;
  original_amount:=(o->>'amount')::bigint; refund_amount:=(o->>'amount_refunded')::bigint; refund_currency:=o->>'currency';
  IF original_amount IS NULL OR refund_amount IS NULL OR original_amount<=0 OR refund_amount<=0 OR refund_amount>original_amount OR refund_currency IS NULL OR refund_currency !~ '^[a-z]{3}$' THEN RAISE EXCEPTION 'Invalid refund amounts'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(charge_id,1));
  SELECT * INTO ledger FROM slg_private.commercial_refunds WHERE stripe_charge_id=charge_id FOR UPDATE;
  IF ledger.stripe_charge_id IS NOT NULL AND (ledger.payment_intent_id<>payment_id OR ledger.stripe_customer_id<>cid OR ledger.amount_original<>original_amount OR ledger.currency<>refund_currency) THEN RAISE EXCEPTION 'Refund identity mismatch'; END IF;
  SELECT stripe_subscription_id,current_period_end INTO refund_sub,refund_period FROM slg_private.commercial_payment_attribution WHERE payment_intent_id=payment_id AND stripe_customer_id=cid;
  INSERT INTO slg_private.commercial_refunds(stripe_charge_id,payment_intent_id,stripe_customer_id,amount_original,amount_refunded,currency,stripe_subscription_id,current_period_end,last_event_created)
  VALUES(charge_id,payment_id,cid,original_amount,refund_amount,refund_currency,refund_sub,refund_period,ts)
  ON CONFLICT(stripe_charge_id) DO UPDATE SET amount_refunded=greatest(commercial_refunds.amount_refunded,excluded.amount_refunded),stripe_subscription_id=coalesce(commercial_refunds.stripe_subscription_id,excluded.stripe_subscription_id),current_period_end=coalesce(commercial_refunds.current_period_end,excluded.current_period_end),last_event_created=greatest(commercial_refunds.last_event_created,excluded.last_event_created),updated_at=now();
  -- Financial snapshots are cumulative by charge, not additive event amounts.
  -- Only payment intents previously attributed to Gym are recorded.
  IF refund_sub IS NULL OR refund_currency<>'usd' OR refund_amount<original_amount OR o->>'refunded' IS DISTINCT FROM 'true' THEN RETURN 'ignored'; END IF;
  sid:=refund_sub; st:='past_due';
 ELSE
  RETURN 'ignored';
 END IF;
 IF sid IS NULL OR sid !~ '^sub_[A-Za-z0-9]+$' OR cid IS NULL OR cid !~ '^cus_[A-Za-z0-9]+$' THEN RAISE EXCEPTION 'Invalid subscription identity'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(sid,0));
 SELECT * INTO old FROM public.coach_subscriptions WHERE stripe_subscription_id=sid FOR UPDATE;
 IF old.stripe_customer_id IS NOT NULL AND old.stripe_customer_id<>cid THEN RAISE EXCEPTION 'Customer mismatch'; END IF;
 pid:=coalesce(pid,old.price_id);
 IF NOT EXISTS(SELECT 1 FROM public.slg_billing_prices WHERE stripe_price_id=pid AND status IN ('active','legacy') AND billing_interval='month' AND currency='usd') THEN
  RETURN 'ignored';
 END IF;
 IF typ='charge.refunded' AND (old.current_period_end IS DISTINCT FROM refund_period OR old.status='canceled') THEN RETURN 'stale'; END IF;
 IF old.price_id IS NOT NULL AND verified AND old.price_id<>pid THEN RAISE EXCEPTION 'Checkout price mismatch'; END IF;
 IF typ IN ('invoice.paid','invoice.payment_failed') THEN
  SELECT to_timestamp(max((i->'period'->>'end')::bigint)) INTO ending FROM jsonb_array_elements(coalesce(o->'lines'->'data','[]'::jsonb)) i WHERE coalesce(i->'price'->>'id',i->'pricing'->'price_details'->>'price',i->'plan'->>'id')=pid;
  IF old.stripe_subscription_id IS NULL THEN RAISE EXCEPTION 'Invoice before subscription'; END IF;
 END IF;
 IF typ='invoice.paid' THEN
  invoice_id:=o->>'id'; invoice_amount:=(o->>'amount_paid')::bigint;
  invoice_paid_at:=to_timestamp(coalesce((o->'status_transitions'->>'paid_at')::bigint,ts));
  IF invoice_id IS NULL OR invoice_id !~ '^in_[A-Za-z0-9]+$' OR invoice_amount IS NULL OR invoice_amount<0 OR o->>'currency' IS DISTINCT FROM 'usd' OR o->>'status' IS DISTINCT FROM 'paid' OR ending IS NULL THEN RAISE EXCEPTION 'Invalid paid invoice'; END IF;
  IF EXISTS(SELECT 1 FROM slg_private.commercial_paid_invoices WHERE stripe_invoice_id=invoice_id AND (stripe_subscription_id<>sid OR stripe_customer_id<>cid OR amount_paid<>invoice_amount OR stripe_price_id<>pid OR current_period_end<>ending)) THEN RAISE EXCEPTION 'Invoice identity mismatch'; END IF;
  INSERT INTO slg_private.commercial_paid_invoices(stripe_invoice_id,stripe_subscription_id,stripe_customer_id,stripe_price_id,payment_intent_id,amount_paid,currency,current_period_end,paid_at)
  VALUES(invoice_id,sid,cid,pid,o->>'payment_intent',invoice_amount,'usd',ending,invoice_paid_at) ON CONFLICT(stripe_invoice_id) DO NOTHING;
  IF o->>'payment_intent' ~ '^pi_[A-Za-z0-9]+$' THEN
   INSERT INTO slg_private.commercial_payment_attribution(payment_intent_id,stripe_subscription_id,stripe_customer_id,current_period_end) VALUES(o->>'payment_intent',sid,cid,ending) ON CONFLICT(payment_intent_id) DO NOTHING;
  END IF;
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
 SELECT * INTO current_sub FROM public.coach_subscriptions WHERE stripe_subscription_id=sid;
 SELECT count(*), (array_agg(m.legacy_user_id))[1] INTO identity_count,uid FROM slg_private.auth_identity_map m JOIN auth.users a ON a.id=m.legacy_user_id JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id WHERE m.mapping_status='verified' AND u."emailVerified"=true AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=current_sub.email AND lower(btrim(u.email))=current_sub.email;
 IF identity_count=1 THEN
  INSERT INTO public.slg_app_entitlements(user_id,app_id,status,stripe_customer_id,stripe_subscription_id,stripe_price_id,current_period_end,access_granted_at) VALUES(uid,app,CASE WHEN current_sub.checkout_verified AND current_sub.current_period_end>now() AND current_sub.status IN ('active','trialing') THEN current_sub.status WHEN current_sub.status IN ('past_due','canceled') THEN current_sub.status ELSE 'inactive' END,cid,sid,current_sub.price_id,current_sub.current_period_end,CASE WHEN current_sub.checkout_verified AND current_sub.current_period_end>now() AND current_sub.status IN ('active','trialing') THEN now() END)
  ON CONFLICT(user_id,app_id) DO UPDATE SET status=excluded.status,stripe_customer_id=excluded.stripe_customer_id,stripe_subscription_id=excluded.stripe_subscription_id,stripe_price_id=excluded.stripe_price_id,current_period_end=excluded.current_period_end,access_granted_at=CASE WHEN excluded.status IN ('active','trialing') THEN coalesce(slg_app_entitlements.access_granted_at,now()) END,updated_at=now() WHERE slg_app_entitlements.stripe_subscription_id=excluded.stripe_subscription_id OR slg_app_entitlements.stripe_subscription_id IS NULL;
 END IF;
 RETURN 'applied';
END $$;
REVOKE ALL ON FUNCTION slg_private.apply_commercial_stripe_event(jsonb) FROM PUBLIC;
COMMIT;
