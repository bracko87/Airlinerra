-- Disposable fixture for AIR-006. Shared engine boundaries simulated except
-- the real movement transition and arrival airframe usage functions below.
ALTER TABLE airlinerra_game.airline_ledger DROP CONSTRAINT airline_ledger_entry_kind_check;
ALTER TABLE airlinerra_game.airline_ledger ADD CHECK(entry_kind IN ('AIRCRAFT_AUCTION_HOLD','AIRCRAFT_AUCTION_REFUND','AIRCRAFT_PURCHASE','AIRCRAFT_LEASE','ADJUSTMENT','EXPENSE'));
ALTER TABLE airlinerra_game.aircraft_maintenance_state_v1 ADD COLUMN verified_tracking_started_utc timestamptz,
 ADD COLUMN tracked_flight_hours numeric(12,2),ADD COLUMN tracked_flight_cycles bigint,ADD COLUMN tracking_source text,ADD COLUMN updated_at timestamptz;
CREATE TABLE airlinerra_game.section9_operated_flight_movements_v1(
 world_id smallint,engine_event_id text PRIMARY KEY,event_hmac_sha256 text,airline_id uuid,aircraft_inventory_id uuid,
 schedule_id uuid,relocation_trip_id uuid,storage_request_id uuid,storage_reactivation boolean DEFAULT false,
 schedule_version integer,weekly_entry integer,flight_local_date date,flight_occurrence_id text,phase text,origin_airport_key text,destination_airport_key text,
 scheduled_departure_utc timestamptz,scheduled_arrival_utc timestamptz,actual_event_utc timestamptz,source_kind text DEFAULT 'signed_operated_game_flight_v1',
 UNIQUE(flight_occurrence_id,phase),CONSTRAINT section9_movement_exact_parent_v3 CHECK(num_nonnulls(schedule_id,relocation_trip_id,storage_request_id)=1));
CREATE TABLE airlinerra_game.section9_aircraft_current_position_v1(
 aircraft_inventory_id uuid PRIMARY KEY,world_id smallint,airline_id uuid,location_status text,airport_key text,current_flight_occurrence_id text,
 last_event_utc timestamptz,last_departure_utc timestamptz,last_arrival_utc timestamptz,last_engine_event_id text REFERENCES airlinerra_game.section9_operated_flight_movements_v1(engine_event_id),updated_at timestamptz);
CREATE TABLE airlinerra_game.section9_arrived_aircraft_usage_receipts_v1(physical_flight_id text PRIMARY KEY,airline_id uuid,aircraft_inventory_id uuid,arrived_engine_event_id text,departed_engine_event_id text,elapsed_flight_hours numeric,flight_cycles integer);
CREATE TABLE airlinerra_game.section9_activation_release_policy_v1(world_id smallint,release_state text);
CREATE TABLE airlinerra_game.section9_trusted_execution_release_policy_v1(world_id smallint,release_state text);
CREATE TABLE airlinerra_game.section9_flight_engine_readiness_audit_v1(world_id smallint,trusted_flight_execution_release text,fuel_transaction_release text,automatic_flight_and_fuel_settlement_enabled boolean);
INSERT INTO airlinerra_game.section9_activation_release_policy_v1 VALUES(1,'enabled');
INSERT INTO airlinerra_game.section9_trusted_execution_release_policy_v1 VALUES(1,'enabled');
INSERT INTO airlinerra_game.section9_flight_engine_readiness_audit_v1 VALUES(1,'ACTIVATED','ACTIVATED',true);
CREATE SCHEMA vault;
CREATE TABLE vault.decrypted_secrets(name text,decrypted_secret text);
INSERT INTO vault.decrypted_secrets VALUES('airlinerra_operated_flight_auto_signing_v1',repeat('fixture-key-',8));
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE FUNCTION airlinerra_game.section9_verified_berlin_game_hour_v1() RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('authoritativeGameHourAvailable',true,'gameHourUtc',t) FROM airlinerra_game.fixture_clock $$;
CREATE FUNCTION airlinerra_game.section5_universal_route_restriction_gate_v1(smallint,text,text,bigint,timestamptz,timestamptz,text,text) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"gameHardBlocked":false}'::jsonb $$;
CREATE FUNCTION airlinerra_game.section9_game_route_restrictions_valid_v1(text,text,jsonb) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION airlinerra_game.section9_relocation_leg_evidence_v1(text) RETURNS TABLE(airline_id uuid,aircraft_inventory_id uuid,owner_player_id uuid,configuration_id bigint,origin_airport_key text,destination_airport_key text,departure_utc timestamptz,arrival_utc timestamptz) LANGUAGE sql AS $$ SELECT NULL::uuid,NULL::uuid,NULL::uuid,NULL::bigint,NULL::text,NULL::text,NULL::timestamptz,NULL::timestamptz WHERE false $$;
CREATE FUNCTION airlinerra_game.aircraft_storage_fuel_leg_lookup_v1(p_physical text)
 RETURNS TABLE(airline_id uuid,aircraft_inventory_id uuid,owner_player_id uuid,configuration_id bigint,origin_airport_key text,destination_airport_key text,departure_utc timestamptz,arrival_utc timestamptz,is_storage boolean,storage_purpose text)
 LANGUAGE sql STABLE AS $$
 SELECT l.*,false,NULL::text FROM airlinerra_game.section9_relocation_leg_evidence_v1(p_physical) l WHERE false
 AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_relocation_leg_evidence_v1(p_physical));
 $$;
CREATE FUNCTION airlinerra_game.section9_auto_supply_game_only_fuel_v1(p_physical_flight_id text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE flight record;pos jsonb:='{}';
BEGIN
 SELECT * INTO flight FROM airlinerra_game.aircraft_storage_fuel_leg_lookup_v1(p_physical_flight_id);
 IF NOT FOUND THEN RETURN '{"status":"no_evidence"}';END IF;
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 WHERE aircraft_inventory_id=flight.aircraft_inventory_id) THEN
 IF pos->>'verified' IS DISTINCT FROM 'true'
    OR pos->>'atGroundAirport' IS DISTINCT FROM 'true'
    OR pos->>'airportKey' IS DISTINCT FROM flight.origin_airport_key
    OR pos->>'status' IS DISTINCT FROM 'verified_original_game_starter_position'
   THEN RETURN '{"status":"blocked_unverified_aircraft_fuel_starter_location"}';END IF;
 END IF;
 RETURN '{"status":"game_only_auto_fuel_supply_recorded"}';
END $$;
CREATE FUNCTION airlinerra_game.section9_verify_game_fuel_before_departure_v1(text) RETURNS jsonb LANGUAGE sql AS $$ SELECT CASE WHEN EXISTS(SELECT 1 FROM airlinerra_game.aircraft_storage_fuel_leg_lookup_v1($1)) THEN '{"fuelVerifiedForGame":true,"plannedTripBurnKg":10000}'::jsonb ELSE '{"fuelVerifiedForGame":false}'::jsonb END $$;
CREATE FUNCTION airlinerra_game.section9_capture_verified_departure_fuel_v1(text,text) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('fuelReceiptCreated',EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 WHERE flight_occurrence_id=$1 AND engine_event_id=$2 AND phase='departed')) $$;
CREATE FUNCTION airlinerra_game.section9_apply_verified_arrival_fuel_burn_once_v1(text,text) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('fuelBurnRecorded',EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 WHERE flight_occurrence_id=$1 AND engine_event_id=$2 AND phase='arrived')) $$;
CREATE OR REPLACE FUNCTION airlinerra_game.section9_aircraft_movement_decision_v1(p_phase text, p_state text, p_current_airport text, p_current_occurrence text, p_last_event_utc timestamp with time zone, p_last_departure_utc timestamp with time zone, p_origin text, p_destination text, p_occurrence text, p_event_utc timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
DECLARE reason text;
BEGIN
 IF p_phase IS NULL OR p_phase NOT IN ('departed','arrived') OR
  p_state IS NULL OR p_state NOT IN ('grounded','in_flight') OR
  p_origin IS NULL OR p_destination IS NULL OR
  p_origin=p_destination OR p_occurrence IS NULL OR
  p_event_utc IS NULL OR
  (p_event_utc AT TIME ZONE 'UTC')::date NOT BETWEEN DATE '2000-01-01' AND DATE '2199-12-31'
 THEN RAISE EXCEPTION USING ERRCODE='22023',
  MESSAGE='SECTION9_INVALID_MOVEMENT_TRANSITION';END IF;
 reason:=CASE
  WHEN p_last_event_utc IS NOT NULL AND p_event_utc<=p_last_event_utc
   THEN 'NON_MONOTONIC_AIRCRAFT_EVENT'
  WHEN p_phase='departed' AND p_state='in_flight'
   THEN 'AIRCRAFT_ALREADY_IN_FLIGHT'
  WHEN p_phase='departed' AND p_state='grounded'
   AND p_current_airport IS DISTINCT FROM p_origin
   THEN 'AIRCRAFT_AT_WRONG_AIRPORT'
  WHEN p_phase='arrived' AND p_state<>'in_flight'
   THEN 'AIRCRAFT_HAS_NO_DEPARTURE'
  WHEN p_phase='arrived' AND
   p_current_occurrence IS DISTINCT FROM p_occurrence
   THEN 'ARRIVAL_NOT_FOR_CURRENT_FLIGHT'
  WHEN p_phase='arrived' AND
   (p_last_departure_utc IS NULL OR
    p_event_utc<=p_last_departure_utc)
   THEN 'ARRIVAL_NOT_AFTER_DEPARTURE'
  ELSE NULL END;
 IF reason IS NOT NULL THEN
  RETURN jsonb_build_object('allowed',false,'reason',reason,
   'newState',NULL,'newAirport',NULL);
 END IF;
 RETURN jsonb_build_object('allowed',true,'reason','ok',
  'newState',CASE WHEN p_phase='departed' THEN 'in_flight'
                 ELSE 'grounded' END,
  'newAirport',CASE WHEN p_phase='departed' THEN NULL
                   ELSE p_destination END);
END $function$

;
CREATE OR REPLACE FUNCTION airlinerra_game.section9_apply_arrival_airframe_usage_once_v1(p_physical_flight_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
DECLARE
 departure record;arrival record;state_row record;existing record;
 hours_to_add numeric(10,3);
 affected integer:=0;
 hour_proof jsonb;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_TRUSTED_AIRFRAME_USAGE_ENGINE_ONLY';END IF;
 IF p_physical_flight_id IS NULL OR length(p_physical_flight_id)<40
  OR length(p_physical_flight_id)>140
 THEN RAISE EXCEPTION USING ERRCODE='22023',
   MESSAGE='SECTION9_INVALID_FLIGHT_USAGE_ID';END IF;
 hour_proof:=airlinerra_game.section9_verified_berlin_game_hour_v1();
 IF hour_proof->>'authoritativeGameHourAvailable' IS DISTINCT FROM 'true'
 THEN RETURN jsonb_build_object('status','blocked_unverified_airframe_game_hour',
  'usageApplied',false,'ledgerPosted',false);END IF;

 SELECT * INTO arrival FROM airlinerra_game.section9_operated_flight_movements_v1
 WHERE flight_occurrence_id=p_physical_flight_id AND phase='arrived';
 SELECT * INTO departure FROM airlinerra_game.section9_operated_flight_movements_v1
 WHERE flight_occurrence_id=p_physical_flight_id AND phase='departed';
 IF arrival.engine_event_id IS NULL OR departure.engine_event_id IS NULL
 OR arrival.world_id<>1 OR departure.world_id<>1
 OR arrival.source_kind<>'signed_operated_game_flight_v1'
 OR departure.source_kind<>'signed_operated_game_flight_v1'
 OR arrival.airline_id IS DISTINCT FROM departure.airline_id
 OR arrival.aircraft_inventory_id IS DISTINCT FROM departure.aircraft_inventory_id
 OR arrival.schedule_id IS DISTINCT FROM departure.schedule_id
 OR arrival.schedule_version IS DISTINCT FROM departure.schedule_version
 OR arrival.actual_event_utc<=departure.actual_event_utc
 OR arrival.actual_event_utc>(hour_proof->>'gameHourUtc')::timestamptz
 OR arrival.actual_event_utc>departure.actual_event_utc+interval '72 hours'
 THEN RETURN jsonb_build_object('status','blocked_unverified_arrival_and_departure',
  'usageApplied',false,'ledgerPosted',false);END IF;
 hours_to_add:=round(
  extract(epoch FROM(arrival.actual_event_utc-departure.actual_event_utc))/3600,3);
 IF hours_to_add<=0 OR hours_to_add>72 THEN
  RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_INVALID_AIRFRAME_TIME';END IF;

 SELECT * INTO state_row
 FROM airlinerra_game.aircraft_maintenance_state_v1
 WHERE aircraft_inventory_id=arrival.aircraft_inventory_id
  AND airline_id=arrival.airline_id FOR UPDATE;
 IF NOT FOUND OR state_row.verified_tracking_started_utc IS NULL
 OR state_row.tracked_flight_hours IS NULL
 OR state_row.tracked_flight_cycles IS NULL
 OR state_row.tracked_flight_hours<0
 OR state_row.tracked_flight_cycles<0
 THEN RETURN jsonb_build_object('status','blocked_missing_initial_airframe_tracking',
  'usageApplied',false,'ledgerPosted',false);END IF;
 SELECT * INTO existing
 FROM airlinerra_game.section9_arrived_aircraft_usage_receipts_v1
 WHERE physical_flight_id=p_physical_flight_id FOR UPDATE;
 IF FOUND THEN
  IF existing.airline_id IS DISTINCT FROM arrival.airline_id
   OR existing.aircraft_inventory_id IS DISTINCT FROM arrival.aircraft_inventory_id
   OR existing.arrived_engine_event_id IS DISTINCT FROM arrival.engine_event_id
   OR existing.departed_engine_event_id IS DISTINCT FROM departure.engine_event_id
   OR existing.elapsed_flight_hours IS DISTINCT FROM hours_to_add
  THEN RAISE EXCEPTION USING ERRCODE='23505',
   MESSAGE='SECTION9_REPLAYED_AIRFRAME_USAGE_INCONSISTENT';END IF;
  RETURN jsonb_build_object('status','airframe_usage_already_applied',
    'flightOccurrenceId',p_physical_flight_id,
    'usageApplied',false,'replayed',true,
    'flightHoursAddedNow',0,'flightCyclesAddedNow',0,
    'ledgerPosted',false);
 END IF;

 INSERT INTO airlinerra_game.section9_arrived_aircraft_usage_receipts_v1(
 physical_flight_id,airline_id,aircraft_inventory_id,
 arrived_engine_event_id,departed_engine_event_id,
 elapsed_flight_hours,flight_cycles
 ) VALUES(p_physical_flight_id,arrival.airline_id,arrival.aircraft_inventory_id,
 arrival.engine_event_id,departure.engine_event_id,hours_to_add,1);
 UPDATE airlinerra_game.aircraft_maintenance_state_v1
 SET tracked_flight_hours=tracked_flight_hours+hours_to_add,
     tracked_flight_cycles=tracked_flight_cycles+1,
     updated_at=clock_timestamp()
 WHERE aircraft_inventory_id=arrival.aircraft_inventory_id
 AND airline_id=arrival.airline_id
 AND tracked_flight_hours IS NOT NULL
 AND tracked_flight_cycles IS NOT NULL;
 GET DIAGNOSTICS affected=ROW_COUNT;
 IF affected<>1 THEN RAISE EXCEPTION USING ERRCODE='42501',
 MESSAGE='SECTION9_AIRFRAME_COUNTER_UPDATE_UNCONFIRMED_ROLLBACK';END IF;
 RETURN jsonb_build_object('status','arrived_airframe_usage_recorded_once',
   'flightOccurrenceId',p_physical_flight_id,
   'usageApplied',true,'replayed',false,
   'flightHoursAddedNow',hours_to_add,'flightCyclesAddedNow',1,
   'trackedFlightHoursTotal',state_row.tracked_flight_hours+hours_to_add,
   'trackedCyclesTotal',state_row.tracked_flight_cycles+1,
   'aircraftMaintenanceRecheckRequired',true,
   'ledgerPosted',false);
END $function$

;
CREATE OR REPLACE FUNCTION airlinerra_game.section9_capture_approved_delivery_position_v1(p_airline uuid, p_aircraft uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
DECLARE w record;c record; aircraft record;source record;existing record;
 inserted integer;
BEGIN
 IF p_airline IS NULL OR p_aircraft IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='22023',
   MESSAGE='SECTION9_INVALID_DELIVERY_POSITION_SOURCE';END IF;
 SELECT state,opens_at INTO w FROM public.airlinerra_game_worlds
 WHERE id=1 FOR SHARE;
 SELECT * INTO c FROM airlinerra_game.holding_world_clock_v1
 WHERE world_id=1 FOR SHARE;
 IF w.state IS DISTINCT FROM 'active' OR
   w.opens_at IS NULL OR w.opens_at>clock_timestamp() OR
   c.clock_source IS DISTINCT FROM 'authoritative_game_engine' OR
   c.confirmed_game_date IS NULL OR c.last_verified_at IS NULL OR
   length(coalesce(c.engine_proof_ref,''))<12
 THEN RETURN jsonb_build_object(
   'status','blocked_unverified_world_clock',
   'deliveryPositionRecorded',false,
   'currentLocationVerified',false,
   'flightActivationReleased',false);END IF;
 SELECT id,airline_id,configuration_id,registration,fleet_status
 INTO aircraft
 FROM airlinerra_game.airline_aircraft_inventory
 WHERE id=p_aircraft AND airline_id=p_airline FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_AIRCRAFT_NOT_OWNED_BY_AIRLINE';END IF;
 IF aircraft.fleet_status<>'in_service' THEN
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_DELIVERY_AIRCRAFT_NOT_IN_SERVICE';END IF;
 SELECT o.order_id,o.aircraft_inventory_id,o.airline_id,
  o.delivery_home_airport_key,o.delivery_due_at,
  o.configuration_id,o.registration,
  i.inspection_id,i.reviewed_at,i.reviewer_reference
 INTO source
 FROM airlinerra_game.aircraft_acquisition_orders_v1 o
 JOIN airlinerra_game.aircraft_delivery_inspections_v1 i
  ON i.order_id=o.order_id
   AND i.aircraft_inventory_id=o.aircraft_inventory_id
 JOIN airlinerra_game.aircraft_acquisition_offers_v1 approved_offer
  ON approved_offer.offer_id=o.offer_id
   AND approved_offer.world_id=o.world_id
   AND approved_offer.configuration_id=o.configuration_id
   AND approved_offer.transaction_type=o.transaction_type
   AND approved_offer.offer_status IN ('published','retired')
   AND approved_offer.pricing_basis LIKE 'AIRLINERRA_GAME_BALANCE_V1:%'
 WHERE o.world_id=1 AND o.airline_id=p_airline
  AND o.aircraft_inventory_id=p_aircraft
  AND o.order_status='delivered_pending_inspection'
  AND o.delivery_due_at<=clock_timestamp()
  AND i.inspection_status='approved'
  AND i.reviewed_at IS NOT NULL AND i.reviewed_at<=clock_timestamp()
  AND length(coalesce(i.reviewer_reference,''))>=8
 FOR SHARE OF o,i;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_APPROVED_DELIVERY_INSPECTION_REQUIRED';END IF;
 IF source.configuration_id IS DISTINCT FROM aircraft.configuration_id OR
  source.registration IS DISTINCT FROM aircraft.registration THEN
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_DELIVERY_AIRCRAFT_IDENTITY_CHANGED';END IF;
 INSERT INTO airlinerra_game.section9_aircraft_delivery_position_v1(
  world_id,aircraft_inventory_id,airline_id,acquisition_order_id,
  inspection_id,airport_key,anchored_game_date,reviewer_reference,
  inspection_reviewed_at)
 VALUES(1,p_aircraft,p_airline,source.order_id,source.inspection_id,
  source.delivery_home_airport_key,c.confirmed_game_date,
  source.reviewer_reference,source.reviewed_at)
 ON CONFLICT(aircraft_inventory_id) DO NOTHING;
 GET DIAGNOSTICS inserted=ROW_COUNT;
 SELECT * INTO existing
 FROM airlinerra_game.section9_aircraft_delivery_position_v1
 WHERE aircraft_inventory_id=p_aircraft;
 IF NOT FOUND OR existing.airline_id IS DISTINCT FROM p_airline OR
   existing.acquisition_order_id IS DISTINCT FROM source.order_id OR
   existing.inspection_id IS DISTINCT FROM source.inspection_id OR
   existing.airport_key IS DISTINCT FROM source.delivery_home_airport_key OR
   existing.reviewer_reference IS DISTINCT FROM source.reviewer_reference OR
   existing.inspection_reviewed_at IS DISTINCT FROM source.reviewed_at
 THEN RAISE EXCEPTION USING ERRCODE='23505',
  MESSAGE='SECTION9_DELIVERY_POSITION_SOURCE_CONFLICT';END IF;
 RETURN jsonb_build_object(
  'status',CASE WHEN inserted=1 THEN 'approved_delivery_position_recorded'
    ELSE 'approved_delivery_position_replayed' END,
  'aircraftInventoryId',p_aircraft,
  'airportKey',existing.airport_key,
  'anchoredGameDate',existing.anchored_game_date,
  'deliveryPositionRecorded',true,
  'currentLocationVerified',false,
  'flightActivationReleased',false,'bookingsCreated',false,
  'ledgerPosted',false);
END $function$

;
CREATE OR REPLACE FUNCTION airlinerra_game.section9_sync_approved_delivery_positions_v1(p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
DECLARE s record; outcome jsonb;done integer:=0;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
  RAISE EXCEPTION USING ERRCODE='22023',
   MESSAGE='SECTION9_INVALID_DELIVERY_SYNC_BATCH';END IF;
 IF NOT EXISTS(
  SELECT 1 FROM public.airlinerra_game_worlds
  WHERE id=1 AND state='active' AND opens_at<=clock_timestamp()
 ) OR NOT EXISTS(
  SELECT 1 FROM airlinerra_game.holding_world_clock_v1
  WHERE world_id=1 AND clock_source='authoritative_game_engine'
   AND confirmed_game_date IS NOT NULL
   AND length(coalesce(engine_proof_ref,''))>=12
   AND last_verified_at IS NOT NULL
 ) THEN
  RETURN jsonb_build_object('status','blocked_unverified_world_clock',
   'recorded',0,'readOnlyCommercialFlights',true,
   'bookingsCreated',false,'ledgerPosted',false);
 END IF;
 FOR s IN SELECT o.airline_id,o.aircraft_inventory_id
  FROM airlinerra_game.aircraft_acquisition_orders_v1 o
  JOIN airlinerra_game.aircraft_delivery_inspections_v1 i
   ON i.order_id=o.order_id
    AND i.aircraft_inventory_id=o.aircraft_inventory_id
  JOIN airlinerra_game.aircraft_acquisition_offers_v1 approved_offer
   ON approved_offer.offer_id=o.offer_id
    AND approved_offer.world_id=o.world_id
    AND approved_offer.configuration_id=o.configuration_id
    AND approved_offer.transaction_type=o.transaction_type
    AND approved_offer.offer_status IN ('published','retired')
    AND approved_offer.pricing_basis LIKE 'AIRLINERRA_GAME_BALANCE_V1:%'
  WHERE o.world_id=1 AND o.order_status='delivered_pending_inspection'
   AND o.delivery_due_at<=clock_timestamp()
   AND i.inspection_status='approved'
   AND i.reviewed_at<=clock_timestamp()
   AND length(coalesce(i.reviewer_reference,''))>=8
   AND NOT EXISTS(
    SELECT 1 FROM airlinerra_game.section9_aircraft_delivery_position_v1 p
    WHERE p.aircraft_inventory_id=o.aircraft_inventory_id)
  ORDER BY o.created_at,o.order_id LIMIT p_limit
  LOOP
  outcome:=airlinerra_game.section9_capture_approved_delivery_position_v1(
   s.airline_id,s.aircraft_inventory_id);
  IF outcome->>'status'='approved_delivery_position_recorded'
  THEN done:=done+1;END IF;
 END LOOP;
 RETURN jsonb_build_object('status','delivery_position_batch_processed',
  'recorded',done,'maxBatch',p_limit,
  'readOnlyCommercialFlights',true,'bookingsCreated',false,
  'ledgerPosted',false);
END $function$

;
CREATE OR REPLACE FUNCTION airlinerra_game.section9_owned_aircraft_delivery_position_preview_v1(p_player uuid, p_airline uuid, p_schedule uuid, p_from date, p_days integer DEFAULT 28)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
DECLARE target record; proof record; first_leg record; starter jsonb;
 schedules integer; search_from date; scan_end date;
 invalid_entries integer; unknown_timezone integer;
BEGIN
 IF p_player IS NULL OR p_airline IS NULL OR p_schedule IS NULL OR
  p_from IS NULL OR p_from NOT BETWEEN DATE '2000-01-01' AND DATE '2199-12-01'
  OR p_days NOT BETWEEN 7 AND 42
 THEN RAISE EXCEPTION USING ERRCODE='22023',
  MESSAGE='SECTION9_INVALID_DELIVERY_POSITION_PREVIEW';END IF;
 SELECT d.id,d.airline_id,d.aircraft_inventory_id,d.configuration_id,
  d.origin_airport_key,d.version,
  f.registration,f.fleet_status,f.configuration_id AS fleet_configuration,
  w.state AS world_state,clock.clock_source,
  clock.confirmed_game_date
 INTO target
 FROM airlinerra_game.airline_flight_schedule_drafts_v1 d
 JOIN airlinerra_game.airlines a
  ON a.id=d.airline_id AND a.owner_player_id=p_player AND a.world_id=1
 JOIN airlinerra_game.airline_aircraft_inventory f
  ON f.id=d.aircraft_inventory_id AND f.airline_id=a.id
 JOIN public.airlinerra_game_worlds w ON w.id=a.world_id
 LEFT JOIN airlinerra_game.holding_world_clock_v1 clock
  ON clock.world_id=a.world_id
 WHERE d.id=p_schedule AND d.airline_id=p_airline AND d.world_id=1;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_DELIVERY_POSITION_SCHEDULE_NOT_OWNED';END IF;

 SELECT anchor.aircraft_inventory_id,anchor.airline_id,
  anchor.acquisition_order_id,anchor.inspection_id,
  anchor.airport_key,anchor.anchored_game_date,
  anchor.inspection_reviewed_at,
  o.order_status,i.inspection_status,
  i.reviewed_at,i.reviewer_reference
 INTO proof
 FROM airlinerra_game.section9_aircraft_delivery_position_v1 anchor
 JOIN airlinerra_game.aircraft_acquisition_orders_v1 o
  ON o.order_id=anchor.acquisition_order_id
  AND o.airline_id=anchor.airline_id
  AND o.aircraft_inventory_id=anchor.aircraft_inventory_id
 JOIN airlinerra_game.aircraft_delivery_inspections_v1 i
  ON i.inspection_id=anchor.inspection_id AND i.order_id=o.order_id
 JOIN airlinerra_game.aircraft_acquisition_offers_v1 approved_offer
  ON approved_offer.offer_id=o.offer_id
   AND approved_offer.world_id=o.world_id
   AND approved_offer.configuration_id=o.configuration_id
   AND approved_offer.transaction_type=o.transaction_type
   AND approved_offer.offer_status IN ('published','retired')
   AND approved_offer.pricing_basis LIKE 'AIRLINERRA_GAME_BALANCE_V1:%'
 WHERE anchor.aircraft_inventory_id=target.aircraft_inventory_id
  AND anchor.airline_id=p_airline
  AND o.delivery_home_airport_key=anchor.airport_key
  AND o.registration=target.registration
  AND o.configuration_id=target.configuration_id
  AND i.inspection_status='approved'
  AND i.reviewed_at=anchor.inspection_reviewed_at
  AND i.reviewer_reference=anchor.reviewer_reference
  AND o.order_status='delivered_pending_inspection';
 -- A one-time original starter allocation is not a purchase or inspection.
 IF NOT FOUND THEN
  starter:=airlinerra_game.section9_starter_origin_evidence_v1(
   p_airline,target.aircraft_inventory_id,p_from);
  IF starter->>'verified'='true' THEN
   SELECT target.aircraft_inventory_id AS aircraft_inventory_id,
    starter->>'airportKey' AS airport_key,
    (starter->>'assignedGameDate')::date AS anchored_game_date,
    NULL::text AS inspection_status
   INTO proof;
  END IF;
 END IF;
 SELECT count(*) INTO schedules
 FROM airlinerra_game.airline_flight_schedule_drafts_v1 d
 WHERE d.world_id=1 AND d.airline_id=p_airline
  AND d.aircraft_inventory_id=target.aircraft_inventory_id;
 IF schedules>250 THEN RAISE EXCEPTION USING ERRCODE='22023',
  MESSAGE='SECTION9_POSITION_SCHEDULES_REQUIRE_SHARDING';END IF;

 -- To test the initial departure, scan from the immutable delivery date,
 -- not from a user-supplied arbitrary later date that could skip flights.
 search_from:=coalesce(proof.anchored_game_date,p_from);
 scan_end:=least(search_from+42,DATE '2199-12-31');

 WITH routes AS MATERIALIZED(
  SELECT s.id,s.origin_airport_key,s.weekly_schedule,
    s.reference_departure_utc,s.reference_arrival_utc,
    tz.timezone_iana,validtz.name AS safe_tz
  FROM airlinerra_game.airline_flight_schedule_drafts_v1 s
  LEFT JOIN airlinerra_game.airport_reference_profiles tz
   ON tz.world_id=1 AND tz.airport_key=s.origin_airport_key
  LEFT JOIN pg_catalog.pg_timezone_names validtz
   ON validtz.name=tz.timezone_iana
  WHERE s.world_id=1 AND s.airline_id=p_airline
   AND s.aircraft_inventory_id=target.aircraft_inventory_id
 ), items AS MATERIALIZED(
  SELECT r.*,e.ordinality::int AS weekly_entry,
   e.item->>'day' AS weekday_text,e.item->>'time' AS hhmm,
   (jsonb_typeof(e.item)='object'
    AND coalesce(e.item->>'day','')~'^[0-6]$'
    AND coalesce(e.item->>'time','')~
     '^([01][0-9]|2[0-3]):[0-5][0-9]$') AS entry_ok
  FROM routes r CROSS JOIN LATERAL
   jsonb_array_elements(r.weekly_schedule) WITH ORDINALITY AS e(item,ordinality)
 ), departures AS MATERIALIZED(
  SELECT q.id,q.origin_airport_key,q.weekly_entry,
   day_value::date AS local_date,
   day_value::date+q.hhmm::time AS local_timestamp,
   ((day_value::date+q.hhmm::time) AT TIME ZONE q.safe_tz) AS departure_utc,
   q.safe_tz
  FROM items q
  CROSS JOIN LATERAL generate_series(
   search_from::timestamp,scan_end::timestamp,interval '1 day') AS day_value
  WHERE q.entry_ok AND q.safe_tz IS NOT NULL
    AND (q.weekday_text)::int=
     extract(isodow from day_value)::int-1
 ), flagged AS MATERIALIZED(
  SELECT d.*, (
   (d.departure_utc AT TIME ZONE d.safe_tz)
      IS DISTINCT FROM d.local_timestamp
   OR ((d.departure_utc-interval '1 hour') AT TIME ZONE d.safe_tz)
      =d.local_timestamp
   OR ((d.departure_utc+interval '1 hour') AT TIME ZONE d.safe_tz)
      =d.local_timestamp) AS invalid_local_time
  FROM departures d
 )
 SELECT id,origin_airport_key,weekly_entry,local_date,
  departure_utc,invalid_local_time INTO first_leg
 FROM flagged ORDER BY departure_utc,id,weekly_entry LIMIT 1;

 WITH routes AS MATERIALIZED(
  SELECT s.weekly_schedule,
    tz.timezone_iana,v.name AS valid_tz
  FROM airlinerra_game.airline_flight_schedule_drafts_v1 s
  LEFT JOIN airlinerra_game.airport_reference_profiles tz
   ON tz.world_id=1 AND tz.airport_key=s.origin_airport_key
  LEFT JOIN pg_catalog.pg_timezone_names v ON v.name=tz.timezone_iana
  WHERE s.world_id=1 AND s.airline_id=p_airline
   AND s.aircraft_inventory_id=target.aircraft_inventory_id
 ), items AS (
  SELECT jsonb_typeof(e.item)='object'
    AND coalesce(e.item->>'day','')~'^[0-6]$'
    AND coalesce(e.item->>'time','')~
       '^([01][0-9]|2[0-3]):[0-5][0-9]$' AS ok
  FROM routes r CROSS JOIN LATERAL
    jsonb_array_elements(r.weekly_schedule) AS e(item)
 )
 SELECT count(*) FILTER(WHERE ok IS NOT TRUE)::int
 INTO invalid_entries FROM items;
 SELECT count(*)::int INTO unknown_timezone FROM
 airlinerra_game.airline_flight_schedule_drafts_v1 s
 LEFT JOIN airlinerra_game.airport_reference_profiles tz
  ON tz.world_id=1 AND tz.airport_key=s.origin_airport_key
 LEFT JOIN pg_catalog.pg_timezone_names validtz
  ON validtz.name=tz.timezone_iana
 WHERE s.world_id=1 AND s.airline_id=p_airline
   AND s.aircraft_inventory_id=target.aircraft_inventory_id
   AND validtz.name IS NULL;

 RETURN jsonb_build_object(
  'status',CASE WHEN proof.aircraft_inventory_id IS NULL
    THEN 'delivery_anchor_missing'
   WHEN target.world_state<>'active'
    OR target.clock_source<>'authoritative_game_engine'
    OR target.confirmed_game_date IS NULL
    THEN 'world_clock_not_verified'
   WHEN target.fleet_status<>'in_service'
    OR target.fleet_configuration<>target.configuration_id
    THEN 'aircraft_not_in_service'
   WHEN invalid_entries>0 OR unknown_timezone>0
    THEN 'timetable_evidence_incomplete'
   WHEN first_leg.id IS NULL THEN 'no_initial_departure_in_42_days'
   WHEN first_leg.invalid_local_time THEN 'invalid_initial_departure_time'
   WHEN proof.airport_key<>first_leg.origin_airport_key
    THEN 'first_departure_airport_mismatch'
   ELSE 'delivery_matches_first_planned_departure'
   END,
  'scheduleId',p_schedule,'aircraftInventoryId',target.aircraft_inventory_id,
  'deliveryAnchorRecorded',proof.aircraft_inventory_id IS NOT NULL,
  'deliveryAirportKey',proof.airport_key,
  'deliveryGameDate',proof.anchored_game_date,
  'inspectionApproved',proof.inspection_status='approved',
  'starterAllocationVerified',coalesce(starter->>'verified','false')='true',
  'initialPositionSource',CASE
   WHEN starter->>'verified'='true' THEN 'original_starter_allocation'
   WHEN proof.aircraft_inventory_id IS NOT NULL THEN 'approved_acquisition_delivery'
   ELSE NULL END,
  'firstPlannedDepartureAirport',first_leg.origin_airport_key,
  'firstPlannedDepartureUtc',first_leg.departure_utc,
  'firstPlannedDepartureLocalDate',first_leg.local_date,
  'firstPlannedScheduleId',first_leg.id,
  'initialDepartureMatchesDelivery',
    CASE WHEN proof.aircraft_inventory_id IS NULL OR
      first_leg.id IS NULL OR
      first_leg.invalid_local_time OR invalid_entries>0 OR
      unknown_timezone>0 THEN NULL
    ELSE proof.airport_key=first_leg.origin_airport_key END,
  'invalidWeeklyEntries',invalid_entries,
  'unknownOriginTimezones',unknown_timezone,
  'movementHistoryVerified',false,
  'currentAircraftLocationVerified',false,
  'flightActivationReleased',false,
  'canActivateNormalFlight',false,'readOnly',true);
END $function$

;
