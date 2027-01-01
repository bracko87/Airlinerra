-- Authorized Panonian acquisition pilot (at most two lease contracts); no authorization rows are inserted here.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
CREATE TABLE IF NOT EXISTS airlinerra_game.private_factory_lease_v1 (
 airline_id uuid PRIMARY KEY,
 player_id uuid NOT NULL,
 expires_at timestamptz NOT NULL
);
ALTER TABLE airlinerra_game.private_factory_lease_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.private_factory_lease_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION airlinerra_game.assert_private_factory_lease_owner_v1(
 p_player_id uuid,p_airline_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER
SET search_path TO pg_catalog,airlinerra_game AS $fn$
BEGIN
 IF p_player_id IS NULL OR p_airline_id IS NULL OR NOT EXISTS (
 SELECT 1 FROM airlinerra_game.airlines a
 JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id AND w.player_id=a.owner_player_id
 JOIN airlinerra_game.private_factory_lease_v1 t ON t.airline_id=a.id AND t.player_id=a.owner_player_id
 JOIN public.airlinerra_game_worlds g ON g.id=a.world_id
 WHERE a.id=p_airline_id AND a.owner_player_id=p_player_id AND a.world_id=1
 AND a.id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1'::uuid
 AND w.state='active' AND g.state='active' AND t.expires_at>clock_timestamp()
 ) THEN
 RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_LEASE_NOT_AUTHORIZED';
 END IF;
END;
$fn$;
REVOKE ALL ON FUNCTION airlinerra_game.assert_private_factory_lease_owner_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE IF NOT EXISTS airlinerra_game.private_factory_lease_contracts_v1 (
 order_id uuid PRIMARY KEY REFERENCES airlinerra_game.aircraft_acquisition_orders_v1(order_id) ON DELETE RESTRICT,
 offer_id uuid NOT NULL,
 airline_id uuid NOT NULL,
 player_id uuid NOT NULL,
 aircraft_inventory_id uuid NOT NULL UNIQUE
);
ALTER TABLE airlinerra_game.private_factory_lease_contracts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.private_factory_lease_contracts_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION airlinerra_game.order_private_factory_lease_v1(p_player_id uuid, p_airline_id uuid, p_offer_id uuid, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'airlinerra_game', 'airlinerra', 'pg_catalog'
AS $function$
DECLARE p_registration text; previous record; model record; open_market boolean;
 maker record; stock record; receipt jsonb; lease_offer record; balance numeric; fleet_id uuid; new_order_id uuid; company record;
 chosen_due timestamptz; factory_day date; slots_used int; using_stock boolean;
BEGIN
 PERFORM airlinerra_game.assert_private_factory_lease_owner_v1(p_player_id,p_airline_id);
 IF p_request_id IS NULL OR p_offer_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_FACTORY_LEASE_REQUEST'; END IF;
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
 IF NOT FOUND OR model.offer_status<>'draft'
  OR model.pricing_basis<>'AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2'
  OR model.production_status<>'in_production'
  OR model.model_catalog_status<>'service_verified'
  OR model.configuration_review_status<>'verified'
  OR model.civilian_service_status<>'active'
  OR model.production_start_year>extract(year from now())::int
  OR (model.production_end_year IS NOT NULL
  AND model.production_end_year<extract(year from now())::int) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='NEW_AIRCRAFT_MODEL_NOT_ELIGIBLE';
 END IF;
 IF model.transaction_type IS DISTINCT FROM 'lease' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_LEASE_ONLY'; END IF;
 IF EXISTS(SELECT 1 FROM airlinerra.aircraft_expansion_group3 WHERE configuration_id=model.configuration_id) THEN RAISE EXCEPTION 'GROUP3_AIRCRAFT_NOT_RELEASED_FOR_FLEET'; END IF;
 PERFORM pg_advisory_xact_lock(724019,1);
 SELECT * INTO previous FROM airlinerra_game.aircraft_acquisition_orders_v1
 WHERE airline_id=p_airline_id AND request_id=p_request_id;
 IF FOUND THEN
 IF previous.offer_id IS DISTINCT FROM p_offer_id THEN
 RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ACQUISITION_IDEMPOTENCY_KEY_REUSED';
 END IF;
 IF previous.transaction_type IS DISTINCT FROM 'lease' THEN RAISE EXCEPTION 'ACQUISITION_IDEMPOTENCY_KEY_REUSED'; END IF;
 RETURN jsonb_build_object('orderId',previous.order_id,'aircraftInventoryId',previous.aircraft_inventory_id,'registration',previous.registration,'transactionType','lease','paidUpfrontUsd',previous.paid_upfront_usd,'recurringMonthlyUsd',previous.recurring_monthly_usd,'contractMonths',previous.contract_months,'deliveryDueAt',previous.delivery_due_at,'deliveryStatus',previous.order_status,'replayed',true,'canActivateFlight',false,'canScheduleFlight',false);
 END IF;
 IF (SELECT count(*) FROM airlinerra_game.private_factory_lease_contracts_v1 c WHERE c.airline_id=p_airline_id)>=2 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_LEASE_TEST_LIMIT_REACHED'; END IF;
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
 -- configuration's limited stocked aircraft. The existing owner-verified
 -- acquisition procedure handles all cash, invoice and registration writes.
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
 SELECT * INTO lease_offer FROM airlinerra_game.aircraft_acquisition_offers_v1 WHERE offer_id=p_offer_id FOR SHARE;
 IF lease_offer.upfront_price_usd IS NULL OR lease_offer.upfront_price_usd<=0 OR lease_offer.recurring_monthly_usd IS NULL OR lease_offer.recurring_monthly_usd<=0 OR lease_offer.contract_months IS NULL OR lease_offer.contract_months NOT BETWEEN 1 AND 240 THEN RAISE EXCEPTION 'INVALID_FACTORY_LEASE_TERMS'; END IF;
 SELECT * INTO company FROM airlinerra_game.airlines WHERE id=p_airline_id AND owner_player_id=p_player_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_LEASE_NOT_AUTHORIZED'; END IF;
 UPDATE airlinerra_game.airlines SET cash_usd=cash_usd-lease_offer.upfront_price_usd WHERE id=p_airline_id AND cash_usd>=lease_offer.upfront_price_usd RETURNING cash_usd INTO balance;
 IF NOT FOUND THEN RAISE EXCEPTION 'INSUFFICIENT_AIRLINE_CASH'; END IF;
 INSERT INTO airlinerra_game.airline_aircraft_inventory(airline_id,configuration_id,registration,ownership_type,fleet_status)
 VALUES(p_airline_id,model.configuration_id,p_registration,'leased','stored') RETURNING id INTO fleet_id;
 INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES(p_airline_id,'AIRCRAFT_LEASE',-lease_offer.upfront_price_usd);
 INSERT INTO airlinerra_game.aircraft_acquisition_orders_v1(world_id,airline_id,player_id,request_id,offer_id,aircraft_inventory_id,registration,configuration_id,transaction_type,paid_upfront_usd,recurring_monthly_usd,contract_months,delivery_home_airport_key,delivery_due_at)
 VALUES(1,p_airline_id,p_player_id,p_request_id,p_offer_id,fleet_id,p_registration,model.configuration_id,'lease',lease_offer.upfront_price_usd,lease_offer.recurring_monthly_usd,lease_offer.contract_months,company.home_airport_key,now()+make_interval(days=>lease_offer.delivery_days)) RETURNING order_id INTO new_order_id;
 receipt:=jsonb_build_object('orderId',new_order_id,'aircraftInventoryId',fleet_id,'registration',p_registration,'transactionType','lease','paidUpfrontUsd',lease_offer.upfront_price_usd,'recurringMonthlyUsd',lease_offer.recurring_monthly_usd,'contractMonths',lease_offer.contract_months,'remainingCashUsd',balance,'deliveryStatus','awaiting_delivery','fleetStatus','stored','replayed',false,'canActivateFlight',false,'canScheduleFlight',false);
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
  AND airline_id=p_airline_id AND request_id=p_request_id;
 IF NOT FOUND THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='FACTORY_ORDER_NOT_RECORDED';
 END IF;
 INSERT INTO airlinerra_game.factory_delivery_reservations_v1
  (order_id,world_id,configuration_id,manufacturer_name,source_kind,
   booked_factory_day,delivery_due_at)
 VALUES((receipt->>'orderId')::uuid,1,model.configuration_id,
   model.manufacturer_name,CASE WHEN using_stock THEN 'stock'
   ELSE 'factory_queue' END,factory_day,chosen_due);
 INSERT INTO airlinerra_game.private_factory_lease_contracts_v1(order_id,offer_id,airline_id,player_id,aircraft_inventory_id)
 VALUES(new_order_id,p_offer_id,p_airline_id,p_player_id,fleet_id);
 RETURN receipt||jsonb_build_object(
  'deliveryDueAt',chosen_due,'deliverySource',
   CASE WHEN using_stock THEN 'stock' ELSE 'factory_queue' END,
  'manufacturerDailyCapacity',maker.aircraft_per_day);
END;
$function$;

REVOKE ALL ON FUNCTION airlinerra_game.order_private_factory_lease_v1(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Only the new private test lease is held at acquisition. No existing purchase path is changed.
CREATE FUNCTION airlinerra_game.hold_private_lease_order_delivery_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 IF EXISTS(SELECT 1 FROM airlinerra_game.private_factory_lease_contracts_v1 c WHERE c.order_id=OLD.order_id) THEN
 RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_LEASE_DELIVERY_TEST_HOLD';
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.hold_private_lease_order_delivery_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER air001_private_lease_delivery_test_hold BEFORE UPDATE OF order_status ON airlinerra_game.aircraft_acquisition_orders_v1 FOR EACH ROW WHEN (OLD.transaction_type='lease' AND OLD.airline_id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1'::uuid AND OLD.order_status IS DISTINCT FROM NEW.order_status) EXECUTE FUNCTION airlinerra_game.hold_private_lease_order_delivery_v1();
CREATE FUNCTION airlinerra_game.hold_private_lease_fleet_release_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 IF EXISTS(SELECT 1 FROM airlinerra_game.private_factory_lease_contracts_v1 c WHERE c.aircraft_inventory_id=OLD.id) THEN
 RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_LEASE_FLEET_TEST_HOLD';
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.hold_private_lease_fleet_release_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER air001_private_lease_fleet_test_hold BEFORE UPDATE OF fleet_status,ownership_type,airline_id ON airlinerra_game.airline_aircraft_inventory FOR EACH ROW WHEN (OLD.ownership_type='leased' AND OLD.airline_id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1'::uuid AND (OLD.fleet_status IS DISTINCT FROM NEW.fleet_status OR OLD.ownership_type IS DISTINCT FROM NEW.ownership_type OR OLD.airline_id IS DISTINCT FROM NEW.airline_id)) EXECUTE FUNCTION airlinerra_game.hold_private_lease_fleet_release_v1();
