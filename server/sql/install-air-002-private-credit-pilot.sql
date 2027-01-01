-- Owner-approved hosted acquisition pilot only; no scheduler or delivery release.
-- Run in one transaction on the intended Airlinerra project after schema review.
DO $guard$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.airlines WHERE id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1' AND owner_player_id='b4524f20-b24f-4225-b475-5db2042f7bf7' AND world_id=1) THEN RAISE EXCEPTION 'AIR002 intended owner not found'; END IF;
END $guard$;
CREATE TABLE airlinerra_game.private_factory_credit_v1 (
 airline_id uuid PRIMARY KEY, player_id uuid NOT NULL, expires_at timestamptz NOT NULL
);
ALTER TABLE airlinerra_game.private_factory_credit_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.private_factory_credit_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE airlinerra_game.private_factory_credit_contracts_v1 (
 order_id uuid PRIMARY KEY REFERENCES airlinerra_game.aircraft_acquisition_orders_v1(order_id) ON DELETE RESTRICT,
 airline_id uuid NOT NULL REFERENCES airlinerra_game.airlines(id) ON DELETE RESTRICT,
 player_id uuid NOT NULL,
 offer_id uuid NOT NULL REFERENCES airlinerra_game.aircraft_acquisition_offers_v1(offer_id) ON DELETE RESTRICT,
 aircraft_inventory_id uuid NOT NULL UNIQUE REFERENCES airlinerra_game.airline_aircraft_inventory(id) ON DELETE RESTRICT,
 request_id uuid NOT NULL,
 price_cents bigint NOT NULL CHECK(price_cents BETWEEN 10000 AND 99999999999999),
 down_payment_cents bigint NOT NULL CHECK(down_payment_cents>=10000),
 principal_cents bigint NOT NULL CHECK(principal_cents>0),
 outstanding_cents bigint NOT NULL CHECK(outstanding_cents BETWEEN 0 AND principal_cents),
 months integer NOT NULL CHECK(months IN(12,24,36,60,120)),
 annual_interest_bps integer NOT NULL DEFAULT 500 CHECK(annual_interest_bps=500),
 monthly_payment_cents bigint NOT NULL CHECK(monthly_payment_cents>0),
 total_interest_cents bigint NOT NULL CHECK(total_interest_cents>=0),
 schedule jsonb NOT NULL CHECK(jsonb_typeof(schedule)='array' AND jsonb_array_length(schedule)=months),
 status text NOT NULL DEFAULT 'awaiting_delivery' CHECK(status IN('awaiting_delivery','active','arrears','paid_off','paid_off_early')),
 delivery_game_date date,
 first_due_at timestamptz,
 next_due_at timestamptz,
 paid_months integer NOT NULL DEFAULT 0 CHECK(paid_months BETWEEN 0 AND months),
 paid_interest_cents bigint NOT NULL DEFAULT 0 CHECK(paid_interest_cents BETWEEN 0 AND total_interest_cents),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(airline_id,request_id),
 UNIQUE(airline_id), -- one aircraft pilot, not a general credit facility
 CHECK(down_payment_cents+principal_cents=price_cents),
 CHECK((status='awaiting_delivery' AND outstanding_cents=principal_cents AND paid_months=0 AND paid_interest_cents=0 AND delivery_game_date IS NULL AND first_due_at IS NULL AND next_due_at IS NULL)
 OR (status IN('active','arrears') AND outstanding_cents>0 AND paid_months<months AND delivery_game_date IS NOT NULL AND first_due_at IS NOT NULL AND next_due_at IS NOT NULL)
 OR (status='paid_off' AND outstanding_cents=0 AND paid_months=months AND paid_interest_cents=total_interest_cents AND delivery_game_date IS NOT NULL AND first_due_at IS NOT NULL AND next_due_at IS NULL)
 OR (status='paid_off_early' AND outstanding_cents=0 AND paid_months<months AND delivery_game_date IS NOT NULL AND first_due_at IS NOT NULL AND next_due_at IS NULL))
);
ALTER TABLE airlinerra_game.private_factory_credit_contracts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.private_factory_credit_contracts_v1 FROM PUBLIC,anon,authenticated,service_role;

-- Exact integer arithmetic, equivalent to the local UI quote. No floating-point powers.
CREATE FUNCTION airlinerra_game.factory_credit_quote_v1(p_price_cents bigint,p_months integer)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
DECLARE down_c bigint; principal bigint; balance bigint; monthly bigint; interest bigint; paid bigint; repaid bigint;
 a numeric:=1; b numeric:=1; n numeric; d numeric; total_interest bigint:=0; schedule jsonb:='[]';
BEGIN
 IF p_price_cents IS NULL OR p_price_cents NOT BETWEEN 10000 AND 99999999999999 OR p_months IS NULL OR p_months NOT IN(12,24,36,60,120) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_FACTORY_CREDIT_TERMS';
 END IF;
 down_c:=div(p_price_cents::numeric+2,5)::bigint; principal:=p_price_cents-down_c; balance:=principal;
 FOR i IN 1..p_months LOOP a:=a*241;b:=b*240; END LOOP;
 n:=principal*a;d:=240*(a-b);monthly:=div(2*n+d,2*d)::bigint;
 FOR i IN 1..p_months LOOP
  interest:=(balance+120)/240;
  paid:=CASE WHEN i=p_months THEN balance+interest ELSE monthly END;
  repaid:=paid-interest;
  IF repaid<=0 OR repaid>balance OR (i<p_months AND repaid=balance) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_FACTORY_CREDIT_TERMS'; END IF;
  balance:=balance-repaid; total_interest:=total_interest+interest;
  schedule:=schedule||jsonb_build_array(jsonb_build_object('month',i,'paymentCents',paid,'interestCents',interest,'principalCents',repaid,'balanceCents',balance));
 END LOOP;
 RETURN jsonb_build_object('months',p_months,'annualInterestPercent',5,'priceCents',p_price_cents,'downPaymentCents',down_c,'principalCents',principal,'monthlyPaymentCents',monthly,'finalPaymentCents',paid,'totalInterestCents',total_interest,'totalRepaymentCents',principal+total_interest,'totalCostCents',p_price_cents+total_interest,'schedule',schedule);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.factory_credit_quote_v1(bigint,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION airlinerra_game.assert_private_factory_credit_owner_v1(
 p_player_id uuid,p_airline_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER
SET search_path TO pg_catalog,airlinerra_game AS $fn$
BEGIN
 IF p_player_id IS NULL OR p_airline_id IS NULL OR NOT EXISTS (
 SELECT 1 FROM airlinerra_game.airlines a
 JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id AND w.player_id=a.owner_player_id
 JOIN airlinerra_game.private_factory_credit_v1 t ON t.airline_id=a.id AND t.player_id=a.owner_player_id
 JOIN public.airlinerra_game_worlds g ON g.id=a.world_id
 WHERE a.id=p_airline_id AND a.owner_player_id=p_player_id AND a.world_id=1
 AND a.id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1'::uuid
 AND w.state='active' AND g.state='active' AND t.expires_at>clock_timestamp()
 ) THEN
 RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_CREDIT_NOT_AUTHORIZED';
 END IF;
END;
$fn$;
REVOKE ALL ON FUNCTION airlinerra_game.assert_private_factory_credit_owner_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION airlinerra_game.order_private_factory_credit_v1(p_player_id uuid, p_airline_id uuid, p_offer_id uuid, p_request_id uuid,p_months integer,p_expected_price_cents bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'airlinerra_game', 'airlinerra', 'pg_catalog'
AS $function$
DECLARE p_registration text; previous record; model record; 
 maker record; stock record; receipt jsonb; credit_offer record; quote jsonb; down_usd numeric; internal_request_id uuid:=gen_random_uuid(); balance numeric; fleet_id uuid; new_order_id uuid; company record;
 chosen_due timestamptz; factory_day date; slots_used int; using_stock boolean;
BEGIN
 PERFORM airlinerra_game.assert_private_factory_credit_owner_v1(p_player_id,p_airline_id);
 IF p_request_id IS NULL OR p_offer_id IS NULL OR p_months IS NULL OR p_months NOT IN(12,24,36,60,120) OR p_expected_price_cents IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_FACTORY_CREDIT_REQUEST'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.airlinerra_game_worlds WHERE id=1 AND state='active') THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AIRCRAFT_MARKET_NOT_OPEN';
 END IF;
 SELECT o.configuration_id,o.offer_status,o.pricing_basis,o.transaction_type,
 m.manufacturer_name,m.configuration_review_status,m.production_status,m.production_start_year,m.production_end_year,
 m.model_catalog_status,m.civilian_service_status
 INTO model FROM airlinerra_game.aircraft_acquisition_offers_v1 o
 JOIN airlinerra.aircraft_catalog_configuration_inventory m
 ON m.configuration_id=o.configuration_id
 WHERE o.offer_id=p_offer_id AND o.world_id=1 FOR SHARE OF o;
 PERFORM pg_advisory_xact_lock(724019,1);
 -- Separate client idempotency namespace. Legacy purchase/lease order IDs are server-generated here.
 SELECT c.*,o.registration,o.delivery_due_at,o.order_status,r.source_kind INTO previous
 FROM airlinerra_game.private_factory_credit_contracts_v1 c
 JOIN airlinerra_game.aircraft_acquisition_orders_v1 o USING(order_id)
 JOIN airlinerra_game.factory_delivery_reservations_v1 r USING(order_id)
 WHERE c.airline_id=p_airline_id AND c.request_id=p_request_id;
 IF FOUND THEN
  IF previous.offer_id IS DISTINCT FROM p_offer_id OR previous.months IS DISTINCT FROM p_months
    OR previous.price_cents IS DISTINCT FROM p_expected_price_cents OR previous.player_id IS DISTINCT FROM p_player_id THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ACQUISITION_IDEMPOTENCY_KEY_REUSED';
  END IF;
  RETURN jsonb_build_object('orderId',previous.order_id,'aircraftInventoryId',previous.aircraft_inventory_id,'registration',previous.registration,'transactionType','credit','paidUpfrontUsd',previous.down_payment_cents/100.0,'principalCents',previous.principal_cents,'monthlyPaymentCents',previous.monthly_payment_cents,'contractMonths',previous.months,'deliveryDueAt',previous.delivery_due_at,'deliverySource',previous.source_kind,'deliveryStatus',previous.order_status,'replayed',true,'canActivateFlight',false,'canScheduleFlight',false);
 END IF;
 IF model.configuration_id IS NULL OR model.offer_status IS DISTINCT FROM 'published'
  OR model.pricing_basis IS DISTINCT FROM 'AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2'
  OR model.production_status IS DISTINCT FROM 'in_production'
  OR model.model_catalog_status IS DISTINCT FROM 'service_verified'
  OR model.configuration_review_status IS DISTINCT FROM 'verified'
  OR model.civilian_service_status IS DISTINCT FROM 'active'
  OR model.production_start_year IS NULL OR model.production_start_year>extract(year from now())::int
  OR (model.production_end_year IS NOT NULL
  AND model.production_end_year<extract(year from now())::int) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='NEW_AIRCRAFT_MODEL_NOT_ELIGIBLE';
 END IF;
 IF model.transaction_type IS DISTINCT FROM 'purchase' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_CREDIT_PURCHASE_OFFER_REQUIRED'; END IF;
 IF EXISTS(SELECT 1 FROM airlinerra.aircraft_expansion_group3 WHERE configuration_id=model.configuration_id) THEN RAISE EXCEPTION 'GROUP3_AIRCRAFT_NOT_RELEASED_FOR_FLEET'; END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.private_factory_credit_contracts_v1 c WHERE c.airline_id=p_airline_id) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_CREDIT_TEST_LIMIT_REACHED'; END IF;
 SELECT candidate INTO p_registration FROM (
 SELECT n, 'YU-'||chr(65+n/676)||chr(65+(n/26)%26)||chr(65+n%26) AS candidate
 FROM generate_series(0,17575) n
 ) candidates
 WHERE NOT EXISTS (SELECT 1 FROM airlinerra_game.airline_aircraft_inventory i WHERE upper(i.registration)=candidate)
 AND NOT EXISTS (SELECT 1 FROM airlinerra_game.used_aircraft_auction_lots_v1 l WHERE l.status='bidding' AND upper(l.highest_registration)=candidate)
 ORDER BY n LIMIT 1;
 IF p_registration IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AIRCRAFT_REGISTRATION_EXHAUSTED'; END IF;
 IF EXISTS (SELECT 1 FROM airlinerra_game.used_aircraft_auction_lots_v1 l
  WHERE l.status='bidding' AND upper(l.highest_registration)=upper(btrim(p_registration))) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AIRCRAFT_REGISTRATION_ALREADY_TAKEN';
 END IF;
 -- Serialise the manufacturer-wide production queue, and then the
 -- configuration's limited stocked aircraft. Credit writes only its own
 -- down payment, owned inventory, reservation and contract.
 -- Both actions stay inside a SINGLE PostgreSQL transaction.
 SELECT * INTO maker FROM airlinerra_game.factory_manufacturer_capacity_v1
 WHERE world_id=1 AND manufacturer_name=model.manufacturer_name FOR UPDATE;
 IF NOT FOUND THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='FACTORY_CAPACITY_UNAVAILABLE';
 END IF;
 SELECT * INTO stock FROM airlinerra_game.factory_model_stock_v1
 WHERE world_id=1 AND configuration_id=model.configuration_id FOR UPDATE;
 IF NOT FOUND THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='FACTORY_STOCK_UNAVAILABLE';
 END IF;
 SELECT * INTO credit_offer FROM airlinerra_game.aircraft_acquisition_offers_v1 WHERE offer_id=p_offer_id FOR SHARE;
 IF credit_offer.upfront_price_usd IS NULL OR credit_offer.recurring_monthly_usd IS DISTINCT FROM 0 OR credit_offer.contract_months IS NOT NULL THEN RAISE EXCEPTION 'INVALID_FACTORY_CREDIT_TERMS'; END IF;
 IF (credit_offer.upfront_price_usd*100)::bigint IS DISTINCT FROM p_expected_price_cents THEN RAISE EXCEPTION 'FACTORY_CREDIT_PRICE_CHANGED'; END IF;
 quote:=airlinerra_game.factory_credit_quote_v1(p_expected_price_cents,p_months);
 down_usd:=(quote->>'downPaymentCents')::bigint/100.0;
 -- Existing acquisition orders have a $100 minimum upfront constraint.
 IF down_usd<100 THEN RAISE EXCEPTION 'INVALID_FACTORY_CREDIT_TERMS'; END IF;
 SELECT * INTO company FROM airlinerra_game.airlines WHERE id=p_airline_id AND owner_player_id=p_player_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_CREDIT_NOT_AUTHORIZED'; END IF;
 PERFORM airlinerra_game.assert_private_factory_credit_owner_v1(p_player_id,p_airline_id);
 UPDATE airlinerra_game.airlines SET cash_usd=cash_usd-down_usd WHERE id=p_airline_id AND cash_usd>=down_usd RETURNING cash_usd INTO balance;
 IF NOT FOUND THEN RAISE EXCEPTION 'INSUFFICIENT_AIRLINE_CASH'; END IF;
 INSERT INTO airlinerra_game.airline_aircraft_inventory(airline_id,configuration_id,registration,ownership_type,fleet_status)
 VALUES(p_airline_id,model.configuration_id,p_registration,'owned','stored') RETURNING id INTO fleet_id;
 -- Cash ledger is cash-only. Financed principal is recorded as a liability, never artificial income.
 INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES(p_airline_id,'AIRCRAFT_PURCHASE',-down_usd);
 INSERT INTO airlinerra_game.aircraft_acquisition_orders_v1(world_id,airline_id,player_id,request_id,offer_id,aircraft_inventory_id,registration,configuration_id,transaction_type,paid_upfront_usd,recurring_monthly_usd,contract_months,delivery_home_airport_key,delivery_due_at)
 VALUES(1,p_airline_id,p_player_id,internal_request_id,p_offer_id,fleet_id,p_registration,model.configuration_id,'purchase',down_usd,0,NULL,company.home_airport_key,now()+make_interval(days=>credit_offer.delivery_days)) RETURNING order_id INTO new_order_id;
 receipt:=jsonb_build_object('orderId',new_order_id,'aircraftInventoryId',fleet_id,'registration',p_registration,'transactionType','credit','paidUpfrontUsd',down_usd,'principalCents',(quote->>'principalCents')::bigint,'monthlyPaymentCents',(quote->>'monthlyPaymentCents')::bigint,'contractMonths',p_months,'remainingCashUsd',balance,'deliveryStatus','awaiting_delivery','fleetStatus','stored','replayed',false,'canActivateFlight',false,'canScheduleFlight',false);
 using_stock:=stock.stocked_units>0;
 IF using_stock THEN
  UPDATE airlinerra_game.factory_model_stock_v1
  SET stocked_units=stocked_units-1,updated_at=now()
  WHERE world_id=1 AND configuration_id=model.configuration_id
   AND stocked_units>0;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0001',
   MESSAGE='FACTORY_STOCK_CHANGED'; END IF;
  chosen_due:=clock_timestamp()+make_interval(days=>stock.stock_delivery_days);
  factory_day:=NULL;
 ELSE
  factory_day:=greatest(coalesce(maker.next_factory_day,current_date+14),
   current_date+14);
  slots_used:=CASE WHEN maker.next_factory_day=factory_day
   THEN maker.scheduled_on_next_day ELSE 0 END;
  IF slots_used>=maker.aircraft_per_day THEN
   factory_day:=factory_day+1;
   slots_used:=0;
  END IF;
  UPDATE airlinerra_game.factory_manufacturer_capacity_v1
  SET next_factory_day=factory_day,
   scheduled_on_next_day=slots_used+1,updated_at=now()
  WHERE world_id=1 AND manufacturer_name=model.manufacturer_name;
  chosen_due:=(factory_day::timestamp AT TIME ZONE 'UTC')+interval '1 day';
 END IF;
 UPDATE airlinerra_game.aircraft_acquisition_orders_v1
 SET delivery_due_at=chosen_due
 WHERE order_id=(receipt->>'orderId')::uuid
  AND airline_id=p_airline_id AND request_id=internal_request_id;
 IF NOT FOUND THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='FACTORY_ORDER_NOT_RECORDED';
 END IF;
 INSERT INTO airlinerra_game.factory_delivery_reservations_v1
  (order_id,world_id,configuration_id,manufacturer_name,source_kind,
   booked_factory_day,delivery_due_at)
 VALUES((receipt->>'orderId')::uuid,1,model.configuration_id,
   model.manufacturer_name,CASE WHEN using_stock THEN 'stock'
   ELSE 'factory_queue' END,factory_day,chosen_due);
 INSERT INTO airlinerra_game.private_factory_credit_contracts_v1(order_id,offer_id,airline_id,player_id,aircraft_inventory_id,request_id,price_cents,down_payment_cents,principal_cents,outstanding_cents,months,monthly_payment_cents,total_interest_cents,schedule)
 VALUES(new_order_id,p_offer_id,p_airline_id,p_player_id,fleet_id,p_request_id,p_expected_price_cents,(quote->>'downPaymentCents')::bigint,(quote->>'principalCents')::bigint,(quote->>'principalCents')::bigint,p_months,(quote->>'monthlyPaymentCents')::bigint,(quote->>'totalInterestCents')::bigint,quote->'schedule');
 RETURN receipt||jsonb_build_object(
  'deliveryDueAt',chosen_due,'deliverySource',
   CASE WHEN using_stock THEN 'stock' ELSE 'factory_queue' END,
  'manufacturerDailyCapacity',maker.aircraft_per_day);
END;
$function$;

REVOKE ALL ON FUNCTION airlinerra_game.order_private_factory_credit_v1(uuid,uuid,uuid,uuid,integer,bigint) FROM PUBLIC, anon, authenticated, service_role;

-- Prevent the normal purchase worker from delivering or releasing this pilot before
-- the verified-delivery loan activation and repayment lifecycle are implemented.
CREATE FUNCTION airlinerra_game.hold_private_credit_delivery_v1() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
BEGIN
 IF EXISTS(SELECT 1 FROM airlinerra_game.private_factory_credit_contracts_v1 c WHERE c.order_id=OLD.order_id) THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_CREDIT_DELIVERY_TEST_HOLD';
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.hold_private_credit_delivery_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER air002_private_credit_delivery_hold BEFORE UPDATE OF order_status ON airlinerra_game.aircraft_acquisition_orders_v1 FOR EACH ROW WHEN(OLD.order_status IS DISTINCT FROM NEW.order_status AND OLD.airline_id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1'::uuid) EXECUTE FUNCTION airlinerra_game.hold_private_credit_delivery_v1();
CREATE FUNCTION airlinerra_game.hold_private_credit_fleet_v1() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
BEGIN
 IF EXISTS(SELECT 1 FROM airlinerra_game.private_factory_credit_contracts_v1 c WHERE c.aircraft_inventory_id=OLD.id) THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_CREDIT_FLEET_TEST_HOLD';
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.hold_private_credit_fleet_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER air002_private_credit_fleet_hold BEFORE UPDATE OF fleet_status,ownership_type,airline_id ON airlinerra_game.airline_aircraft_inventory FOR EACH ROW WHEN(OLD.airline_id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1'::uuid AND (OLD.fleet_status IS DISTINCT FROM NEW.fleet_status OR OLD.ownership_type IS DISTINCT FROM NEW.ownership_type OR OLD.airline_id IS DISTINCT FROM NEW.airline_id)) EXECUTE FUNCTION airlinerra_game.hold_private_credit_fleet_v1();
