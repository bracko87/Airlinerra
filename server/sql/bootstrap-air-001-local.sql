\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database()<>'airlinerra_air001_test' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Wrong database'; END IF; END $$;
BEGIN;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF; IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END $$;
CREATE SCHEMA airlinerra_game;
CREATE SCHEMA airlinerra;
CREATE TABLE public.airlinerra_game_worlds(id smallint PRIMARY KEY,state text,opens_at timestamptz);
CREATE TABLE airlinerra_game.airlines(id uuid PRIMARY KEY,owner_player_id uuid,world_id smallint,home_airport_key text,cash_usd numeric(14,2));
CREATE TABLE airlinerra_game.world_memberships(world_id smallint,player_id uuid,state text,PRIMARY KEY(world_id,player_id));
CREATE TABLE airlinerra_game.aircraft_market_control_v1(world_id smallint PRIMARY KEY,release_state text,lease_enabled boolean);
CREATE TABLE airlinerra.aircraft_catalog_configuration_inventory(configuration_id bigint PRIMARY KEY,manufacturer_name text,configuration_review_status text,production_status text,production_start_year int,production_end_year int,model_catalog_status text,civilian_service_status text);
CREATE TABLE airlinerra.aircraft_expansion_group3(configuration_id bigint PRIMARY KEY);
CREATE TABLE airlinerra_game.aircraft_acquisition_offers_v1(offer_id uuid PRIMARY KEY,world_id smallint,configuration_id bigint,offer_status text,pricing_basis text,transaction_type text,upfront_price_usd numeric(14,2),recurring_monthly_usd numeric(14,2),contract_months int,delivery_days int);
CREATE TABLE airlinerra_game.airline_aircraft_inventory(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),airline_id uuid REFERENCES airlinerra_game.airlines,configuration_id bigint,registration text,ownership_type text,fleet_status text);
CREATE UNIQUE INDEX fixture_registration_unique ON airlinerra_game.airline_aircraft_inventory(upper(registration));
CREATE TABLE airlinerra_game.airline_ledger(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,airline_id uuid,entry_kind text,amount_usd numeric(14,2));
CREATE TABLE airlinerra_game.aircraft_acquisition_orders_v1(order_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),world_id smallint,airline_id uuid,player_id uuid,request_id uuid,offer_id uuid,aircraft_inventory_id uuid REFERENCES airlinerra_game.airline_aircraft_inventory,registration text,configuration_id bigint,transaction_type text,paid_upfront_usd numeric(14,2),recurring_monthly_usd numeric(14,2),contract_months int,delivery_home_airport_key text,delivery_due_at timestamptz,order_status text DEFAULT 'awaiting_delivery',UNIQUE(airline_id,request_id));
CREATE TABLE airlinerra_game.used_aircraft_auction_lots_v1(status text,highest_registration text);
CREATE TABLE airlinerra_game.factory_manufacturer_capacity_v1(world_id smallint,manufacturer_name text,next_factory_day date,scheduled_on_next_day int,aircraft_per_day int,updated_at timestamptz,PRIMARY KEY(world_id,manufacturer_name));
CREATE TABLE airlinerra_game.factory_model_stock_v1(world_id smallint,configuration_id bigint,stocked_units int,stock_delivery_days int,updated_at timestamptz,PRIMARY KEY(world_id,configuration_id));
CREATE TABLE airlinerra_game.factory_delivery_reservations_v1(order_id uuid PRIMARY KEY REFERENCES airlinerra_game.aircraft_acquisition_orders_v1,world_id smallint,configuration_id bigint,manufacturer_name text,source_kind text,booked_factory_day date,delivery_due_at timestamptz);
INSERT INTO public.airlinerra_game_worlds VALUES(1,'active',now()-interval '1 day');
INSERT INTO airlinerra_game.aircraft_market_control_v1 VALUES(1,'disabled',false);
INSERT INTO airlinerra_game.airlines VALUES('9c5c6aff-588f-4d25-abe5-dd91efc2e0d1','00000000-0000-4000-8000-000000000001',1,'BEG',1000000000);
INSERT INTO airlinerra_game.world_memberships VALUES(1,'00000000-0000-4000-8000-000000000001','active');
INSERT INTO airlinerra.aircraft_catalog_configuration_inventory VALUES(1,'ATR','verified','in_production',2010,NULL,'service_verified','active');
INSERT INTO airlinerra_game.aircraft_acquisition_offers_v1 VALUES('00000000-0000-4000-8000-000000000002',1,1,'published','AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2','purchase',20460000,0,NULL,7);
INSERT INTO airlinerra_game.factory_manufacturer_capacity_v1 VALUES(1,'ATR',NULL,0,2,now());
INSERT INTO airlinerra_game.factory_model_stock_v1 VALUES(1,1,2,7,now());
INSERT INTO airlinerra_game.airline_aircraft_inventory(airline_id,configuration_id,registration,ownership_type,fleet_status) VALUES('9c5c6aff-588f-4d25-abe5-dd91efc2e0d1',1,'YU-AAA','owned','stored');
INSERT INTO airlinerra_game.used_aircraft_auction_lots_v1 VALUES('bidding','YU-AAB');
CREATE OR REPLACE FUNCTION airlinerra_game.acquire_offered_aircraft_v1(
 p_player_id uuid,p_airline_id uuid,p_offer_id uuid,p_registration text,p_request_id uuid
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path TO 'airlinerra_game','airlinerra','pg_catalog'
AS $fn$
DECLARE
 company record; offer record; previous record; model record;
 fleet_id uuid; order_id uuid; balance numeric(14,2);
 normalized_registration text;
BEGIN
 IF p_player_id IS NULL OR p_airline_id IS NULL OR p_offer_id IS NULL
   OR p_request_id IS NULL OR p_registration IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_AIRCRAFT_ACQUISITION_INPUT';
 END IF;
 normalized_registration:=upper(btrim(p_registration));
 IF normalized_registration !~ '^[A-Z0-9][A-Z0-9-]{2,18}[A-Z0-9]$' THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_AIRCRAFT_REGISTRATION';
 END IF;
 -- Serialize the airline's funds, order idempotency and fleet creation.
 SELECT a.id,a.owner_player_id,a.world_id,a.home_airport_key,a.cash_usd,w.state
 INTO company FROM airlinerra_game.airlines a
 JOIN airlinerra_game.world_memberships w
  ON w.world_id=a.world_id AND w.player_id=a.owner_player_id
 WHERE a.id=p_airline_id FOR UPDATE OF a;
 IF NOT FOUND OR company.owner_player_id IS DISTINCT FROM p_player_id THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='AIRLINE_NOT_OWNED_BY_VERIFIED_PLAYER';
 END IF;
 IF company.world_id<>1 OR company.state<>'active' THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AIRLINE_WORLD_NOT_ACTIVE_FOR_ACQUISITION';
 END IF;

 SELECT o.* INTO previous FROM airlinerra_game.aircraft_acquisition_orders_v1 o
 WHERE o.airline_id=p_airline_id AND o.request_id=p_request_id;
 IF FOUND THEN
  IF previous.offer_id<>p_offer_id OR previous.registration<>normalized_registration THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ACQUISITION_IDEMPOTENCY_KEY_REUSED';
  END IF;
  RETURN jsonb_build_object(
   'orderId',previous.order_id,'aircraftInventoryId',previous.aircraft_inventory_id,
   'registration',previous.registration,'transactionType',previous.transaction_type,
   'paidUpfrontUsd',previous.paid_upfront_usd::text,
   'recurringMonthlyUsd',previous.recurring_monthly_usd::text,
   'deliveryDueAt',previous.delivery_due_at,'deliveryStatus',previous.order_status,
   'fleetStatus','stored','replayed',true,'canScheduleFlight',false,
   'canActivateFlight',false);
 END IF;

 SELECT * INTO offer FROM airlinerra_game.aircraft_acquisition_offers_v1 o
 WHERE o.offer_id=p_offer_id AND o.world_id=company.world_id
 AND o.offer_status='published'
 FOR SHARE;
 IF NOT FOUND THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AIRCRAFT_OFFER_NOT_AVAILABLE';
 END IF;
 SELECT m.configuration_id,m.model_catalog_status,m.civilian_service_status
 INTO model FROM airlinerra.aircraft_catalog_configuration_inventory m
 WHERE m.configuration_id=offer.configuration_id;
 IF NOT FOUND OR model.model_catalog_status<>'service_verified'
  OR model.civilian_service_status<>'active' THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AIRCRAFT_CONFIGURATION_NOT_RELEASED_FOR_PLAYER_MARKET';
 END IF;
 -- Existing group 3 trigger independently rejects research-only models.
 IF EXISTS(SELECT 1 FROM airlinerra.aircraft_expansion_group3 g
  WHERE g.configuration_id=offer.configuration_id) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='GROUP3_AIRCRAFT_NOT_RELEASED_FOR_FLEET';
 END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.airline_aircraft_inventory i
   WHERE upper(i.registration)=normalized_registration) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AIRCRAFT_REGISTRATION_ALREADY_TAKEN';
 END IF;

 -- One debit and one ledger event, in the same transaction as the fleet order.
 UPDATE airlinerra_game.airlines a
 SET cash_usd=a.cash_usd-offer.upfront_price_usd
 WHERE a.id=p_airline_id AND a.cash_usd>=offer.upfront_price_usd
 RETURNING a.cash_usd INTO balance;
 IF balance IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='INSUFFICIENT_AIRLINE_CASH';
 END IF;
 INSERT INTO airlinerra_game.airline_aircraft_inventory(
  airline_id,configuration_id,registration,ownership_type,fleet_status)
 VALUES(p_airline_id,offer.configuration_id,normalized_registration,
  CASE WHEN offer.transaction_type='purchase' THEN 'owned' ELSE 'leased' END,
  'stored')
 RETURNING id INTO fleet_id;

 INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd)
 VALUES(p_airline_id,
  CASE WHEN offer.transaction_type='purchase' THEN 'AIRCRAFT_PURCHASE' ELSE 'AIRCRAFT_LEASE' END,
  -offer.upfront_price_usd);
 INSERT INTO airlinerra_game.aircraft_acquisition_orders_v1(
  world_id,airline_id,player_id,request_id,offer_id,
  aircraft_inventory_id,registration,configuration_id,transaction_type,
  paid_upfront_usd,recurring_monthly_usd,contract_months,
  delivery_home_airport_key,delivery_due_at)
 VALUES(company.world_id,p_airline_id,p_player_id,p_request_id,p_offer_id,
  fleet_id,normalized_registration,offer.configuration_id,offer.transaction_type,
  offer.upfront_price_usd,offer.recurring_monthly_usd,offer.contract_months,
  company.home_airport_key,now()+make_interval(days=>offer.delivery_days))
 RETURNING aircraft_acquisition_orders_v1.order_id INTO order_id;
 RETURN jsonb_build_object(
  'orderId',order_id,'aircraftInventoryId',fleet_id,
  'registration',normalized_registration,
  'transactionType',offer.transaction_type,
  'paidUpfrontUsd',offer.upfront_price_usd::text,
  'recurringMonthlyUsd',offer.recurring_monthly_usd::text,
  'remainingCashUsd',balance::text,
  'deliveryStatus','awaiting_delivery',
  'fleetStatus','stored','replayed',false,
  'canScheduleFlight',false,'canActivateFlight',false,
  'message','Aircraft acquired and paid for in game. Delivery, airworthiness and flight activation remain separate.');
END;
$fn$;

REVOKE ALL ON FUNCTION airlinerra_game.acquire_offered_aircraft_v1(
 uuid,uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated;

COMMIT;
