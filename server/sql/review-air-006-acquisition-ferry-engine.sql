-- LOCAL REVIEW. No shared database installation or cron activation.
-- Requires AIR-003 through AIR-005, native Section 9 movement/fuel engine.
BEGIN;
ALTER TABLE airlinerra_game.aircraft_acquisition_delivery_intents_v1
 DROP CONSTRAINT aircraft_acquisition_delivery_intents_v1_status_check,
 ADD CONSTRAINT aircraft_acquisition_delivery_intents_v1_status_check CHECK(status IN
 ('awaiting_transfer_planning','quoted','planning_blocked','ferry_reserved','ferry_arrived'));
CREATE TABLE airlinerra_game.acquisition_ferry_release_v1(world_id smallint PRIMARY KEY CHECK(world_id=1),enabled boolean NOT NULL DEFAULT false);
INSERT INTO airlinerra_game.acquisition_ferry_release_v1 VALUES(1,false);
CREATE TABLE airlinerra_game.acquisition_ferry_legs_v1(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 order_id uuid NOT NULL REFERENCES airlinerra_game.aircraft_acquisition_delivery_intents_v1(order_id),
 leg_number integer NOT NULL CHECK(leg_number BETWEEN 1 AND 8),
 origin_airport_key text NOT NULL,destination_airport_key text NOT NULL CHECK(origin_airport_key<>destination_airport_key),
 quote jsonb NOT NULL,minutes integer NOT NULL CHECK(minutes BETWEEN 5 AND 1800),
 cost_usd numeric(18,2) NOT NULL CHECK(cost_usd>0),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','departed','arrived')),
 departure_utc timestamptz,arrival_utc timestamptz,physical_flight_id text UNIQUE,
 expense_ledger_id bigint UNIQUE REFERENCES airlinerra_game.airline_ledger(id),
 UNIQUE(order_id,leg_number),CHECK((status='pending' AND expense_ledger_id IS NULL) OR
 (status IN ('departed','arrived') AND departure_utc IS NOT NULL AND arrival_utc>departure_utc AND physical_flight_id IS NOT NULL AND expense_ledger_id IS NOT NULL))
);
ALTER TABLE airlinerra_game.acquisition_ferry_release_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE airlinerra_game.acquisition_ferry_legs_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.acquisition_ferry_release_v1,airlinerra_game.acquisition_ferry_legs_v1 FROM PUBLIC,anon,authenticated,service_role;

-- Extend the exact-parent constraint, preserving the original three paths.
ALTER TABLE airlinerra_game.section9_operated_flight_movements_v1 ADD COLUMN acquisition_ferry_leg_id uuid REFERENCES airlinerra_game.acquisition_ferry_legs_v1(id);
ALTER TABLE airlinerra_game.section9_operated_flight_movements_v1 DROP CONSTRAINT section9_movement_exact_parent_v3,
 ADD CONSTRAINT section9_movement_exact_parent_v4 CHECK(
 num_nonnulls(schedule_id,relocation_trip_id,storage_request_id,acquisition_ferry_leg_id)=1
 AND (relocation_trip_id IS NULL OR (schedule_version=1 AND weekly_entry IN(1,2)))
 AND (storage_request_id IS NULL OR (schedule_version=1 AND weekly_entry=1))
 AND (acquisition_ferry_leg_id IS NULL OR (schedule_version=1 AND weekly_entry=1 AND NOT storage_reactivation))
 AND flight_occurrence_id=coalesce(schedule_id,relocation_trip_id,storage_request_id,acquisition_ferry_leg_id)::text||':'||flight_local_date::text||':'||weekly_entry::text);

-- A direct table write must not fabricate a ferry movement. Validate exact
-- parent, identity, clock and signer separately from the execution writer.
CREATE FUNCTION airlinerra_game.guard_acquisition_ferry_movement_v1()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE l record;o record;proof jsonb;signer text;expected text;
BEGIN
 IF NEW.acquisition_ferry_leg_id IS NULL THEN RETURN NEW;END IF;
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 SELECT * INTO l FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE id=NEW.acquisition_ferry_leg_id;
 SELECT * INTO o FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE order_id=l.order_id;
 IF NEW.world_id IS DISTINCT FROM o.world_id OR NEW.airline_id IS DISTINCT FROM o.airline_id
 OR NEW.aircraft_inventory_id IS DISTINCT FROM o.aircraft_inventory_id OR NEW.flight_occurrence_id IS DISTINCT FROM l.physical_flight_id
 OR NEW.origin_airport_key IS DISTINCT FROM l.origin_airport_key OR NEW.destination_airport_key IS DISTINCT FROM l.destination_airport_key
 OR NEW.scheduled_departure_utc IS DISTINCT FROM l.departure_utc OR NEW.scheduled_arrival_utc IS DISTINCT FROM l.arrival_utc
 OR NEW.engine_event_id IS DISTINCT FROM 'acquisition-ferry-v1:'||l.physical_flight_id||':'||NEW.phase
 OR NEW.actual_event_utc IS DISTINCT FROM (CASE WHEN NEW.phase='departed' THEN l.departure_utc ELSE l.arrival_utc END)
 OR (NEW.phase='departed' AND (l.status IS DISTINCT FROM 'pending' OR NOT EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_release_v1 WHERE world_id=1 AND enabled)))
 OR (NEW.phase='arrived' AND (l.status IS DISTINCT FROM 'departed' OR NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 m WHERE m.acquisition_ferry_leg_id=l.id AND m.phase='departed' AND m.actual_event_utc=l.departure_utc)))
 THEN RAISE EXCEPTION 'FERRY_MOVEMENT_EVIDENCE_MISMATCH';END IF;
 proof:=airlinerra_game.section9_verified_berlin_game_hour_v1();
 IF proof->>'authoritativeGameHourAvailable' IS DISTINCT FROM 'true' OR proof->>'gameHourUtc' IS NULL
 OR NEW.actual_event_utc>(proof->>'gameHourUtc')::timestamptz OR NEW.actual_event_utc>clock_timestamp()
 THEN RAISE EXCEPTION 'FERRY_MOVEMENT_CLOCK_BLOCKED';END IF;
 SELECT decrypted_secret INTO signer FROM vault.decrypted_secrets WHERE name='airlinerra_operated_flight_auto_signing_v1';
 IF signer IS NULL OR length(signer)<64 THEN RAISE EXCEPTION 'FERRY_SIGNER_UNAVAILABLE';END IF;
 expected:=encode(extensions.hmac(convert_to(concat_ws(E'\n','airlinerra-acquisition-ferry-event-v1',NEW.airline_id::text,NEW.aircraft_inventory_id::text,
 NEW.flight_occurrence_id,NEW.phase,NEW.origin_airport_key,NEW.destination_airport_key,to_char(NEW.actual_event_utc AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),NEW.engine_event_id),'UTF8'),
 convert_to(signer,'UTF8'),'sha256'),'hex');
 IF NEW.event_hmac_sha256 IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FERRY_SIGNATURE_INVALID';END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.guard_acquisition_ferry_movement_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER acquisition_ferry_signed_movement_guard BEFORE INSERT ON airlinerra_game.section9_operated_flight_movements_v1
 FOR EACH ROW EXECUTE FUNCTION airlinerra_game.guard_acquisition_ferry_movement_v1();

-- Evidence for shared fuel lookup: a locked, timed acquisition ferry, never a
-- commercial schedule. No player-selected airport or price accepted here.
CREATE FUNCTION airlinerra_game.acquisition_ferry_fuel_evidence_v1(p_physical text)
 RETURNS TABLE(airline_id uuid,aircraft_inventory_id uuid,owner_player_id uuid,configuration_id bigint,
 origin_airport_key text,destination_airport_key text,departure_utc timestamptz,arrival_utc timestamptz,is_storage boolean,storage_purpose text)
 LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 SELECT o.airline_id,o.aircraft_inventory_id,o.player_id,o.configuration_id,l.origin_airport_key,l.destination_airport_key,
 l.departure_utc,l.arrival_utc,false,NULL::text
 FROM airlinerra_game.acquisition_ferry_legs_v1 l
 JOIN airlinerra_game.aircraft_acquisition_delivery_intents_v1 i USING(order_id)
 JOIN airlinerra_game.aircraft_acquisition_orders_v1 o USING(order_id)
 JOIN airlinerra_game.airline_aircraft_inventory a ON a.id=o.aircraft_inventory_id AND a.airline_id=o.airline_id AND a.configuration_id=o.configuration_id
 WHERE l.physical_flight_id=p_physical AND i.status='ferry_reserved' AND o.order_status='awaiting_delivery'
 AND a.fleet_status='stored' AND l.status IN ('pending','departed') AND l.departure_utc IS NOT NULL
 AND (EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_release_v1 WHERE world_id=1 AND enabled) OR l.status='departed')
$fn$;
REVOKE ALL ON FUNCTION airlinerra_game.acquisition_ferry_fuel_evidence_v1(text) FROM PUBLIC,anon,authenticated,service_role;

-- Patch only exact reviewed function bodies; abort on drift. Fuel sources
-- remain restricted to actual starter locations or the first acquired leg.
DO $patch$
DECLARE src text; marker constant text:='AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_relocation_leg_evidence_v1(p_physical));';
 initial_marker constant text:=$m$IF pos->>'verified' IS DISTINCT FROM 'true'
    OR pos->>'atGroundAirport' IS DISTINCT FROM 'true'
    OR pos->>'airportKey' IS DISTINCT FROM flight.origin_airport_key
    OR pos->>'status' IS DISTINCT FROM 'verified_original_game_starter_position'
   THEN$m$;
BEGIN
 src:=pg_get_functiondef('airlinerra_game.aircraft_storage_fuel_leg_lookup_v1(text)'::regprocedure);
 IF position(marker IN src)=0 THEN RAISE EXCEPTION 'Fuel lookup drift';END IF;
 EXECUTE replace(src,marker,left(marker,length(marker)-1)||'
 UNION ALL SELECT * FROM airlinerra_game.acquisition_ferry_fuel_evidence_v1(p_physical);');
 src:=pg_get_functiondef('airlinerra_game.section9_auto_supply_game_only_fuel_v1(text)'::regprocedure);
 IF position(initial_marker IN src)=0 THEN RAISE EXCEPTION 'Fuel starter guard drift';END IF;
 EXECUTE replace(src,initial_marker,$r$IF (pos->>'verified' IS DISTINCT FROM 'true'
    OR pos->>'atGroundAirport' IS DISTINCT FROM 'true'
    OR pos->>'airportKey' IS DISTINCT FROM flight.origin_airport_key
    OR pos->>'status' IS DISTINCT FROM 'verified_original_game_starter_position')
    AND NOT EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_fuel_evidence_v1(p_physical_flight_id) e
      JOIN airlinerra_game.acquisition_ferry_legs_v1 l ON l.physical_flight_id=p_physical_flight_id
      WHERE l.leg_number=1 AND l.status='pending' AND e.airline_id=flight.airline_id
      AND e.aircraft_inventory_id=flight.aircraft_inventory_id AND e.origin_airport_key=flight.origin_airport_key
      AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 m WHERE m.aircraft_inventory_id=e.aircraft_inventory_id))
   THEN$r$);
END $patch$;

-- Reserve a sealed route. Price, chain and duration come from current
-- server quotes, not from browser input. Cash is charged per leg at departure.
CREATE FUNCTION airlinerra_game.reserve_acquisition_ferry_v1(p_order uuid)
 RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE i record;o record;a record;route jsonb;legs jsonb;leg jsonb;previous text;n integer:=0;total numeric:=0;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_release_v1 WHERE world_id=1 AND enabled) THEN RETURN jsonb_build_object('status','ferry_not_released');END IF;
 SELECT * INTO i FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 WHERE order_id=p_order FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unknown_transfer');END IF;
 IF i.status IN ('ferry_reserved','ferry_arrived') THEN RETURN jsonb_build_object('status','already_reserved');END IF;
 IF i.status<>'quoted' THEN RETURN jsonb_build_object('status','transfer_not_quoted');END IF;
 SELECT * INTO o FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE order_id=p_order AND airline_id=i.airline_id AND aircraft_inventory_id=i.aircraft_inventory_id AND world_id=i.world_id AND order_status='awaiting_delivery' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TRANSFER_ORDER_MISMATCH';END IF;
 IF o.delivery_home_airport_key IS DISTINCT FROM i.destination_airport_key THEN RAISE EXCEPTION 'TRANSFER_DESTINATION_MISMATCH';END IF;
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.airline_aircraft_inventory f WHERE f.id=o.aircraft_inventory_id AND f.airline_id=o.airline_id AND f.configuration_id=o.configuration_id AND f.fleet_status='stored') THEN RAISE EXCEPTION 'TRANSFER_AIRCRAFT_UNAVAILABLE';END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 m WHERE m.aircraft_inventory_id=o.aircraft_inventory_id) THEN RAISE EXCEPTION 'TRANSFER_ALREADY_HAS_MOVEMENT';END IF;
 route:=airlinerra_game.quote_acquisition_transfer_route_v1(o.configuration_id,o.world_id,i.origin_airport_key,i.destination_airport_key);
 IF route->>'status'='already_at_destination' THEN
  -- Same-airport handover does not create fictitious movement or cost.
  IF i.origin_airport_key IS DISTINCT FROM i.destination_airport_key THEN RAISE EXCEPTION 'FERRY_SAME_AIRPORT_MISMATCH';END IF;
  IF airlinerra_game.section9_verified_world_instant_v1() IS NULL OR airlinerra_game.section9_verified_world_instant_v1()>clock_timestamp() THEN RETURN jsonb_build_object('status','game_clock_unverified');END IF;
  UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET status='ferry_arrived',quote=route WHERE order_id=p_order;
  UPDATE airlinerra_game.aircraft_acquisition_orders_v1 SET order_status='delivered_pending_inspection',
   delivery_due_at=airlinerra_game.section9_verified_world_instant_v1() WHERE order_id=p_order AND order_status='awaiting_delivery';
  INSERT INTO airlinerra_game.aircraft_delivery_inspections_v1(order_id,aircraft_inventory_id) VALUES(p_order,o.aircraft_inventory_id) ON CONFLICT(order_id) DO NOTHING;
  RETURN jsonb_build_object('status','already_at_destination','legs',0,'cashDebited',false);
 END IF;
 IF route->>'status'='direct_transfer_quote' THEN legs:=jsonb_build_array(route);
 ELSIF route->>'status'='multileg_transfer_quote' THEN legs:=route->'legs';
 ELSE RETURN jsonb_build_object('status','transfer_route_unavailable','quote',route);END IF;
 IF jsonb_array_length(legs) NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'TRANSFER_LEG_COUNT_INVALID';END IF;
 previous:=i.origin_airport_key;
 FOR leg IN SELECT value FROM jsonb_array_elements(legs) LOOP
  n:=n+1;
  IF leg->>'origin' IS DISTINCT FROM previous OR leg->>'status' IS DISTINCT FROM 'direct_transfer_quote'
  OR (leg->>'directOperatingCostUsd')::numeric IS NULL OR (leg->>'directOperatingCostUsd')::numeric<=0
  THEN RAISE EXCEPTION 'TRANSFER_LEG_INVALID';END IF;
  previous:=leg->>'destination';total:=total+(leg->>'directOperatingCostUsd')::numeric;
 END LOOP;
 IF previous IS DISTINCT FROM i.destination_airport_key OR total IS DISTINCT FROM (route->>'directOperatingCostUsd')::numeric THEN RAISE EXCEPTION 'TRANSFER_ROUTE_MISMATCH';END IF;
 SELECT cash_usd INTO a FROM airlinerra_game.airlines WHERE id=o.airline_id FOR UPDATE;
 IF a.cash_usd<total THEN RETURN jsonb_build_object('status','insufficient_transfer_cash','estimatedTotalUsd',total);END IF;
 n:=0;
 FOR leg IN SELECT value FROM jsonb_array_elements(legs) LOOP
  n:=n+1;
  INSERT INTO airlinerra_game.acquisition_ferry_legs_v1(order_id,leg_number,origin_airport_key,destination_airport_key,quote,minutes,cost_usd)
  VALUES(p_order,n,leg->>'origin',leg->>'destination',leg,(leg->'phases'->>'totalMinutes')::integer,(leg->>'directOperatingCostUsd')::numeric);
 END LOOP;
 UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET status='ferry_reserved',quote=route WHERE order_id=p_order;
 RETURN jsonb_build_object('status','ferry_reserved','legs',n,'estimatedTotalUsd',total,'cashDebited',false);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.reserve_acquisition_ferry_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION airlinerra_game.advance_acquisition_ferry_leg_v1(p_leg uuid)
 RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE l record;i record;o record;f record;pos record;prior record;has_pos boolean;now_game timestamptz;
 clock_proof jsonb;gate jsonb;decision jsonb;fuel jsonb;usage jsonb;phase text;event_at timestamptz;physical text;
 event_id text;signer text;signature text;balance numeric;ledger_id bigint;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 SELECT * INTO l FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE id=p_leg FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unknown_ferry_leg');END IF;
 IF l.status='arrived' THEN RETURN jsonb_build_object('status','already_arrived');END IF;
 SELECT * INTO i FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 WHERE order_id=l.order_id FOR UPDATE;
 SELECT * INTO o FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE order_id=l.order_id FOR UPDATE;
 IF i.status IS DISTINCT FROM 'ferry_reserved' OR o.order_status IS DISTINCT FROM 'awaiting_delivery'
 OR i.aircraft_inventory_id IS DISTINCT FROM o.aircraft_inventory_id OR i.airline_id IS DISTINCT FROM o.airline_id
 THEN RAISE EXCEPTION 'FERRY_ORDER_MISMATCH';END IF;
 SELECT * INTO f FROM airlinerra_game.airline_aircraft_inventory WHERE id=o.aircraft_inventory_id AND airline_id=o.airline_id AND configuration_id=o.configuration_id FOR UPDATE;
 IF NOT FOUND OR f.fleet_status<>'stored' THEN RAISE EXCEPTION 'FERRY_AIRFRAME_NOT_STORED';END IF;
 clock_proof:=airlinerra_game.section9_verified_berlin_game_hour_v1();
 IF clock_proof->>'authoritativeGameHourAvailable' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('status','game_clock_unverified');END IF;
 now_game:=(clock_proof->>'gameHourUtc')::timestamptz;
 IF now_game IS NULL OR now_game>clock_timestamp() THEN RETURN jsonb_build_object('status','game_clock_unverified');END IF;
 SELECT * INTO pos FROM airlinerra_game.section9_aircraft_current_position_v1 WHERE aircraft_inventory_id=f.id AND airline_id=o.airline_id FOR UPDATE;
 has_pos:=FOUND;
 IF l.status='pending' THEN
  IF NOT EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_release_v1 WHERE world_id=1 AND enabled) THEN RETURN jsonb_build_object('status','ferry_not_released');END IF;
  IF NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_activation_release_policy_v1 a
   JOIN airlinerra_game.section9_trusted_execution_release_policy_v1 e ON e.world_id=a.world_id
   JOIN airlinerra_game.section9_flight_engine_readiness_audit_v1 g ON g.world_id=a.world_id
   WHERE a.world_id=1 AND a.release_state='enabled' AND e.release_state='enabled' AND g.trusted_flight_execution_release='ACTIVATED'
   AND g.fuel_transaction_release='ACTIVATED' AND g.automatic_flight_and_fuel_settlement_enabled)
  THEN RETURN jsonb_build_object('status','flight_engine_unreleased');END IF;
  IF l.leg_number>1 THEN
   SELECT * INTO prior FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE order_id=l.order_id AND leg_number=l.leg_number-1;
   IF NOT FOUND OR prior.status<>'arrived' OR prior.destination_airport_key<>l.origin_airport_key
   OR NOT has_pos OR pos.airport_key IS DISTINCT FROM l.origin_airport_key THEN RETURN jsonb_build_object('status','prior_leg_not_arrived');END IF;
   IF now_game<prior.arrival_utc+interval '45 minutes' THEN RETURN jsonb_build_object('status','turnaround_pending');END IF;
  ELSIF has_pos OR EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 m WHERE m.aircraft_inventory_id=f.id)
   OR l.origin_airport_key IS DISTINCT FROM i.origin_airport_key THEN RAISE EXCEPTION 'FERRY_ORIGIN_NOT_VERIFIED';
  END IF;
  phase:='departed';event_at:=date_trunc('second',now_game);
  l.departure_utc:=event_at;l.arrival_utc:=event_at+make_interval(mins=>l.minutes);
  physical:=l.id::text||':'||(event_at AT TIME ZONE 'UTC')::date::text||':1';
  gate:=airlinerra_game.section5_universal_route_restriction_gate_v1(1::smallint,l.origin_airport_key,l.destination_airport_key,o.configuration_id,l.departure_utc,l.arrival_utc,NULL,NULL);
  IF airlinerra_game.section9_game_route_restrictions_valid_v1(l.origin_airport_key,l.destination_airport_key,
   jsonb_build_object('weeklyTimetableChecked',true,'gameHardBlocked',(gate->>'gameHardBlocked')::boolean,'occurrences',jsonb_build_array(gate))) IS DISTINCT FROM true
  THEN RETURN jsonb_build_object('status','ferry_airport_restrictions_blocked');END IF;
  PERFORM 1 FROM airlinerra_game.airlines WHERE id=o.airline_id AND cash_usd>=l.cost_usd FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','insufficient_transfer_cash');END IF;
  SELECT coalesce(sum(amount_usd),0) INTO balance FROM airlinerra_game.airline_ledger WHERE airline_id=o.airline_id;
  IF NOT EXISTS(SELECT 1 FROM airlinerra_game.airlines WHERE id=o.airline_id AND cash_usd=balance) THEN RETURN jsonb_build_object('status','transfer_cash_unreconciled');END IF;
  UPDATE airlinerra_game.acquisition_ferry_legs_v1 SET departure_utc=l.departure_utc,arrival_utc=l.arrival_utc,physical_flight_id=physical WHERE id=p_leg;
  -- Initialize only game-time usage tracking for the newly acquired airframe.
  -- Existing historical age/condition is not changed.
  UPDATE airlinerra_game.aircraft_maintenance_state_v1 SET verified_tracking_started_utc=event_at,
   tracked_flight_hours=0,tracked_flight_cycles=0,tracking_source='verified_acquisition_ferry_since_assignment'
   WHERE aircraft_inventory_id=f.id AND airline_id=o.airline_id AND verified_tracking_started_utc IS NULL
   AND tracked_flight_hours IS NULL AND tracked_flight_cycles IS NULL;
  IF NOT EXISTS(SELECT 1 FROM airlinerra_game.aircraft_maintenance_state_v1 WHERE aircraft_inventory_id=f.id AND airline_id=o.airline_id
   AND verified_tracking_started_utc IS NOT NULL AND tracked_flight_hours IS NOT NULL AND tracked_flight_cycles IS NOT NULL)
   THEN RAISE EXCEPTION 'FERRY_MAINTENANCE_TRACKING_UNAVAILABLE';END IF;
  fuel:=airlinerra_game.section9_auto_supply_game_only_fuel_v1(physical);
  IF fuel->>'status' NOT IN ('game_only_auto_fuel_supply_recorded','game_fuel_already_sufficient') OR fuel->>'status' IS NULL
   THEN RAISE EXCEPTION 'FERRY_FUEL_SUPPLY_BLOCKED';END IF;
  fuel:=airlinerra_game.section9_verify_game_fuel_before_departure_v1(physical);
  IF fuel->>'fuelVerifiedForGame' IS DISTINCT FROM 'true' OR (fuel->>'plannedTripBurnKg')::numeric IS DISTINCT FROM (l.quote->'fuel'->>'tripBurnKg')::numeric
   THEN RAISE EXCEPTION 'FERRY_FUEL_QUOTE_MISMATCH';END IF;
 ELSE
  phase:='arrived';event_at:=l.arrival_utc;physical:=l.physical_flight_id;
  IF now_game<event_at THEN RETURN jsonb_build_object('status','ferry_in_flight');END IF;
  IF NOT has_pos OR NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 m WHERE m.acquisition_ferry_leg_id=p_leg AND m.phase='departed' AND m.flight_occurrence_id=physical)
   THEN RAISE EXCEPTION 'FERRY_DEPARTURE_MISSING';END IF;
 END IF;
 decision:=airlinerra_game.section9_aircraft_movement_decision_v1(phase,
  CASE WHEN has_pos THEN pos.location_status ELSE 'grounded' END,CASE WHEN has_pos THEN pos.airport_key ELSE i.origin_airport_key END,
  CASE WHEN has_pos THEN pos.current_flight_occurrence_id ELSE NULL END,CASE WHEN has_pos THEN pos.last_event_utc ELSE NULL END,
  CASE WHEN has_pos THEN pos.last_departure_utc ELSE NULL END,l.origin_airport_key,l.destination_airport_key,physical,event_at);
 IF decision->>'allowed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FERRY_MOVEMENT_BLOCKED';END IF;
 SELECT decrypted_secret INTO signer FROM vault.decrypted_secrets WHERE name='airlinerra_operated_flight_auto_signing_v1';
 IF signer IS NULL OR length(signer)<64 THEN RAISE EXCEPTION 'FERRY_SIGNER_UNAVAILABLE';END IF;
 event_id:='acquisition-ferry-v1:'||physical||':'||phase;
 signature:=encode(extensions.hmac(convert_to(concat_ws(E'\n','airlinerra-acquisition-ferry-event-v1',o.airline_id::text,f.id::text,physical,phase,
 l.origin_airport_key,l.destination_airport_key,to_char(event_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),event_id),'UTF8'),convert_to(signer,'UTF8'),'sha256'),'hex');
 INSERT INTO airlinerra_game.section9_operated_flight_movements_v1(world_id,engine_event_id,event_hmac_sha256,airline_id,aircraft_inventory_id,
 acquisition_ferry_leg_id,schedule_version,weekly_entry,flight_local_date,flight_occurrence_id,phase,origin_airport_key,destination_airport_key,
 scheduled_departure_utc,scheduled_arrival_utc,actual_event_utc)
 VALUES(1,event_id,signature,o.airline_id,f.id,p_leg,1,1,(l.departure_utc AT TIME ZONE 'UTC')::date,physical,phase,l.origin_airport_key,l.destination_airport_key,l.departure_utc,l.arrival_utc,event_at);
 INSERT INTO airlinerra_game.section9_aircraft_current_position_v1(aircraft_inventory_id,world_id,airline_id,location_status,airport_key,current_flight_occurrence_id,
 last_event_utc,last_departure_utc,last_arrival_utc,last_engine_event_id)
 VALUES(f.id,1,o.airline_id,decision->>'newState',decision->>'newAirport',CASE WHEN phase='departed' THEN physical END,event_at,
 CASE WHEN phase='departed' THEN event_at ELSE pos.last_departure_utc END,CASE WHEN phase='arrived' THEN event_at ELSE pos.last_arrival_utc END,event_id)
 ON CONFLICT(aircraft_inventory_id) DO UPDATE SET location_status=excluded.location_status,airport_key=excluded.airport_key,
 current_flight_occurrence_id=excluded.current_flight_occurrence_id,last_event_utc=excluded.last_event_utc,last_departure_utc=excluded.last_departure_utc,
 last_arrival_utc=excluded.last_arrival_utc,last_engine_event_id=excluded.last_engine_event_id,updated_at=clock_timestamp()
 WHERE airlinerra_game.section9_aircraft_current_position_v1.airline_id=excluded.airline_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'FERRY_POSITION_WRITE_FAILED';END IF;
 IF phase='departed' THEN
  fuel:=airlinerra_game.section9_capture_verified_departure_fuel_v1(physical,event_id);
  IF fuel->>'fuelReceiptCreated' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FERRY_DEPARTURE_FUEL_NOT_RECORDED';END IF;
  UPDATE airlinerra_game.airlines SET cash_usd=cash_usd-l.cost_usd WHERE id=o.airline_id AND cash_usd>=l.cost_usd;
  IF NOT FOUND THEN RAISE EXCEPTION 'FERRY_CASH_CHANGED';END IF;
  INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES(o.airline_id,'EXPENSE',-l.cost_usd) RETURNING id INTO ledger_id;
  UPDATE airlinerra_game.acquisition_ferry_legs_v1 SET status='departed',expense_ledger_id=ledger_id WHERE id=p_leg;
 ELSE
  fuel:=airlinerra_game.section9_apply_verified_arrival_fuel_burn_once_v1(physical,event_id);
  IF fuel->>'fuelBurnRecorded' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FERRY_ARRIVAL_FUEL_NOT_RECORDED';END IF;
  usage:=airlinerra_game.section9_apply_arrival_airframe_usage_once_v1(physical);
  IF usage->>'usageApplied' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FERRY_USAGE_NOT_RECORDED';END IF;
  UPDATE airlinerra_game.acquisition_ferry_legs_v1 SET status='arrived' WHERE id=p_leg;
  IF NOT EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE order_id=l.order_id AND status<>'arrived') THEN
   IF l.destination_airport_key IS DISTINCT FROM i.destination_airport_key THEN RAISE EXCEPTION 'FERRY_FINAL_DESTINATION_MISMATCH';END IF;
   UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET status='ferry_arrived' WHERE order_id=l.order_id;
   UPDATE airlinerra_game.aircraft_acquisition_orders_v1 SET order_status='delivered_pending_inspection',delivery_due_at=event_at WHERE order_id=l.order_id AND order_status='awaiting_delivery';
   INSERT INTO airlinerra_game.aircraft_delivery_inspections_v1(order_id,aircraft_inventory_id) VALUES(l.order_id,f.id) ON CONFLICT(order_id) DO NOTHING;
  END IF;
 END IF;
 RETURN jsonb_build_object('status','ferry_'||phase,'physicalFlightId',physical,'cashDebited',phase='departed','costUsd',CASE WHEN phase='departed' THEN l.cost_usd ELSE 0 END);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.advance_acquisition_ferry_leg_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the existing delivery API, but permit inspection only after ferry arrival.
DO $patch$
DECLARE src text;
BEGIN
 src:=pg_get_functiondef('airlinerra_game.check_owned_aircraft_delivery_v1(uuid,uuid,uuid)'::regprocedure);
 IF position('i.order_id=requested.order_id) INTO transfer_required' IN src)=0 THEN RAISE EXCEPTION 'Delivery guard drift';END IF;
 EXECUTE replace(src,'i.order_id=requested.order_id) INTO transfer_required','i.order_id=requested.order_id AND i.status<>''ferry_arrived'') INTO transfer_required');
END $patch$;
-- Automatic bounded worker. Start no new departures while release is off;
-- existing airborne legs remain eligible for arrival. Per-item exception
-- subtransactions prevent one blocked aircraft stopping all later work.
ALTER TABLE airlinerra_game.acquisition_ferry_legs_v1 ADD COLUMN last_attempt_at timestamptz;
ALTER TABLE airlinerra_game.aircraft_acquisition_delivery_intents_v1 ADD COLUMN ferry_last_attempt_at timestamptz;
CREATE FUNCTION airlinerra_game.advance_acquisition_ferry_batch_v1(p_limit integer DEFAULT 10)
 RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE x record;r jsonb;results jsonb:='[]';n integer:=0;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'INVALID_FERRY_BATCH';END IF;
 IF NOT pg_try_advisory_xact_lock(583729,10056) THEN RETURN jsonb_build_object('status','ferry_worker_busy','results',results);END IF;
 FOR x IN SELECT l.id FROM airlinerra_game.acquisition_ferry_legs_v1 l
 WHERE (l.status='departed' AND l.arrival_utc<=(airlinerra_game.section9_verified_berlin_game_hour_v1()->>'gameHourUtc')::timestamptz) OR (l.status='pending' AND EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_release_v1 WHERE world_id=1 AND enabled)
 AND NOT EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_legs_v1 earlier WHERE earlier.order_id=l.order_id AND earlier.leg_number<l.leg_number AND earlier.status<>'arrived'))
 ORDER BY CASE WHEN l.status='departed' THEN 0 ELSE 1 END,l.last_attempt_at NULLS FIRST,l.id LIMIT p_limit
 LOOP
  UPDATE airlinerra_game.acquisition_ferry_legs_v1 SET last_attempt_at=clock_timestamp() WHERE id=x.id;
  BEGIN r:=airlinerra_game.advance_acquisition_ferry_leg_v1(x.id);
  EXCEPTION WHEN OTHERS THEN r:=jsonb_build_object('status','ferry_leg_blocked','sqlstate',SQLSTATE);END;
  results:=results||jsonb_build_array(r||jsonb_build_object('legId',x.id));n:=n+1;
 END LOOP;
 IF n<p_limit AND EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_release_v1 WHERE world_id=1 AND enabled) THEN
  FOR x IN SELECT i.order_id FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 i WHERE i.status='quoted'
   ORDER BY i.ferry_last_attempt_at NULLS FIRST,i.order_id LIMIT p_limit-n
  LOOP
   UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET ferry_last_attempt_at=clock_timestamp() WHERE order_id=x.order_id;
   BEGIN r:=airlinerra_game.reserve_acquisition_ferry_v1(x.order_id);
   EXCEPTION WHEN OTHERS THEN r:=jsonb_build_object('status','ferry_reservation_blocked','sqlstate',SQLSTATE);END;
   results:=results||jsonb_build_array(r||jsonb_build_object('orderId',x.order_id));
  END LOOP;
 END IF;
 RETURN jsonb_build_object('status','ferry_batch_checked','results',results);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.advance_acquisition_ferry_batch_v1(integer) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION airlinerra_game.run_acquisition_ferry_cycle_v1()
 RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE n integer:=0;r jsonb;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 IF NOT pg_try_advisory_xact_lock(583729,10057) THEN RETURN jsonb_build_object('status','ferry_cycle_busy');END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_release_v1 WHERE world_id=1 AND enabled) THEN n:=airlinerra_game.plan_acquisition_transfers_v1(10);END IF;
 r:=airlinerra_game.advance_acquisition_ferry_batch_v1(10);
 RETURN jsonb_build_object('status','ferry_cycle_checked','planned',n,'execution',r);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.run_acquisition_ferry_cycle_v1() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
