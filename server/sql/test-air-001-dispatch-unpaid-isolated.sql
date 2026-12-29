\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN IF current_database()<>'airlinerra_air001_test' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'LOCAL_ONLY'; END IF; END $$;
CREATE SCHEMA air001_dispatch_fixture;
CREATE SCHEMA air001_catalog_fixture;
-- Disposable PostgreSQL only. Execute the actual patched dispatcher.
-- All dependency functions below are explicit test doubles, not production writers.
DO $guard$ BEGIN IF current_database()<>'airlinerra_air001_test' THEN RAISE EXCEPTION 'disposable database required';END IF;END $guard$;
CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE SCHEMA air001_vault_fixture;
CREATE TABLE air001_vault_fixture.decrypted_secrets(name text,decrypted_secret text);
INSERT INTO air001_vault_fixture.decrypted_secrets VALUES('airlinerra_operated_flight_auto_signing_v1',repeat('synthetic-test-only-',4));
CREATE TABLE air001_dispatch_fixture.test_dispatch_mode(mode text,atomic boolean);
INSERT INTO air001_dispatch_fixture.test_dispatch_mode VALUES('ordinary',true);
CREATE TABLE air001_dispatch_fixture.section9_activation_release_policy_v1(world_id int,release_state text,crew_mode text,enabled_at timestamptz);
INSERT INTO air001_dispatch_fixture.section9_activation_release_policy_v1 VALUES(1,'enabled','deferred_phase1',now());
CREATE TABLE air001_dispatch_fixture.section9_trusted_execution_release_policy_v1(world_id int,release_state text,enabled_at timestamptz);
INSERT INTO air001_dispatch_fixture.section9_trusted_execution_release_policy_v1 VALUES(1,'enabled',now());
CREATE TABLE air001_dispatch_fixture.section9_flight_engine_readiness_audit_v1(world_id int,trusted_flight_execution_release text,fuel_transaction_release text,automatic_flight_and_fuel_settlement_enabled boolean);
INSERT INTO air001_dispatch_fixture.section9_flight_engine_readiness_audit_v1 VALUES(1,'ACTIVATED','ACTIVATED',true);
CREATE TABLE air001_dispatch_fixture.section9_delayed_crew_approval_release_v1(world_id int,automatic_dispatch_event_isolation_enabled boolean,automatic_normal_crew_enforcement_enabled boolean,binding_enabled boolean);
INSERT INTO air001_dispatch_fixture.section9_delayed_crew_approval_release_v1 VALUES(1,true,false,true);
CREATE TABLE air001_dispatch_fixture.section9_crew_movement_capture_release_v1(world_id int,capture_enabled boolean);
INSERT INTO air001_dispatch_fixture.section9_crew_movement_capture_release_v1 VALUES(1,true);
CREATE TABLE air001_dispatch_fixture.storage_commercial_binding_release_v1(world_id int,enabled boolean);
INSERT INTO air001_dispatch_fixture.storage_commercial_binding_release_v1 VALUES(1,true);
CREATE TABLE air001_dispatch_fixture.section9_dated_flight_occurrences_v1(id uuid,schedule_id uuid,airline_id uuid,aircraft_inventory_id uuid,schedule_version int,flight_local_date date,weekly_entry int,departure_utc timestamptz,arrival_utc timestamptz,booking_status text,booked_seats int,verified_passenger_seats int,origin_airport_key text,destination_airport_key text,world_id int,source_kind text);
INSERT INTO air001_dispatch_fixture.section9_dated_flight_occurrences_v1 VALUES('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004',1,'2026-11-27',1,'2026-11-27 12:00+00','2026-11-27 13:00+00','open',10,100,'AAA','BBB',1,'game_verified_saleable_schedule_v1');
CREATE TABLE air001_dispatch_fixture.airline_flight_schedule_drafts_v1(id uuid,airline_id uuid,version int,status text,operationally_verified boolean,reference_departure_utc timestamptz,reference_arrival_utc timestamptz,configuration_id bigint);
INSERT INTO air001_dispatch_fixture.airline_flight_schedule_drafts_v1 SELECT schedule_id,airline_id,1,'active',true,departure_utc,arrival_utc,1 FROM air001_dispatch_fixture.section9_dated_flight_occurrences_v1;
CREATE TABLE air001_dispatch_fixture.airline_aircraft_inventory(id uuid,airline_id uuid,fleet_status text,ownership_type text,configuration_id bigint);
INSERT INTO air001_dispatch_fixture.airline_aircraft_inventory SELECT aircraft_inventory_id,airline_id,'in_service','owned',1 FROM air001_dispatch_fixture.section9_dated_flight_occurrences_v1;
CREATE TABLE air001_catalog_fixture.aircraft_catalog_configuration_inventory(configuration_id bigint,use_type text);
INSERT INTO air001_catalog_fixture.aircraft_catalog_configuration_inventory VALUES(1,'passenger');
CREATE TABLE air001_dispatch_fixture.airlines(id uuid,owner_player_id uuid,home_airport_key text,world_id smallint NOT NULL DEFAULT 1);
INSERT INTO air001_dispatch_fixture.airlines(id,owner_player_id,home_airport_key) SELECT airline_id,'10000000-0000-4000-8000-000000000005','AAA' FROM air001_dispatch_fixture.section9_dated_flight_occurrences_v1;
CREATE TABLE air001_dispatch_fixture.airport_reference_profiles(world_id int,airport_key text,country_iso text);
INSERT INTO air001_dispatch_fixture.airport_reference_profiles VALUES(1,'AAA','DE'),(1,'BBB','DE');
CREATE TABLE air001_dispatch_fixture.section9_occurrence_capacity_inventory_v1(physical_flight_id text,passenger_capacity int,passengers_held int,schedule_version int,commercial_version int,departure_utc timestamptz,arrival_utc timestamptz);
INSERT INTO air001_dispatch_fixture.section9_occurrence_capacity_inventory_v1 SELECT schedule_id::text||':'||flight_local_date||':'||weekly_entry,100,10,1,1,departure_utc,arrival_utc FROM air001_dispatch_fixture.section9_dated_flight_occurrences_v1;
CREATE TABLE air001_dispatch_fixture.section9_route_commercial_plans_v1(schedule_id uuid,airline_id uuid,version int);
INSERT INTO air001_dispatch_fixture.section9_route_commercial_plans_v1 SELECT schedule_id,airline_id,1 FROM air001_dispatch_fixture.section9_dated_flight_occurrences_v1;
CREATE TABLE air001_dispatch_fixture.section9_schedule_operational_certifications_v1(schedule_id uuid,airline_id uuid,schedule_version int,review_status text,valid_from_game_date date,valid_to_game_date date);
INSERT INTO air001_dispatch_fixture.section9_schedule_operational_certifications_v1 SELECT schedule_id,airline_id,1,'certified','2026-11-01','2026-12-01' FROM air001_dispatch_fixture.section9_dated_flight_occurrences_v1 CROSS JOIN generate_series(1,5);
CREATE TABLE air001_dispatch_fixture.section9_schedule_activation_preparations_v1(schedule_id uuid,schedule_version int,airline_id uuid,aircraft_inventory_id uuid,verified_game_date date,certified_horizon_days int,fingerprint_md5 text,release_reference text);
INSERT INTO air001_dispatch_fixture.section9_schedule_activation_preparations_v1 SELECT schedule_id,1,airline_id,aircraft_inventory_id,'2026-11-27',7,repeat('a',32),'SYNTHETIC-REVIEW' FROM air001_dispatch_fixture.section9_dated_flight_occurrences_v1;
CREATE TABLE air001_dispatch_fixture.section6_weekly_airport_slot_reservations_v1(schedule_id uuid,airport_key text,direction text);
INSERT INTO air001_dispatch_fixture.section6_weekly_airport_slot_reservations_v1 SELECT schedule_id,origin_airport_key,'departure' FROM air001_dispatch_fixture.section9_dated_flight_occurrences_v1 UNION ALL SELECT schedule_id,destination_airport_key,'arrival' FROM air001_dispatch_fixture.section9_dated_flight_occurrences_v1;
CREATE TABLE air001_dispatch_fixture.section9_operated_flight_movements_v1(flight_occurrence_id text,phase text,engine_event_id text);
CREATE TABLE air001_dispatch_fixture.section9_delayed_crew_approvals_v1(occurrence_id uuid,airline_id uuid);
CREATE TABLE air001_dispatch_fixture.section9_operated_crew_capture_issues_v1(engine_event_id text PRIMARY KEY,airline_id uuid,physical_flight_id text,issue_code text);
CREATE TABLE air001_dispatch_fixture.storage_commercial_departure_crew_evidence_v1(airline_id uuid,physical_flight_id text);
CREATE TABLE air001_dispatch_fixture.test_dispatch_effects(kind text);
CREATE FUNCTION air001_dispatch_fixture.section9_verified_berlin_game_hour_v1() RETURNS jsonb LANGUAGE sql AS $$SELECT '{"authoritativeGameHourAvailable":true,"gameHourUtc":"2026-11-27T12:00:00Z"}'::jsonb$$;
CREATE FUNCTION air001_dispatch_fixture.section9_auto_disruption_cycle_v1(int) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"status":"fixture"}'::jsonb$$;
CREATE FUNCTION air001_dispatch_fixture.section9_auto_recover_delayed_crew_cycle_v1(int) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"status":"fixture"}'::jsonb$$;
CREATE FUNCTION air001_dispatch_fixture.section9_auto_replan_downstream_cycle_v1(int) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"status":"fixture"}'::jsonb$$;
CREATE FUNCTION air001_dispatch_fixture.section9_effective_dispatch_window_v1(uuid) RETURNS TABLE(effective_departure_utc timestamptz,effective_arrival_utc timestamptz,is_delayed boolean,dispatch_allowed boolean) LANGUAGE sql AS $$SELECT departure_utc,arrival_utc,false,true FROM air001_dispatch_fixture.section9_dated_flight_occurrences_v1 WHERE id=$1$$;
CREATE FUNCTION air001_dispatch_fixture.section9_disruption_departure_clear_v1(uuid) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION air001_dispatch_fixture.section9_automatic_disruption_ready_v1() RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION air001_dispatch_fixture.section9_canonical_aoc_covers_v1(uuid,date,int) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION air001_dispatch_fixture.section9_verified_permission_game_day_v1() RETURNS date LANGUAGE sql AS $$SELECT DATE '2026-11-27'$$;
CREATE FUNCTION air001_dispatch_fixture.section9_game_route_licence_scope_v1(uuid,text,text,date,int) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"allowed":true}'::jsonb$$;
CREATE FUNCTION air001_dispatch_fixture.section9_delayed_turnaround_clear_v1(uuid,uuid,timestamptz) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION air001_dispatch_fixture.section9_verified_game_maintenance_dispatch_window_v1(uuid,uuid,uuid,timestamptz,timestamptz) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"gameMaintenanceClear":true}'::jsonb$$;
CREATE FUNCTION air001_dispatch_fixture.section9_auto_supply_game_only_fuel_v1(text) RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN INSERT INTO air001_dispatch_fixture.test_dispatch_effects VALUES('fuel');RETURN '{"status":"game_fuel_already_sufficient","ledgerPosted":false}'::jsonb;END$$;
CREATE FUNCTION air001_dispatch_fixture.section9_verify_game_fuel_before_departure_v1(text) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"status":"verified_game_fuel_onboard_available_for_planned_trip","fuelVerifiedForGame":true,"ledgerPosted":false}'::jsonb$$;
CREATE FUNCTION air001_dispatch_fixture.section9_operated_day_candidates_for_aircraft_v1(uuid,uuid,date) RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_build_object('status','verified_operational_candidates_only','candidates',jsonb_agg(jsonb_build_object('scheduleId',schedule_id,'scheduleVersion',schedule_version,'flightLocalDate',flight_local_date,'weeklyEntry',weekly_entry,'phase','departed','scheduledEventUtc',departure_utc,'eventId','SYNTHETIC-DISPATCH-0001'))) FROM air001_dispatch_fixture.section9_dated_flight_occurrences_v1$$;
CREATE FUNCTION air001_dispatch_fixture.section9_downstream_crew_reconciliation_v1(uuid,uuid) RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_build_object('status',CASE WHEN mode='downstream' THEN 'downstream_crew_reconciled' ELSE 'downstream_unaffected' END) FROM air001_dispatch_fixture.test_dispatch_mode$$;
CREATE FUNCTION air001_dispatch_fixture.section9_check_delayed_crew_binding_v1(uuid,uuid,timestamptz) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"status":"delayed_crew_binding_ready"}'::jsonb$$;
CREATE FUNCTION air001_dispatch_fixture.storage_commercial_handoff_dispatch_check_v1(uuid,text) RETURNS jsonb LANGUAGE sql AS $$SELECT CASE WHEN mode IN('ordinary','ordinary_disabled') OR (mode='late_custody' AND NOT EXISTS(SELECT 1 FROM air001_dispatch_fixture.test_dispatch_effects WHERE kind='fuel')) THEN '{"allowed":true,"status":"no_storage_handoff_conflict"}'::jsonb WHEN mode IN('custody','custody_no_atomic','late_custody') THEN '{"allowed":false,"status":"storage_crew_custody_conflict"}'::jsonb ELSE '{"allowed":false,"status":"storage_handoff_dispatch_integration_required"}'::jsonb END FROM air001_dispatch_fixture.test_dispatch_mode$$;
CREATE FUNCTION air001_dispatch_fixture.section9_record_signed_operated_flight_movement_v1(uuid,uuid,int,date,int,text,timestamptz,text,text) RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN INSERT INTO air001_dispatch_fixture.section9_operated_flight_movements_v1 VALUES($2::text||':'||$4||':'||$5,$6,$8);RETURN '{"movementRecorded":true,"replayed":false,"ledgerPosted":false}'::jsonb;END$$;
CREATE FUNCTION air001_dispatch_fixture.section9_capture_verified_departure_fuel_v1(text,text) RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN INSERT INTO air001_dispatch_fixture.test_dispatch_effects VALUES('receipt');RETURN '{"status":"signed_game_fuel_departure_receipt_created","fuelReceiptCreated":true,"ledgerPosted":false}'::jsonb;END$$;
CREATE FUNCTION air001_dispatch_fixture.section9_capture_dispatched_crew_v1(uuid,text,text) RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN INSERT INTO air001_dispatch_fixture.test_dispatch_effects VALUES('legacy');RETURN '{"status":"crew_departure_bound"}'::jsonb;END$$;
CREATE FUNCTION air001_dispatch_fixture.bind_storage_aware_commercial_departure_v1(uuid,text,text) RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN INSERT INTO air001_dispatch_fixture.test_dispatch_effects VALUES('storage');IF EXISTS(SELECT 1 FROM air001_dispatch_fixture.test_dispatch_mode WHERE mode='binding_failed') THEN RETURN '{"status":"fixture_rejected"}'::jsonb;END IF;RETURN '{"status":"crew_departure_bound"}'::jsonb;END$$;

CREATE FUNCTION air001_dispatch_fixture.aircraft_lease_departure_coverage_v1(uuid,uuid,timestamptz,timestamptz) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('eligible',mode='paid') FROM air001_dispatch_fixture.test_dispatch_mode $$;
-- Current 2026-11-24 live dispatcher definition; TEST SNAPSHOT ONLY.
-- Includes canonical AOC/L1 and newer delayed/crew/disruption logic.
-- Never apply in production as a replacement migration.
\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'airlinerra_air001_test' OR current_user<>'postgres' THEN RAISE EXCEPTION 'DISPATCH_SNAPSHOT_DISPOSABLE_ONLY';END IF;END $guard$;
CREATE OR REPLACE FUNCTION air001_dispatch_fixture.section9_auto_dispatch_due_flight_events_v1(p_limit integer DEFAULT 40)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'air001_dispatch_fixture', 'air001_catalog_fixture', 'pg_catalog'
AS $function$
DECLARE
 clock_proof jsonb;now_utc timestamptz;
 activation record;execution record;engine record;
 evt record;matches jsonb;candidate jsonb;
 maintenance jsonb;movement jsonb;airframe_usage jsonb;fuel_check jsonb;fuel_receipt jsonb;fuel_supply jsonb;
 required_permission_code text;movement_event_id text;
 signer_key text;payload text;event_signature text;
 used integer:=0;departures integer:=0;arrivals integer:=0;
 blocked integer:=0;reason text;warnings jsonb:='{}'::jsonb;
 changed integer:=0;disruption_result jsonb;crew_capture jsonb;crew_capture_counts jsonb:='{}'::jsonb;crew_code text;turnaround_result jsonb;turnaround_counts jsonb:='{}'::jsonb;turnaround_code text;
 delayed_binding_required boolean;delayed_crew_check jsonb;automatic_crew_recovery jsonb;downstream_proof jsonb;downstream_required boolean;automatic_downstream_replan jsonb;
 event_isolation_enabled boolean:=false;normal_crew_enforcement_enabled boolean:=false;event_committed boolean:=false;
 event_error_code text;event_error_message text;event_block_key text;atomic_event_rollbacks integer:=0;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_TRUSTED_DISPATCH_POSTGRES_ONLY';END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
  RAISE EXCEPTION USING ERRCODE='22023',
   MESSAGE='SECTION9_DISPATCH_LIMIT_INVALID';END IF;
 clock_proof:=air001_dispatch_fixture.section9_verified_berlin_game_hour_v1();
 IF clock_proof->>'authoritativeGameHourAvailable' IS DISTINCT FROM 'true' THEN
  RETURN jsonb_build_object('status','blocked_game_hour_not_verified',
   'eventsDispatched',0,'ledgerPosted',false,'movementRecorded',false);END IF;
 now_utc:=(clock_proof->>'gameHourUtc')::timestamptz;
 SELECT * INTO activation
 FROM air001_dispatch_fixture.section9_activation_release_policy_v1 WHERE world_id=1;
 SELECT * INTO execution
 FROM air001_dispatch_fixture.section9_trusted_execution_release_policy_v1 WHERE world_id=1;
 SELECT * INTO engine
 FROM air001_dispatch_fixture.section9_flight_engine_readiness_audit_v1 WHERE world_id=1;
 IF activation.release_state IS DISTINCT FROM 'enabled'
 OR activation.crew_mode IS DISTINCT FROM 'deferred_phase1'
 OR activation.enabled_at IS NULL
 OR execution.release_state IS DISTINCT FROM 'enabled'
 OR execution.enabled_at IS NULL
 OR engine.trusted_flight_execution_release IS DISTINCT FROM 'ACTIVATED'
 OR engine.fuel_transaction_release IS DISTINCT FROM 'ACTIVATED'
 OR engine.automatic_flight_and_fuel_settlement_enabled IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status','blocked_flight_engine_release',
   'eventsDispatched',0,'ledgerPosted',false,'movementRecorded',false);END IF;
 IF NOT pg_catalog.pg_try_advisory_xact_lock(583729,10041) THEN
  RETURN jsonb_build_object('status','flight_dispatch_already_running',
   'eventsDispatched',0,'ledgerPosted',false,'movementRecorded',false);END IF;
 SELECT decrypted_secret INTO signer_key FROM air001_vault_fixture.decrypted_secrets
 WHERE name='airlinerra_operated_flight_auto_signing_v1';
 IF signer_key IS NULL OR length(signer_key)<64 THEN
  RETURN jsonb_build_object('status','blocked_missing_private_event_signer',
   'eventsDispatched',0,'ledgerPosted',false,'movementRecorded',false);END IF;

 SELECT coalesce(automatic_dispatch_event_isolation_enabled,false),coalesce(automatic_normal_crew_enforcement_enabled,false)
 INTO event_isolation_enabled,normal_crew_enforcement_enabled FROM air001_dispatch_fixture.section9_delayed_crew_approval_release_v1 WHERE world_id=1;
 event_isolation_enabled:=coalesce(event_isolation_enabled,false);
 normal_crew_enforcement_enabled:=coalesce(normal_crew_enforcement_enabled,false);
 IF normal_crew_enforcement_enabled AND NOT event_isolation_enabled THEN
  RETURN jsonb_build_object('status','blocked_normal_crew_requires_atomic_isolation','eventsDispatched',0,'normalCrewDispatchEnforced',false,'ledgerPosted',false);
 END IF;
 IF normal_crew_enforcement_enabled AND NOT EXISTS (SELECT 1 FROM air001_dispatch_fixture.section9_crew_movement_capture_release_v1 WHERE world_id=1 AND capture_enabled) THEN
  RETURN jsonb_build_object('status','blocked_normal_crew_capture_not_released','eventsDispatched',0,'normalCrewDispatchEnforced',false,'ledgerPosted',false);
 END IF;
 disruption_result:=air001_dispatch_fixture.section9_auto_disruption_cycle_v1(p_limit);
 automatic_crew_recovery:=air001_dispatch_fixture.section9_auto_recover_delayed_crew_cycle_v1(least(p_limit,20));
 automatic_downstream_replan:=air001_dispatch_fixture.section9_auto_replan_downstream_cycle_v1(least(p_limit,5));
 FOR evt IN
  SELECT o.id AS occurrence_id,o.schedule_id,o.airline_id,
   o.aircraft_inventory_id,o.schedule_version,o.flight_local_date,
   o.weekly_entry,o.departure_utc,o.arrival_utc,o.booking_status,
   o.booked_seats,o.verified_passenger_seats,
   o.origin_airport_key,o.destination_airport_key,
   o.schedule_id::text||':'||o.flight_local_date::text||':'||
     o.weekly_entry::text physical_id,
   s.reference_departure_utc,s.reference_arrival_utc,
   s.version as schedule_version_current,s.configuration_id,
   fleet.fleet_status,fleet.ownership_type,fleet.configuration_id AS fleet_configuration,
   conf.use_type,
   airline.owner_player_id,
   a_home.country_iso as home_country,
   a_origin.country_iso as origin_country,
   a_dest.country_iso as destination_country,
   cap.passenger_capacity,cap.passengers_held,
   cap.schedule_version AS capacity_version,
   cap.commercial_version AS capacity_commercial_version,
   cap.departure_utc AS capacity_departure_utc,
   cap.arrival_utc AS capacity_arrival_utc,
   plan.version AS plan_version,
   phase.phase,phase.event_time,phase.original_event_time,
   timing.effective_departure_utc,timing.effective_arrival_utc,timing.is_delayed,
   (
    SELECT count(*) FROM air001_dispatch_fixture.section9_schedule_operational_certifications_v1 c
    WHERE c.schedule_id=o.schedule_id
    AND c.airline_id=o.airline_id
    AND c.schedule_version=o.schedule_version
    AND c.review_status='certified'
    AND c.valid_from_game_date<=o.flight_local_date
    AND c.valid_to_game_date>=o.flight_local_date
   ) as certification_count
  FROM air001_dispatch_fixture.section9_dated_flight_occurrences_v1 o
  JOIN air001_dispatch_fixture.airline_flight_schedule_drafts_v1 s
   ON s.id=o.schedule_id AND s.airline_id=o.airline_id
    AND s.version=o.schedule_version AND s.status='active'
    AND s.operationally_verified=true
  JOIN air001_dispatch_fixture.airline_aircraft_inventory fleet
   ON fleet.id=o.aircraft_inventory_id
    AND fleet.airline_id=o.airline_id
  JOIN air001_catalog_fixture.aircraft_catalog_configuration_inventory conf
   ON conf.configuration_id=s.configuration_id
  JOIN air001_dispatch_fixture.airlines airline ON airline.id=o.airline_id
  LEFT JOIN air001_dispatch_fixture.airport_reference_profiles a_home
   ON a_home.world_id=1 AND a_home.airport_key=airline.home_airport_key
  LEFT JOIN air001_dispatch_fixture.airport_reference_profiles a_origin
   ON a_origin.world_id=1 AND a_origin.airport_key=o.origin_airport_key
  LEFT JOIN air001_dispatch_fixture.airport_reference_profiles a_dest
   ON a_dest.world_id=1 AND a_dest.airport_key=o.destination_airport_key
  LEFT JOIN air001_dispatch_fixture.section9_occurrence_capacity_inventory_v1 cap
   ON cap.physical_flight_id=o.schedule_id::text||':'||
      o.flight_local_date::text||':'||o.weekly_entry::text
  LEFT JOIN air001_dispatch_fixture.section9_route_commercial_plans_v1 plan
   ON plan.schedule_id=o.schedule_id AND plan.airline_id=o.airline_id
  CROSS JOIN LATERAL air001_dispatch_fixture.section9_effective_dispatch_window_v1(o.id) timing
  CROSS JOIN LATERAL(VALUES('departed'::text,timing.effective_departure_utc,o.departure_utc),
                            ('arrived'::text,timing.effective_arrival_utc,o.arrival_utc)) phase(phase,event_time,original_event_time)
  WHERE o.world_id=1
   AND o.source_kind='game_verified_saleable_schedule_v1'
   AND o.booking_status IN('open','closed')
   AND timing.dispatch_allowed
   AND (phase.phase='arrived' OR air001_dispatch_fixture.section9_disruption_departure_clear_v1(o.id))
   AND (phase.event_time>now_utc-interval '10 minutes'
        OR (air001_dispatch_fixture.section9_automatic_disruption_ready_v1()
            AND phase.phase='arrived'
            AND phase.event_time>now_utc-interval '24 hours'
            AND EXISTS(SELECT 1 FROM air001_dispatch_fixture.section9_operated_flight_movements_v1 departed
              WHERE departed.flight_occurrence_id=o.schedule_id::text||':'||o.flight_local_date::text||':'||o.weekly_entry::text
              AND departed.phase='departed')))
   AND phase.event_time<=now_utc
   AND NOT EXISTS(
    SELECT 1 FROM air001_dispatch_fixture.section9_operated_flight_movements_v1 m
    WHERE m.flight_occurrence_id=o.schedule_id::text||':'||
      o.flight_local_date::text||':'||o.weekly_entry::text
      AND m.phase=phase.phase)
  ORDER BY phase.event_time,o.schedule_id,o.flight_local_date,o.weekly_entry,phase.phase
  LIMIT p_limit
 LOOP
  used:=used+1;reason:=NULL;event_committed:=false;crew_capture:=NULL;turnaround_result:=NULL;
  BEGIN
  -- All preflight side effects, signed movements, fuel receipts and crew
  -- binding for ONE event share this savepoint. No other event is undone.
  IF evt.owner_player_id IS NULL
   OR evt.fleet_status<>'in_service'
   OR evt.ownership_type NOT IN ('owned','leased')
   OR evt.fleet_configuration IS DISTINCT FROM evt.configuration_id
   OR evt.use_type<>'passenger'
   OR evt.reference_arrival_utc<=evt.reference_departure_utc
   OR evt.verified_passenger_seats IS NULL
   OR evt.verified_passenger_seats<1
   OR evt.booked_seats>evt.verified_passenger_seats
   OR evt.passenger_capacity IS DISTINCT FROM evt.verified_passenger_seats
   OR evt.passengers_held<evt.booked_seats
   OR evt.passengers_held>evt.passenger_capacity
   OR evt.capacity_version IS DISTINCT FROM evt.schedule_version
   OR evt.capacity_commercial_version IS DISTINCT FROM evt.plan_version
   OR evt.capacity_departure_utc IS DISTINCT FROM evt.departure_utc
   OR evt.capacity_arrival_utc IS DISTINCT FROM evt.arrival_utc
   OR evt.certification_count<5
   OR NOT EXISTS(SELECT 1 FROM air001_dispatch_fixture.section9_schedule_activation_preparations_v1 prep
    WHERE prep.schedule_id=evt.schedule_id
    AND prep.schedule_version=evt.schedule_version
    AND prep.airline_id=evt.airline_id
    AND prep.aircraft_inventory_id=evt.aircraft_inventory_id
    AND prep.verified_game_date<=evt.flight_local_date
    AND prep.verified_game_date+prep.certified_horizon_days>=evt.flight_local_date
    AND prep.fingerprint_md5~'^[a-f0-9]{32}$'
    AND length(prep.release_reference)>=12)
  THEN reason:='INCOMPLETE_CERTIFIED_OPERATING_SCHEDULE';END IF;
  IF reason IS NULL AND (
     NOT EXISTS(
       SELECT 1 FROM air001_dispatch_fixture.section6_weekly_airport_slot_reservations_v1 slots
       WHERE slots.schedule_id=evt.schedule_id
        AND slots.airport_key=evt.origin_airport_key AND slots.direction='departure')
     OR NOT EXISTS(
       SELECT 1 FROM air001_dispatch_fixture.section6_weekly_airport_slot_reservations_v1 slots
       WHERE slots.schedule_id=evt.schedule_id
        AND slots.airport_key=evt.destination_airport_key AND slots.direction='arrival')
  ) THEN reason:='AIRPORT_SLOTS_NOT_RESERVED';END IF;
  IF reason IS NULL AND NOT air001_dispatch_fixture.section9_canonical_aoc_covers_v1(evt.airline_id,air001_dispatch_fixture.section9_verified_permission_game_day_v1(),0) THEN reason:='ISSUED_OPERATOR_GAME_LICENCE_MISSING';END IF;
  IF reason IS NULL AND air001_dispatch_fixture.section9_game_route_licence_scope_v1(evt.airline_id,evt.origin_airport_key,evt.destination_airport_key,evt.flight_local_date,0)->>'allowed' IS DISTINCT FROM 'true' THEN reason:='GAME_ROUTE_LICENCE_SCOPE_NOT_AUTHORIZED';END IF;
  IF reason IS NULL AND evt.phase='departed' AND NOT air001_dispatch_fixture.section9_delayed_turnaround_clear_v1(evt.aircraft_inventory_id,evt.occurrence_id,evt.event_time) THEN
   reason:='DELAYED_AIRCRAFT_TURNAROUND_NOT_COMPLETE';END IF;
  IF reason IS NULL AND evt.phase='departed' THEN
   maintenance:=air001_dispatch_fixture.section9_verified_game_maintenance_dispatch_window_v1(
      evt.owner_player_id,evt.airline_id,evt.aircraft_inventory_id,
      evt.effective_departure_utc,evt.effective_arrival_utc);
   IF maintenance->>'gameMaintenanceClear' IS DISTINCT FROM 'true'
   THEN reason:='GAME_MAINTENANCE_DISPATCH_BLOCKED';END IF;
  END IF;

  IF reason IS NULL AND evt.phase='departed' AND evt.ownership_type='leased' THEN
   IF air001_dispatch_fixture.aircraft_lease_departure_coverage_v1(
      evt.airline_id,evt.aircraft_inventory_id,
      evt.effective_departure_utc,evt.effective_arrival_utc
    )->>'eligible' IS DISTINCT FROM 'true' THEN
    reason:='AIRCRAFT_LEASE_PAYMENT_COVERAGE_REQUIRED';
   END IF;
  END IF;
  -- Fuel must already exist on this exact game aircraft, at this
  -- exact departure airport, backed by an approved game-source receipt
  -- or signed prior arrival. Generic airport fuel_available is insufficient.
  IF reason IS NULL AND evt.phase='departed' THEN
    -- A trusted GAME-ONLY airport supply fills a verified fuel gap when
    -- the airplane is on the authoritative game ground airport. No
    -- client payment, no real-world fuel certification, no ledger charge.
    fuel_supply:=air001_dispatch_fixture.section9_auto_supply_game_only_fuel_v1(
       evt.physical_id);
    IF fuel_supply->>'status' NOT IN
      ('game_only_auto_fuel_supply_recorded','game_fuel_already_sufficient')
      OR fuel_supply->>'ledgerPosted' IS DISTINCT FROM 'false'
    THEN
      reason:='GAME_AIRPORT_FUEL_TOPUP_NOT_AVAILABLE';
    ELSE
      fuel_check:=air001_dispatch_fixture.section9_verify_game_fuel_before_departure_v1(
        evt.physical_id);
      IF fuel_check->>'status' IS DISTINCT FROM
          'verified_game_fuel_onboard_available_for_planned_trip'
        OR fuel_check->>'fuelVerifiedForGame' IS DISTINCT FROM 'true'
        OR fuel_check->>'ledgerPosted' IS DISTINCT FROM 'false'
      THEN reason:='AIRCRAFT_FUEL_NOT_PROVEN_AT_ORIGIN';END IF;
    END IF;

  END IF;
  IF reason IS NULL AND evt.phase='arrived' AND
     NOT EXISTS(
      SELECT 1 FROM air001_dispatch_fixture.section9_operated_flight_movements_v1 m
      WHERE m.flight_occurrence_id=evt.physical_id AND m.phase='departed')
  THEN reason:='ARRIVAL_WITHOUT_VERIFIED_DEPARTURE';END IF;
  IF reason IS NULL THEN
   matches:=air001_dispatch_fixture.section9_operated_day_candidates_for_aircraft_v1(
     evt.airline_id,evt.aircraft_inventory_id,
     (evt.original_event_time AT TIME ZONE 'UTC')::date);
   IF matches->>'status' IS DISTINCT FROM 'verified_operational_candidates_only'
    OR jsonb_typeof(matches->'candidates')<>'array'
   THEN reason:='VERIFIED_AIRCRAFT_DAY_EVENTS_MISSING';
   ELSE
    candidate:=NULL;
    SELECT value INTO candidate
    FROM jsonb_array_elements(matches->'candidates') c(value)
    WHERE c.value->>'scheduleId'=evt.schedule_id::text
     AND c.value->>'scheduleVersion'=evt.schedule_version::text
     AND c.value->>'flightLocalDate'=evt.flight_local_date::text
     AND c.value->>'weeklyEntry'=evt.weekly_entry::text
     AND c.value->>'phase'=evt.phase
     AND (c.value->>'scheduledEventUtc')::timestamptz=evt.original_event_time
    LIMIT 1;
    IF candidate IS NULL THEN
     reason:='SIGNED_AIRCRAFT_TIMETABLE_MISMATCH';END IF;
   END IF;
  END IF;
  -- Delayed approvals must be consumed atomically, not by the advisory tracker.
  delayed_binding_required:=evt.phase='departed' AND
   (EXISTS(SELECT 1 FROM air001_dispatch_fixture.section9_delayed_crew_approvals_v1 a WHERE a.occurrence_id=evt.occurrence_id AND a.airline_id=evt.airline_id)
    OR (evt.is_delayed AND EXISTS(SELECT 1 FROM air001_dispatch_fixture.section9_delayed_crew_approval_release_v1 WHERE world_id=1 AND binding_enabled)));
  downstream_required:=false;
  IF reason IS NULL AND evt.phase='departed' THEN
   downstream_proof:=air001_dispatch_fixture.section9_downstream_crew_reconciliation_v1(evt.airline_id,evt.occurrence_id);
   IF downstream_proof->>'status' NOT IN('downstream_unaffected','downstream_crew_reconciled') THEN reason:='DOWNSTREAM_CREW_REPLAN_REQUIRED';
   ELSE downstream_required:=downstream_proof->>'status'='downstream_crew_reconciled';END IF;
  END IF;
  IF reason IS NULL AND delayed_binding_required THEN
   delayed_crew_check:=air001_dispatch_fixture.section9_check_delayed_crew_binding_v1(evt.airline_id,evt.occurrence_id,evt.event_time);
   IF delayed_crew_check->>'status' IS DISTINCT FROM 'delayed_crew_binding_ready' THEN
    reason:='DELAYED_CREW_BINDING_NOT_READY';
   END IF;
  END IF;
  IF reason IS NOT NULL THEN
    IF event_isolation_enabled THEN RAISE EXCEPTION USING ERRCODE='ZXV01',MESSAGE=reason;END IF;
    blocked:=blocked+1;
    warnings:=jsonb_set(warnings,ARRAY[reason],
      to_jsonb(coalesce((warnings->>reason)::integer,0)+1),true);
    CONTINUE;
  END IF;
  movement_event_id:=candidate->>'eventId';
  IF movement_event_id IS NULL OR length(movement_event_id) NOT BETWEEN 12 AND 128
  THEN RAISE EXCEPTION USING ERRCODE='42501',
    MESSAGE='SECTION9_INVALID_VERIFIED_DISPATCH_EVENT_ID';END IF;
  payload:=concat_ws(E'\n',
   'airlinerra-operated-game-event-v1','1',evt.airline_id::text,
   evt.schedule_id::text,evt.schedule_version::text,
   evt.flight_local_date::text,evt.weekly_entry::text,evt.phase,
   to_char(evt.event_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
   movement_event_id);
  event_signature:=encode(extensions.hmac(
   pg_catalog.convert_to(payload,'UTF8'),
   pg_catalog.convert_to(signer_key,'UTF8'),'sha256'),'hex');
  movement:=air001_dispatch_fixture.section9_record_signed_operated_flight_movement_v1(
   evt.airline_id,evt.schedule_id,evt.schedule_version,
   evt.flight_local_date,evt.weekly_entry,evt.phase,
   evt.event_time,movement_event_id,event_signature);
  IF movement->>'movementRecorded' IS DISTINCT FROM 'true'
   OR movement->>'replayed' IS DISTINCT FROM 'false'
   OR movement->>'ledgerPosted' IS DISTINCT FROM 'false'
  THEN RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_AUTOMATIC_DISPATCH_MOVEMENT_NOT_CONFIRMED_ROLLBACK';END IF;
  IF evt.phase='departed' THEN
    fuel_receipt:=air001_dispatch_fixture.section9_capture_verified_departure_fuel_v1(
      evt.physical_id,movement_event_id);
    IF fuel_receipt->>'status' IS DISTINCT FROM
       'signed_game_fuel_departure_receipt_created'
      OR fuel_receipt->>'fuelReceiptCreated' IS DISTINCT FROM 'true'
      OR fuel_receipt->>'ledgerPosted' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION USING ERRCODE='42501',
      MESSAGE='SECTION9_UNVERIFIED_DEPARTURE_FUEL_ROLLS_BACK_MOVEMENT';END IF;
    UPDATE air001_dispatch_fixture.section9_dated_flight_occurrences_v1
    SET booking_status='closed' WHERE id=evt.occurrence_id
      AND booking_status='open';
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed<>1 THEN RAISE EXCEPTION USING ERRCODE='42501',
       MESSAGE='SECTION9_DEPARTURE_BOOKING_CLOSE_UNCONFIRMED_ROLLBACK';END IF;
    -- Normal crew tracking remains advisory until explicitly enabled; with
    -- strict enforcement each event is atomic and a missing/invalid crew
    -- binding rolls back the departure, fuel and booking changes.
    IF delayed_binding_required THEN
     crew_capture:=air001_dispatch_fixture.section9_bind_approved_delayed_crew_v1(evt.airline_id,evt.occurrence_id,movement_event_id);
     IF crew_capture->>'status' IS DISTINCT FROM 'approved_delayed_crew_bound' THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='SECTION9_DELAYED_CREW_BINDING_ATOMIC_ROLLBACK';
     END IF;
    ELSIF downstream_required THEN
     crew_capture:=air001_dispatch_fixture.section9_capture_dispatched_crew_v1(evt.airline_id,evt.physical_id,movement_event_id);
     IF crew_capture->>'status' IS DISTINCT FROM 'crew_departure_bound' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='SECTION9_DOWNSTREAM_CREW_BINDING_ATOMIC_ROLLBACK';END IF;
    ELSIF normal_crew_enforcement_enabled THEN
     crew_capture:=air001_dispatch_fixture.section9_capture_dispatched_crew_v1(evt.airline_id,evt.physical_id,movement_event_id);
     IF crew_capture->>'status' IS DISTINCT FROM 'crew_departure_bound' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='SECTION9_NORMAL_CREW_BINDING_ATOMIC_ROLLBACK';END IF;
    ELSE
     BEGIN
      crew_capture:=air001_dispatch_fixture.section9_capture_dispatched_crew_v1(evt.airline_id,evt.physical_id,movement_event_id);
     EXCEPTION WHEN OTHERS THEN
      crew_capture:=jsonb_build_object('status','crew_departure_tracking_error');
      INSERT INTO air001_dispatch_fixture.section9_operated_crew_capture_issues_v1(engine_event_id,airline_id,physical_flight_id,issue_code) VALUES(movement_event_id,evt.airline_id,evt.physical_id,'crew_departure_tracking_error') ON CONFLICT(engine_event_id) DO NOTHING;
     END;
    END IF;
    -- Count only after the event savepoint has successfully completed.
  ELSE
    airframe_usage:=air001_dispatch_fixture.section9_apply_arrival_airframe_usage_once_v1(
      evt.physical_id);
    IF airframe_usage->>'status' IS DISTINCT FROM 'arrived_airframe_usage_recorded_once'
    OR airframe_usage->>'usageApplied' IS DISTINCT FROM 'true'
    OR airframe_usage->>'ledgerPosted' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION USING ERRCODE='42501',
       MESSAGE='SECTION9_ARRIVAL_AIRFRAME_USAGE_NOT_ATOMIC_ROLLBACK';END IF;
    fuel_receipt:=air001_dispatch_fixture.section9_apply_verified_arrival_fuel_burn_once_v1(
      evt.physical_id,movement_event_id);
    IF fuel_receipt->>'status' IS DISTINCT FROM
        'signed_game_arrival_fuel_burn_recorded_once'
      OR fuel_receipt->>'fuelBurnRecorded' IS DISTINCT FROM 'true'
      OR fuel_receipt->>'ledgerPosted' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION USING ERRCODE='42501',
      MESSAGE='SECTION9_UNVERIFIED_ARRIVAL_FUEL_ROLLS_BACK_MOVEMENT';END IF;
    IF normal_crew_enforcement_enabled THEN
     crew_capture:=air001_dispatch_fixture.section9_complete_bound_crew_arrival_v1(evt.airline_id,evt.physical_id,movement_event_id);
     IF crew_capture->>'status' NOT IN('pilot_experience_credited','pilot_experience_already_credited')
      OR crew_capture->>'crewRosterBound' IS DISTINCT FROM 'true'
     THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='SECTION9_NORMAL_CREW_ARRIVAL_ATOMIC_ROLLBACK';END IF;
    ELSE
    BEGIN
     crew_capture:=air001_dispatch_fixture.section9_complete_bound_crew_arrival_v1(evt.airline_id,evt.physical_id,movement_event_id);
    EXCEPTION WHEN OTHERS THEN
     crew_capture:=jsonb_build_object('status','crew_arrival_tracking_error');
     INSERT INTO air001_dispatch_fixture.section9_operated_crew_capture_issues_v1(engine_event_id,airline_id,physical_flight_id,issue_code) VALUES(movement_event_id,evt.airline_id,evt.physical_id,'crew_arrival_tracking_error') ON CONFLICT(engine_event_id) DO NOTHING;
    END;
    END IF;
    BEGIN
     turnaround_result:=air001_dispatch_fixture.section9_capture_actual_turnaround_v1(evt.airline_id,evt.physical_id,movement_event_id);
    EXCEPTION WHEN OTHERS THEN turnaround_result:=jsonb_build_object('status','turnaround_capture_'||SQLSTATE);END;
    turnaround_code:=coalesce(turnaround_result->>'status','turnaround_unverified');
    turnaround_counts:=jsonb_set(turnaround_counts,ARRAY[turnaround_code],to_jsonb(coalesce((turnaround_counts->>turnaround_code)::int,0)+1),true);
    -- Count only after the event savepoint has successfully completed.
  END IF;
  event_committed:=true;
  EXCEPTION
  WHEN SQLSTATE 'ZXV01' THEN
   IF NOT event_isolation_enabled THEN RAISE;END IF;
   atomic_event_rollbacks:=atomic_event_rollbacks+1;
   blocked:=blocked+1;
   event_block_key:=coalesce(nullif(reason,''),'EVENT_PREFLIGHT_BLOCKED');
   warnings:=jsonb_set(warnings,ARRAY[event_block_key],to_jsonb(coalesce((warnings->>event_block_key)::int,0)+1),true);
  WHEN OTHERS THEN
   IF NOT event_isolation_enabled THEN RAISE;END IF;
   GET STACKED DIAGNOSTICS event_error_code=RETURNED_SQLSTATE,event_error_message=MESSAGE_TEXT;
   atomic_event_rollbacks:=atomic_event_rollbacks+1;
   blocked:=blocked+1;
   event_block_key:=CASE
    WHEN event_error_message IN('SECTION9_AUTOMATIC_DISPATCH_MOVEMENT_NOT_CONFIRMED_ROLLBACK','SECTION9_UNVERIFIED_DEPARTURE_FUEL_ROLLS_BACK_MOVEMENT','SECTION9_DEPARTURE_BOOKING_CLOSE_UNCONFIRMED_ROLLBACK','SECTION9_DELAYED_CREW_BINDING_ATOMIC_ROLLBACK','SECTION9_DOWNSTREAM_CREW_BINDING_ATOMIC_ROLLBACK','SECTION9_NORMAL_CREW_BINDING_ATOMIC_ROLLBACK','SECTION9_NORMAL_CREW_ARRIVAL_ATOMIC_ROLLBACK','SECTION9_ARRIVAL_AIRFRAME_USAGE_NOT_ATOMIC_ROLLBACK','SECTION9_UNVERIFIED_ARRIVAL_FUEL_ROLLS_BACK_MOVEMENT') THEN event_error_message
    ELSE 'DISPATCH_EVENT_ATOMIC_ROLLBACK_'||event_error_code END;
   warnings:=jsonb_set(warnings,ARRAY[event_block_key],to_jsonb(coalesce((warnings->>event_block_key)::int,0)+1),true);
  END;
  IF event_committed THEN
   IF evt.phase='departed' THEN departures:=departures+1; ELSE arrivals:=arrivals+1;END IF;
   crew_code:=coalesce(crew_capture->>'status','crew_tracking_unverified');
   crew_capture_counts:=jsonb_set(crew_capture_counts,ARRAY[crew_code],to_jsonb(coalesce((crew_capture_counts->>crew_code)::int,0)+1),true);
  END IF;
 END LOOP;
 RETURN jsonb_build_object(
   'status','trusted_game_dispatch_cycle_completed',
   'crewTrackingCounts',crew_capture_counts,'turnaroundTrackingCounts',turnaround_counts,
   'crewShortageCancellationEnforced',false,
   'verifiedGameHourUtc',now_utc,
   'candidatesChecked',used,
   'departuresRecorded',departures,'arrivalsRecorded',arrivals,
   'blocked',blocked,'blockerCounts',warnings,'eventIsolationEnabled',event_isolation_enabled,'normalCrewDispatchEnforced',normal_crew_enforcement_enabled,'atomicEventRollbacks',atomic_event_rollbacks,
   'disruptionCycle',disruption_result,'automaticCrewRecovery',automatic_crew_recovery,'automaticDownstreamReplan',automatic_downstream_replan,'signingSecretExposed',false,
   'ticketRevenueRecognized',false,'ledgerPosted',false,
   'actualFuelSettlementConnected',false,'gameFuelCustodyTrackingConnected',true);
END $function$;

DO $test$
DECLARE j jsonb;
BEGIN
 UPDATE air001_dispatch_fixture.airline_aircraft_inventory SET ownership_type='leased';
 UPDATE air001_dispatch_fixture.test_dispatch_mode SET mode='unpaid';
 j:=air001_dispatch_fixture.section9_auto_dispatch_due_flight_events_v1(10);
 IF j#>>'{blockerCounts,AIRCRAFT_LEASE_PAYMENT_COVERAGE_REQUIRED}' IS DISTINCT FROM '1' OR EXISTS(SELECT 1 FROM air001_dispatch_fixture.test_dispatch_effects) OR EXISTS(SELECT 1 FROM air001_dispatch_fixture.section9_operated_flight_movements_v1) THEN RAISE EXCEPTION 'Unpaid dispatcher case failed: %',j; END IF;
 RAISE NOTICE 'PASS: actual dispatcher snapshot blocks unpaid departure before side effects';
 UPDATE air001_dispatch_fixture.test_dispatch_mode SET mode='paid';
 j:=air001_dispatch_fixture.section9_auto_dispatch_due_flight_events_v1(10);
 IF j->>'departuresRecorded' IS DISTINCT FROM '1' OR (SELECT count(*) FROM air001_dispatch_fixture.section9_operated_flight_movements_v1)<>1 THEN RAISE EXCEPTION 'Paid departure failed: %',j; END IF;
 j:=air001_dispatch_fixture.section9_auto_dispatch_due_flight_events_v1(10);
 IF j->>'departuresRecorded' IS DISTINCT FROM '0' OR (SELECT count(*) FROM air001_dispatch_fixture.section9_operated_flight_movements_v1)<>1 THEN RAISE EXCEPTION 'Replay duplicated departure: %',j; END IF;
 TRUNCATE air001_dispatch_fixture.section9_operated_flight_movements_v1,air001_dispatch_fixture.test_dispatch_effects;
 UPDATE air001_dispatch_fixture.section9_dated_flight_occurrences_v1 SET booking_status='open';
 UPDATE air001_dispatch_fixture.airline_aircraft_inventory SET ownership_type='owned';
 UPDATE air001_dispatch_fixture.test_dispatch_mode SET mode='ordinary';
 j:=air001_dispatch_fixture.section9_auto_dispatch_due_flight_events_v1(10);
 IF j->>'departuresRecorded' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'Owned departure failed: %',j; END IF;
 RAISE NOTICE 'PASS: paid and owned departures, replay protection';

END $test$;
ROLLBACK;
