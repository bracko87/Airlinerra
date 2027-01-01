-- Actual schema, local only. Requires AIR010 installed against the supplied
-- full schema, with reference rows for ATR 72-600 (28), A350-900 (25),
-- TLS/FRA/BEG, true fuel models, tariffs, crew policy/rates and matched noise rules.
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
SELECT airlinerra_game.section9_configure_clock_producer_v1(1::smallint,(clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date,'AIR010 disposable clock fixture');
SELECT airlinerra_game.section9_enable_clock_producer_v1(1::smallint,'AIR010 disposable clock fixture');
SELECT airlinerra_game.section9_accept_scheduled_game_tick_v1(1::smallint,(clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date,'horizon-world1-day-'||(clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date::text,
 encode(extensions.hmac(convert_to('AIR010 disposable signed clock fixture','UTF8'),convert_to(repeat('local-clock-test-',5),'UTF8'),'sha256'),'hex'));
DO $clock$ BEGIN
 IF airlinerra_game.section9_verified_berlin_game_hour_v1()->>'status' IS DISTINCT FROM 'verified_berlin_realtime_hour'
 THEN RAISE EXCEPTION 'Native clock verification failed';END IF;
END $clock$;
INSERT INTO airlinerra_game.section9_activation_release_policy_v1(world_id,release_state,release_reference,approved_by,enabled_at) VALUES(1,'enabled','AIR010 LOCAL TEST ONLY','AIR010 local regression',clock_timestamp());
INSERT INTO airlinerra_game.section9_trusted_execution_release_policy_v1(world_id,release_state,release_reference,approved_by,reviewed_at,enabled_at) VALUES(1,'enabled','AIR010 LOCAL TEST ONLY','AIR010 local regression',clock_timestamp(),clock_timestamp());
INSERT INTO airlinerra_game.section9_flight_finance_posting_release_v1(world_id,release_state,approved_at,approval_reference) VALUES(1,'approved',clock_timestamp(),'AIR010 LOCAL TEST ONLY');
INSERT INTO airlinerra_game.section9_fuel_and_settlement_release_policy_v1(world_id,release_state,review_reference,approved_by,approved_at,enabled_at,execution_producer_evidence,fuel_writer_evidence,settlement_writer_evidence) VALUES(1,'enabled','AIR010 LOCAL TEST ONLY','AIR010 local regression',clock_timestamp(),clock_timestamp(),'AIR010 DEMO EVIDENCE ONLY','AIR010 DEMO EVIDENCE ONLY','AIR010 DEMO EVIDENCE ONLY');
INSERT INTO vault.decrypted_secrets VALUES('airlinerra_operated_flight_auto_signing_v1',repeat('AIR010-local-test-key-',5));
CREATE TEMP TABLE air010_clock(t timestamptz NOT NULL);
INSERT INTO air010_clock VALUES((((clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date-1)::timestamp+interval '9 hours') AT TIME ZONE 'Europe/Berlin');
-- Only the isolated, rolled-back regression replaces the clock read.
CREATE OR REPLACE FUNCTION airlinerra_game.section9_verified_berlin_game_hour_v1() RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $$ BEGIN
 RETURN (SELECT jsonb_build_object('authoritativeGameHourAvailable',true,'gameHourUtc',t) FROM pg_temp.air010_clock);
END $$;
CREATE OR REPLACE FUNCTION airlinerra_game.section9_verified_world_instant_v1() RETURNS timestamptz
LANGUAGE plpgsql SET search_path=pg_catalog AS $$ BEGIN RETURN (SELECT t FROM pg_temp.air010_clock); END $$;
INSERT INTO auth.users(id) VALUES('00000000-0000-4000-8000-000000000008');
INSERT INTO airlinerra_game.world_memberships(world_id,player_id,state) VALUES(1,'00000000-0000-4000-8000-000000000008','active');
INSERT INTO airlinerra_game.airlines(id,world_id,owner_player_id,name,home_airport_key,cash_usd) VALUES('00000000-0000-4000-8000-000000000009',1,'00000000-0000-4000-8000-000000000008','AIR010 local regression','OURAIRPORTS:4610',1000000000);
INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES('00000000-0000-4000-8000-000000000009','ADJUSTMENT',1000000000);
DO $test$
DECLARE p uuid:='00000000-0000-4000-8000-000000000008'; a uuid:='00000000-0000-4000-8000-000000000009'; offer uuid; oid uuid; fid uuid; r jsonb; q jsonb; cycle jsonb; l record; b numeric; total numeric:=0; legs int:=0; old_night boolean; old_window text; hybrid boolean:=to_regprocedure('airlinerra_game.hybrid_transfer_action_v1(uuid,uuid,uuid,text,text)') IS NOT NULL;
BEGIN
 IF (airlinerra_game.quote_acquisition_ferry_crew_v1(25,360)->>'crewCostUsd')::numeric<>3600
 OR (airlinerra_game.quote_acquisition_ferry_crew_v1(25,361)->>'crewCostUsd')::numeric<>7220
 OR airlinerra_game.quote_acquisition_ferry_crew_v1(-1,60)->>'status'<>'ferry_crew_quote_missing'
 THEN RAISE EXCEPTION 'Crew quote boundary or missing-model gate failed';END IF;
 DELETE FROM airlinerra_game.section9_external_crew_rate_v1 WHERE role='captain';
 IF airlinerra_game.quote_acquisition_ferry_crew_v1(25,60)->>'status'<>'ferry_crew_quote_missing'
 THEN RAISE EXCEPTION 'Missing rate accepted';END IF;
 INSERT INTO airlinerra_game.section9_external_crew_rate_v1 VALUES('captain',350);
 IF (airlinerra_game.quote_acquisition_transfer_v1(25,1::smallint,'OURAIRPORTS:4610','OURAIRPORTS:4610')->>'crewCostUsd')::numeric IS DISTINCT FROM 0
 THEN RAISE EXCEPTION 'Same airport charged crew';END IF;
 RAISE NOTICE 'PASS: existing rate and duration rules, missing rate/model blocked, same-airport zero crew cost';
 SELECT offer_id INTO STRICT offer FROM airlinerra_game.aircraft_acquisition_offers_v1 WHERE configuration_id=25 AND transaction_type='purchase';
 r:=airlinerra_game.order_new_factory_aircraft_auto_v3(p,a,offer,gen_random_uuid());
 oid:=(r->>'orderId')::uuid; fid:=(r->>'aircraftInventoryId')::uuid;
 SELECT cash_usd INTO b FROM airlinerra_game.airlines WHERE id=a;
 -- Factory availability fixture represents the already-ready order. No real data changed.
 UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET available_for_transfer_at=(SELECT t FROM pg_temp.air010_clock),status='quoted' WHERE order_id=oid;
 q:=airlinerra_game.quote_acquisition_transfer_route_v1(25,1::smallint,'OURAIRPORTS:4070','OURAIRPORTS:4610');
 IF q->>'status' IS DISTINCT FROM 'direct_transfer_quote' THEN RAISE EXCEPTION 'A350 reference route not available: %',q; END IF;
 IF (q->>'crewCostUsd')::numeric IS DISTINCT FROM round(600*(q->'phases'->>'totalMinutes')::numeric/60,2)
 OR (q->>'directOperatingCostUsd')::numeric IS DISTINCT FROM ((q->>'fuelCostUsd')::numeric+(q->>'airportFeesUsd')::numeric+(q->>'crewCostUsd')::numeric)
 THEN RAISE EXCEPTION 'Direct crew amount mismatch: %',q; END IF;
 RAISE NOTICE 'QUOTE % total %, crew %',q->>'status',q->>'directOperatingCostUsd',q->>'crewCostUsd';
 IF hybrid THEN
  IF NOT EXISTS(SELECT 1 FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 WHERE order_id=oid AND hybrid_planning_starts_at>=available_for_transfer_at AND hybrid_planning_deadline_at=hybrid_planning_starts_at+interval '24 hours') THEN RAISE EXCEPTION 'Planning window missing';END IF;
  UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET hybrid_planning_starts_at=clock_timestamp()-interval '23 hours',hybrid_planning_deadline_at=clock_timestamp()+interval '1 hour' WHERE order_id=oid;
  r:=airlinerra_game.reserve_acquisition_ferry_v1(oid);
  IF r->>'status'<>'transfer_planning_period' THEN RAISE EXCEPTION 'Premature reservation %',r;END IF;
  PERFORM airlinerra_game.hybrid_transfer_refresh_v1(10);
  PERFORM airlinerra_game.hybrid_transfer_refresh_v1(10);
  IF (SELECT count(*) FROM airlinerra_game.acquisition_transfer_notices_v1 WHERE order_id=oid AND kind IN ('available','reminder'))<>2 THEN RAISE EXCEPTION 'Notice missing or duplicated';END IF;
  BEGIN PERFORM airlinerra_game.hybrid_transfer_action_v1(gen_random_uuid(),a,oid,'select','OURAIRPORTS:4070');
   RAISE EXCEPTION 'Wrong owner accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  r:=airlinerra_game.hybrid_transfer_action_v1(p,a,oid,'select','OURAIRPORTS:4070');
  IF r->>'status'<>'ready' OR (r->'quote'->>'directOperatingCostUsd')::numeric<>0 THEN RAISE EXCEPTION 'Manual source selection failed %',r;END IF;
  IF (SELECT delivery_home_airport_key FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE order_id=oid)<>'OURAIRPORTS:4070' OR
   (SELECT home_airport_key FROM airlinerra_game.airlines WHERE id=a)<>'OURAIRPORTS:4610' THEN RAISE EXCEPTION 'Destination changed hub';END IF;
  r:=airlinerra_game.hybrid_transfer_action_v1(p,a,oid,'select','OURAIRPORTS:4610');
  IF r->>'status' NOT IN ('ready','waiting_for_operating_window') THEN RAISE EXCEPTION 'Manual restore destination failed %',r;END IF;
  r:=airlinerra_game.hybrid_transfer_action_v1(p,a,oid,'confirm','OURAIRPORTS:4070');
  IF r->>'status'<>'destination_changed' THEN RAISE EXCEPTION 'Stale confirmation accepted %',r;END IF;
  SELECT nighttime_ban,simplified_nighttime_window INTO STRICT old_night,old_window
   FROM airlinerra_game.section5_airport_simplified_game_rules_v1 WHERE world_id=1 AND airport_key='OURAIRPORTS:4070';
  UPDATE airlinerra_game.section5_airport_simplified_game_rules_v1 SET nighttime_ban=true,simplified_nighttime_window='08:00-10:00'
   WHERE world_id=1 AND airport_key='OURAIRPORTS:4070';
  r:=airlinerra_game.hybrid_transfer_action_v1(p,a,oid,'confirm','OURAIRPORTS:4610');
  IF r->>'confirmed' IS DISTINCT FROM 'true' OR r->>'status' IS DISTINCT FROM 'waiting_for_operating_window'
   THEN RAISE EXCEPTION 'Curfew not deferred %',r;END IF;
  r:=airlinerra_game.reserve_acquisition_ferry_v1(oid);
  IF r->>'status' IS DISTINCT FROM 'waiting_for_operating_window' OR EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE order_id=oid)
   OR NOT EXISTS(SELECT 1 FROM airlinerra_game.acquisition_transfer_notices_v1 WHERE order_id=oid AND kind='operating_window')
   THEN RAISE EXCEPTION 'Curfew bypassed %',r;END IF;
  UPDATE airlinerra_game.section5_airport_simplified_game_rules_v1 SET nighttime_ban=old_night,simplified_nighttime_window=old_window
   WHERE world_id=1 AND airport_key='OURAIRPORTS:4070';
  RAISE NOTICE 'PASS: actual airport curfew delays confirmed transfer and notifies without reserving';
  IF (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a)<>b THEN RAISE EXCEPTION 'Planning debited cash';END IF;
  RAISE NOTICE 'PASS: full 24-hour window, early reservation denied, available/reminder idempotent, owner check, manual destination and confirmation, no debit';
 END IF;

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
  UPDATE pg_temp.air010_clock SET t=(SELECT arrival_utc FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE id=l.id);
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
  UPDATE pg_temp.air010_clock SET t=t+interval '45 minutes';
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
 IF hybrid THEN
  IF (SELECT count(*) FROM airlinerra_game.acquisition_transfer_notices_v1 WHERE order_id=oid AND kind IN ('scheduled','departed','arrived'))<>3 THEN RAISE EXCEPTION 'Native transition notices missing';END IF;
  r:=airlinerra_game.hybrid_transfer_action_v1(p,a,oid,'select','OURAIRPORTS:4070');
  IF r->>'status'<>'transfer_locked' THEN RAISE EXCEPTION 'Delivered destination mutable';END IF;
 END IF;


 -- Matched reference now permits both actual legs; still verify missing certification blocks departure.
 SELECT offer_id INTO STRICT offer FROM airlinerra_game.aircraft_acquisition_offers_v1 WHERE configuration_id=28 AND transaction_type='purchase';
 r:=airlinerra_game.order_new_factory_aircraft_auto_v3(p,a,offer,gen_random_uuid());
 oid:=(r->>'orderId')::uuid; fid:=(r->>'aircraftInventoryId')::uuid;
 SELECT cash_usd INTO b FROM airlinerra_game.airlines WHERE id=a;
 UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET available_for_transfer_at=(SELECT t FROM pg_temp.air010_clock),status='quoted' WHERE order_id=oid;
 q:=airlinerra_game.quote_acquisition_transfer_route_v1(28,1::smallint,'OURAIRPORTS:4070','OURAIRPORTS:4610');
 IF q->>'status' IS DISTINCT FROM 'multileg_transfer_quote' OR jsonb_array_length(q->'legs')<>2 THEN RAISE EXCEPTION 'ATR multileg route not available'; END IF;
 IF hybrid THEN
  UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET hybrid_planning_starts_at=clock_timestamp()-interval '25 hours',hybrid_planning_deadline_at=clock_timestamp()-interval '1 hour' WHERE order_id=oid;
  UPDATE airlinerra_game.section5_icao_aircraft_certification_v2 SET noise_certificate_status='MANUFACTURER_MODEL_REPORTED' WHERE configuration_id=28;
  r:=airlinerra_game.reserve_acquisition_ferry_v1(oid);
  IF r->>'status'<>'blocked' OR EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE order_id=oid)
   OR NOT EXISTS(SELECT 1 FROM airlinerra_game.acquisition_transfer_notices_v1 WHERE order_id=oid AND kind='blocked')
   OR (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a)<>b THEN RAISE EXCEPTION 'Unsafe expiry reservation %',r;END IF;
  UPDATE airlinerra_game.section5_icao_aircraft_certification_v2 SET noise_certificate_status='CERTIFICATE_CONFIGURATION_MATCHED' WHERE configuration_id=28;
  r:=airlinerra_game.hybrid_transfer_action_v1(p,a,oid,'select','OURAIRPORTS:4070');
  IF r->>'status'<>'ready' THEN RAISE EXCEPTION 'Late destination edit denied %',r;END IF;
  r:=airlinerra_game.hybrid_transfer_action_v1(p,a,oid,'select','OURAIRPORTS:4610');
  IF r->>'status' NOT IN ('ready','waiting_for_operating_window') THEN RAISE EXCEPTION 'Late destination restore failed %',r;END IF;
  RAISE NOTICE 'PASS: expired unsafe transfer held and notified, late destination editable, no premature debit';
 END IF;

 IF hybrid THEN
  cycle:=airlinerra_game.run_local_world1_acquisition_cycle_v1();
  SELECT value INTO r FROM jsonb_array_elements(cycle#>'{results,ferry,execution,results}') WHERE value->>'orderId'=oid::text;
 ELSE r:=airlinerra_game.reserve_acquisition_ferry_v1(oid);END IF;
 IF r->>'status' IS DISTINCT FROM 'ferry_reserved' THEN RAISE EXCEPTION 'ATR reservation failed: %',r; END IF;
 SELECT * INTO STRICT l FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE order_id=oid AND leg_number=1;
 UPDATE airlinerra_game.section5_icao_aircraft_certification_v2 SET noise_certificate_status='MANUFACTURER_MODEL_REPORTED' WHERE configuration_id=28;
 r:=airlinerra_game.advance_acquisition_ferry_leg_v1(l.id);
 IF r->>'status' IS DISTINCT FROM 'ferry_airport_restrictions_blocked'
 OR EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 WHERE aircraft_inventory_id=fid)
 OR (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a)<>b
 OR (SELECT sum(amount_usd) FROM airlinerra_game.airline_ledger WHERE airline_id=a)<>b
 THEN RAISE EXCEPTION 'Unverified ATR departure not safely blocked: %',r;END IF;
 RAISE NOTICE 'PASS: missing matched certificate blocks departure with no debit';
 UPDATE airlinerra_game.section5_icao_aircraft_certification_v2 SET noise_certificate_status='CERTIFICATE_CONFIGURATION_MATCHED' WHERE configuration_id=28;
 -- Verify total and crew per leg, drive the same verified lifecycle for both.
 IF (q->>'crewCostUsd')::numeric IS DISTINCT FROM (SELECT sum((value->>'crewCostUsd')::numeric) FROM jsonb_array_elements(q->'legs'))
 OR (q->>'directOperatingCostUsd')::numeric IS DISTINCT FROM ((q->>'fuelCostUsd')::numeric+(q->>'airportFeesUsd')::numeric+(q->>'crewCostUsd')::numeric)
 THEN RAISE EXCEPTION 'Multi-leg crew total mismatch';END IF;
 total:=0;legs:=0; FOR l IN SELECT * FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE order_id=oid ORDER BY leg_number LOOP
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
  UPDATE pg_temp.air010_clock SET t=(SELECT arrival_utc FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE id=l.id);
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
  UPDATE pg_temp.air010_clock SET t=t+interval '45 minutes';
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
 IF legs<>2 THEN RAISE EXCEPTION 'Expected two ATR legs'; END IF;
 RAISE NOTICE 'PASS: matched ATR two-leg ferry, crew %, total %',q->>'crewCostUsd',total;
 -- Existing pre-transfer factory reservation: no synthetic position or early
 -- flight; original availability date and all money remain unchanged.
 UPDATE airlinerra_game.acquisition_ferry_release_v1 SET enabled=false WHERE world_id=1;
 SELECT offer_id INTO STRICT offer FROM airlinerra_game.aircraft_acquisition_offers_v1 WHERE configuration_id=25 AND transaction_type='purchase';
 r:=airlinerra_game.order_new_factory_aircraft_auto_v3(p,a,offer,gen_random_uuid());
 oid:=(r->>'orderId')::uuid; fid:=(r->>'aircraftInventoryId')::uuid;
 SELECT cash_usd INTO b FROM airlinerra_game.airlines WHERE id=a;
 IF EXISTS(SELECT 1 FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 WHERE order_id=oid) THEN RAISE EXCEPTION 'Legacy order fixture not isolated';END IF;
 IF airlinerra_game.backfill_local_factory_transfer_intents_v1()<>1 THEN RAISE EXCEPTION 'Pending order backfill count';END IF;
 IF airlinerra_game.backfill_local_factory_transfer_intents_v1()<>0 THEN RAISE EXCEPTION 'Pending order backfill replay count';END IF;
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 i JOIN airlinerra_game.factory_delivery_reservations_v1 r ON r.order_id=i.order_id WHERE i.order_id=oid AND i.origin_airport_key='OURAIRPORTS:4070' AND i.destination_airport_key='OURAIRPORTS:4610' AND i.available_for_transfer_at=r.delivery_due_at)
 OR EXISTS(SELECT 1 FROM airlinerra_game.section9_aircraft_current_position_v1 WHERE aircraft_inventory_id=fid)
 OR (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a)<>b
 THEN RAISE EXCEPTION 'Pending order backfill mismatch';END IF;
 RAISE NOTICE 'PASS: pre-existing supplier reservation backfill preserves availability, no position or debit, idempotent';

END $test$;
ROLLBACK;
