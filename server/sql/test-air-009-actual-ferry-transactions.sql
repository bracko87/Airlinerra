-- Actual schema, local only. Requires AIR008 installed against the supplied
-- full schema, with reference rows for ATR 72-600 (28), A350-900 (25),
-- TLS/FRA/BEG, true fuel models, tariffs and simplified noise rules.
-- A disposable test key and clock shim exist only in this rolled-back
-- transaction. Never run on hosted Supabase or a populated player DB.
\set ON_ERROR_STOP on
BEGIN;
DO $guard$ BEGIN
 IF current_database()<>'airlinerra_world1_local' OR current_user<>'postgres'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR EXISTS(SELECT 1 FROM airlinerra_game.aircraft_acquisition_orders_v1)
 OR EXISTS(SELECT 1 FROM airlinerra_game.used_aircraft_auction_lots_v1)
 OR EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1)
 OR EXISTS(SELECT 1 FROM airlinerra_game.holding_world_clock_v1)
 OR EXISTS(SELECT 1 FROM vault.decrypted_secrets)
 THEN RAISE EXCEPTION 'Isolated empty local database required';END IF;
END $guard$;
INSERT INTO airlinerra_game.holding_world_clock_v1(world_id) VALUES(1);
SELECT airlinerra_game.section9_configure_clock_producer_v1(1::smallint,(clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date,'AIR009 disposable clock fixture');
SELECT airlinerra_game.section9_enable_clock_producer_v1(1::smallint,'AIR009 disposable clock fixture');
SELECT airlinerra_game.section9_accept_scheduled_game_tick_v1(1::smallint,(clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date,'horizon-world1-day-'||(clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date::text,
 encode(extensions.hmac(convert_to('AIR009 disposable signed clock fixture','UTF8'),convert_to(repeat('local-clock-test-',5),'UTF8'),'sha256'),'hex'));
DO $clock$ BEGIN
 IF airlinerra_game.section9_verified_berlin_game_hour_v1()->>'status' IS DISTINCT FROM 'verified_berlin_realtime_hour'
 THEN RAISE EXCEPTION 'Native clock verification failed';END IF;
END $clock$;
INSERT INTO airlinerra_game.section9_activation_release_policy_v1(world_id,release_state,release_reference,approved_by,enabled_at) VALUES(1,'enabled','AIR009 LOCAL TEST ONLY','AIR009 local regression',clock_timestamp());
INSERT INTO airlinerra_game.section9_trusted_execution_release_policy_v1(world_id,release_state,release_reference,approved_by,reviewed_at,enabled_at) VALUES(1,'enabled','AIR009 LOCAL TEST ONLY','AIR009 local regression',clock_timestamp(),clock_timestamp());
INSERT INTO airlinerra_game.section9_flight_finance_posting_release_v1(world_id,release_state,approved_at,approval_reference) VALUES(1,'approved',clock_timestamp(),'AIR009 LOCAL TEST ONLY');
INSERT INTO airlinerra_game.section9_fuel_and_settlement_release_policy_v1(world_id,release_state,review_reference,approved_by,approved_at,enabled_at,execution_producer_evidence,fuel_writer_evidence,settlement_writer_evidence) VALUES(1,'enabled','AIR009 LOCAL TEST ONLY','AIR009 local regression',clock_timestamp(),clock_timestamp(),'AIR009 DEMO EVIDENCE ONLY','AIR009 DEMO EVIDENCE ONLY','AIR009 DEMO EVIDENCE ONLY');
INSERT INTO vault.decrypted_secrets VALUES('airlinerra_operated_flight_auto_signing_v1',repeat('AIR009-local-test-key-',5));
CREATE TEMP TABLE air009_clock(t timestamptz NOT NULL);
INSERT INTO air009_clock VALUES((((clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date-1)::timestamp+interval '9 hours') AT TIME ZONE 'Europe/Berlin');
-- Only the isolated, rolled-back regression replaces the clock read.
CREATE OR REPLACE FUNCTION airlinerra_game.section9_verified_berlin_game_hour_v1() RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $$ BEGIN
 RETURN (SELECT jsonb_build_object('authoritativeGameHourAvailable',true,'gameHourUtc',t) FROM pg_temp.air009_clock);
END $$;
CREATE OR REPLACE FUNCTION airlinerra_game.section9_verified_world_instant_v1() RETURNS timestamptz
LANGUAGE plpgsql SET search_path=pg_catalog AS $$ BEGIN RETURN (SELECT t FROM pg_temp.air009_clock); END $$;
INSERT INTO auth.users(id) VALUES('00000000-0000-4000-8000-000000000008');
INSERT INTO airlinerra_game.world_memberships(world_id,player_id,state) VALUES(1,'00000000-0000-4000-8000-000000000008','active');
INSERT INTO airlinerra_game.airlines(id,world_id,owner_player_id,name,home_airport_key,cash_usd) VALUES('00000000-0000-4000-8000-000000000009',1,'00000000-0000-4000-8000-000000000008','AIR009 local regression','OURAIRPORTS:4610',1000000000);
INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES('00000000-0000-4000-8000-000000000009','ADJUSTMENT',1000000000);
DO $test$
DECLARE p uuid:='00000000-0000-4000-8000-000000000008'; a uuid:='00000000-0000-4000-8000-000000000009'; offer uuid; oid uuid; fid uuid; r jsonb; q jsonb; cycle jsonb; l record; b numeric; total numeric:=0; legs int:=0;
BEGIN
 SELECT offer_id INTO STRICT offer FROM airlinerra_game.aircraft_acquisition_offers_v1 WHERE configuration_id=25 AND transaction_type='purchase';
 r:=airlinerra_game.order_new_factory_aircraft_auto_v3(p,a,offer,gen_random_uuid());
 oid:=(r->>'orderId')::uuid; fid:=(r->>'aircraftInventoryId')::uuid;
 SELECT cash_usd INTO b FROM airlinerra_game.airlines WHERE id=a;
 -- Factory availability fixture represents the already-ready order. No real data changed.
 UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET available_for_transfer_at=(SELECT t FROM pg_temp.air009_clock),status='quoted' WHERE order_id=oid;
 q:=airlinerra_game.quote_acquisition_transfer_route_v1(25,1::smallint,'OURAIRPORTS:4070','OURAIRPORTS:4610');
 IF q->>'status' IS DISTINCT FROM 'direct_transfer_quote' THEN RAISE EXCEPTION 'A350 reference route not available: %',q; END IF;
 RAISE NOTICE 'QUOTE % total %',q->>'status',q->>'directOperatingCostUsd';
 cycle:=airlinerra_game.run_local_world1_acquisition_cycle_v1();
 RAISE NOTICE 'AUTOMATIC RESERVATION CYCLE %',cycle;
 IF cycle->>'status' IS DISTINCT FROM 'cycle_checked' OR EXISTS(SELECT 1 FROM jsonb_each(cycle->'results') t WHERE t.value->>'status'='stage_failed') THEN RAISE EXCEPTION 'Automatic cycle failed: %',cycle;END IF;
 SELECT value INTO r FROM jsonb_array_elements(cycle#>'{results,ferry,execution,results}') WHERE value->>'orderId'=oid::text;
 RAISE NOTICE 'RESERVE %',r;
 IF r->>'status' IS DISTINCT FROM 'ferry_reserved' THEN RAISE EXCEPTION 'reserve failed %',r; END IF;
 IF (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a)<>b THEN RAISE EXCEPTION 'Reservation charged prematurely'; END IF;
 r:=airlinerra_game.reserve_acquisition_ferry_v1(oid);
 IF r->>'status' IS DISTINCT FROM 'already_reserved' THEN RAISE EXCEPTION 'Reservation replay failed: %',r; END IF;
 FOR l IN SELECT * FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE order_id=oid ORDER BY leg_number LOOP
  UPDATE airlinerra_game.acquisition_ferry_release_v1 SET enabled=false WHERE world_id=1;
  r:=airlinerra_game.advance_acquisition_ferry_leg_v1(l.id);
  IF r->>'status' IS DISTINCT FROM 'ferry_not_released' THEN RAISE EXCEPTION 'Disabled departure gate failed: %',r; END IF;
  UPDATE airlinerra_game.acquisition_ferry_release_v1 SET enabled=true WHERE world_id=1;
  cycle:=airlinerra_game.run_local_world1_acquisition_cycle_v1();
  IF cycle->>'status' IS DISTINCT FROM 'cycle_checked' OR EXISTS(SELECT 1 FROM jsonb_each(cycle->'results') t WHERE t.value->>'status'='stage_failed') THEN RAISE EXCEPTION 'Automatic departure cycle failed: %',cycle;END IF;
  SELECT value INTO r FROM jsonb_array_elements(cycle#>'{results,ferry,execution,results}') WHERE value->>'legId'=l.id::text;
  RAISE NOTICE 'AUTOMATIC DEPART %: %',l.leg_number,r;
  IF r->>'status' IS DISTINCT FROM 'ferry_departed' THEN RAISE EXCEPTION 'departure failed %',r;END IF;
  total:=total+l.cost_usd; legs:=legs+1;
  IF (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a)<>b-total THEN RAISE EXCEPTION 'departure debit mismatch';END IF;
  r:=airlinerra_game.advance_acquisition_ferry_leg_v1(l.id);
  IF r->>'status'<>'ferry_in_flight' THEN RAISE EXCEPTION 'premature arrival %',r;END IF;
  UPDATE pg_temp.air009_clock SET t=(SELECT arrival_utc FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE id=l.id);
  -- Arrival recovery must continue even with new departures paused.
  UPDATE airlinerra_game.acquisition_ferry_release_v1 SET enabled=false WHERE world_id=1;
  cycle:=airlinerra_game.run_local_world1_acquisition_cycle_v1();
  IF cycle->>'status' IS DISTINCT FROM 'cycle_checked' OR EXISTS(SELECT 1 FROM jsonb_each(cycle->'results') t WHERE t.value->>'status'='stage_failed') THEN RAISE EXCEPTION 'Automatic arrival cycle failed: %',cycle;END IF;
  SELECT value INTO r FROM jsonb_array_elements(cycle#>'{results,ferry,execution,results}') WHERE value->>'legId'=l.id::text;
  UPDATE airlinerra_game.acquisition_ferry_release_v1 SET enabled=true WHERE world_id=1;
  RAISE NOTICE 'AUTOMATIC ARRIVE %: %',l.leg_number,r;
  IF r->>'status' IS DISTINCT FROM 'ferry_arrived' THEN RAISE EXCEPTION 'arrival failed %',r;END IF;
  r:=airlinerra_game.advance_acquisition_ferry_leg_v1(l.id);
  IF r->>'status'<>'already_arrived' THEN RAISE EXCEPTION 'arrival replay %',r; END IF;
  UPDATE pg_temp.air009_clock SET t=t+interval '45 minutes';
 END LOOP;
 IF (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a)<>b-total OR (SELECT sum(amount_usd) FROM airlinerra_game.airline_ledger WHERE airline_id=a)<>b-total THEN RAISE EXCEPTION 'ledger mismatch';END IF;
 IF NOT airlinerra_game.acquisition_ferry_delivery_verified_v1(oid) THEN RAISE EXCEPTION 'final delivery not verified';END IF;
 IF (SELECT count(*) FROM airlinerra_game.section9_operated_flight_movements_v1 WHERE aircraft_inventory_id=fid)<>legs*2 THEN RAISE EXCEPTION 'movement count mismatch';END IF;
 IF (SELECT count(*) FROM airlinerra_game.section9_game_flight_fuel_departure_receipts_v1 WHERE aircraft_inventory_id=fid)<>legs OR (SELECT count(*) FROM airlinerra_game.section9_game_flight_fuel_arrival_receipts_v1 WHERE aircraft_inventory_id=fid)<>legs THEN RAISE EXCEPTION 'fuel receipt missing';END IF;
 IF (SELECT tracked_flight_cycles FROM airlinerra_game.aircraft_maintenance_state_v1 WHERE aircraft_inventory_id=fid)<>legs THEN RAISE EXCEPTION 'maintenance cycles mismatch';END IF;
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_aircraft_current_position_v1 WHERE aircraft_inventory_id=fid AND airport_key='OURAIRPORTS:4610' AND location_status='grounded') THEN RAISE EXCEPTION 'final position missing';END IF;
 IF total IS DISTINCT FROM (q->>'directOperatingCostUsd')::numeric OR
  (SELECT count(*) FROM airlinerra_game.aircraft_delivery_inspections_v1 WHERE order_id=oid AND aircraft_inventory_id=fid)<>1
 THEN RAISE EXCEPTION 'Final delivery cost/inspection mismatch'; END IF;
 RAISE NOTICE 'PASS: actual schema % ferry legs, total %, signed movements, exact cash and ledger, fuel custody, maintenance hours/cycles and final destination',legs,total;

 -- Actual ATR reference allows a multi-leg route but requires the noise
 -- certificate that is absent for configuration 28. No fictional clearance.
 SELECT offer_id INTO STRICT offer FROM airlinerra_game.aircraft_acquisition_offers_v1 WHERE configuration_id=28 AND transaction_type='purchase';
 r:=airlinerra_game.order_new_factory_aircraft_auto_v3(p,a,offer,gen_random_uuid());
 oid:=(r->>'orderId')::uuid; fid:=(r->>'aircraftInventoryId')::uuid;
 SELECT cash_usd INTO b FROM airlinerra_game.airlines WHERE id=a;
 UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET available_for_transfer_at=(SELECT t FROM pg_temp.air009_clock),status='quoted' WHERE order_id=oid;
 q:=airlinerra_game.quote_acquisition_transfer_route_v1(28,1::smallint,'OURAIRPORTS:4070','OURAIRPORTS:4610');
 IF q->>'status' IS DISTINCT FROM 'multileg_transfer_quote' OR jsonb_array_length(q->'legs')<>2 THEN RAISE EXCEPTION 'ATR multileg route not available'; END IF;
 r:=airlinerra_game.reserve_acquisition_ferry_v1(oid);
 IF r->>'status' IS DISTINCT FROM 'ferry_reserved' THEN RAISE EXCEPTION 'ATR reservation failed: %',r; END IF;
 SELECT * INTO STRICT l FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE order_id=oid AND leg_number=1;
 r:=airlinerra_game.advance_acquisition_ferry_leg_v1(l.id);
 IF r->>'status' IS DISTINCT FROM 'ferry_airport_restrictions_blocked'
 OR EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 WHERE aircraft_inventory_id=fid)
 OR (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a)<>b
 OR (SELECT sum(amount_usd) FROM airlinerra_game.airline_ledger WHERE airline_id=a)<>b
 THEN RAISE EXCEPTION 'Unverified ATR departure not safely blocked: %',r;END IF;
 RAISE NOTICE 'PASS: actual ATR two-leg quote %, missing noise certification blocks departure with no additional debit',q->>'directOperatingCostUsd';
END $test$;
ROLLBACK;
