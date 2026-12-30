\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN IF current_database()<>'airlinerra_air001_test' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'LOCAL_ONLY'; END IF; END $$;
-- Disposable schema only: install the production cancellation FUNCTION unchanged.
-- The game-clock reader below is an explicitly labelled synthetic fixture.
CREATE SCHEMA air001_signed_fixture;
CREATE TABLE air001_signed_fixture.section9_disruption_release_v1 (
 world_id smallint PRIMARY KEY, cancellation_enabled boolean NOT NULL);
INSERT INTO air001_signed_fixture.section9_disruption_release_v1 VALUES (1,true);

CREATE TABLE air001_signed_fixture.section9_dated_flight_occurrences_v1 (
 id uuid PRIMARY KEY, schedule_id uuid NOT NULL,flight_local_date date NOT NULL,
 weekly_entry integer NOT NULL,airline_id uuid NOT NULL,aircraft_inventory_id uuid NOT NULL,
 schedule_version integer NOT NULL,booking_status text NOT NULL,source_kind text NOT NULL,
 recognized_revenue_usd numeric NOT NULL DEFAULT 0,booked_seats integer NOT NULL);
CREATE TABLE air001_signed_fixture.section9_occurrence_capacity_inventory_v1 (
 physical_flight_id text PRIMARY KEY,airline_id uuid NOT NULL,
 schedule_version integer NOT NULL,passengers_held integer NOT NULL,cargo_held_tonnes numeric NOT NULL DEFAULT 0);
CREATE TABLE air001_signed_fixture.section9_operated_flight_movements_v1 (
 flight_occurrence_id text NOT NULL,phase text NOT NULL,engine_event_id text NOT NULL UNIQUE);
CREATE TABLE air001_signed_fixture.section9_actual_ticket_finance_preparations_v1 (physical_flight_id text PRIMARY KEY);
CREATE TABLE air001_signed_fixture.section9_atomic_itinerary_holds_v1 (
 physical_flight_ids text[] NOT NULL,status text NOT NULL,cargo_tonnes numeric NOT NULL DEFAULT 0);
CREATE TABLE air001_signed_fixture.section9_passenger_reservation_batches_v1 (
 occurrence_id uuid NOT NULL,reservation_status text NOT NULL,seats_requested integer NOT NULL,
 quoted_fare_usd numeric NOT NULL,paid_upfront boolean NOT NULL DEFAULT false,
 recognized_revenue_usd numeric NOT NULL DEFAULT 0);
CREATE TABLE air001_signed_fixture.section9_flight_cancellation_receipts_v1(
 occurrence_id uuid PRIMARY KEY,physical_flight_id text UNIQUE NOT NULL,
 airline_id uuid NOT NULL,cancelled_at timestamptz NOT NULL,reason text NOT NULL,
 cancelled_seats integer NOT NULL,released_held_seats integer NOT NULL,
 cancelled_holds integer NOT NULL,foregone_ticket_quote_usd numeric NOT NULL);
CREATE TABLE air001_signed_fixture.section9_aircraft_game_fuel_custody_v1(
 aircraft_inventory_id uuid PRIMARY KEY,onboard_kg numeric NOT NULL);
CREATE FUNCTION air001_signed_fixture.section9_verified_world_instant_v1()
 RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT '2026-11-23 18:00:00+00'::timestamptz $$;
DO $$
DECLARE n integer;
BEGIN
 FOR n IN 1..3 LOOP
  INSERT INTO air001_signed_fixture.section9_dated_flight_occurrences_v1
  VALUES (
   ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
   '11111111-1111-4111-8111-111111111111',
   '2026-11-23',n,
   '22222222-2222-4222-8222-222222222222',
   '33333333-3333-4333-8333-333333333333',
   1,'open','game_verified_saleable_schedule_v1',0,2);
  INSERT INTO air001_signed_fixture.section9_occurrence_capacity_inventory_v1
   VALUES ('11111111-1111-4111-8111-111111111111:2026-11-23:'||n,
    '22222222-2222-4222-8222-222222222222',1,2,0);
  INSERT INTO air001_signed_fixture.section9_passenger_reservation_batches_v1
   VALUES (('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'reserved',2,50,false,0);
 END LOOP;
END $$;
INSERT INTO air001_signed_fixture.section9_aircraft_game_fuel_custody_v1 VALUES ('33333333-3333-4333-8333-333333333333',500);

-- Modelled dispatcher used ONLY for competing-lock orchestration. It is NOT
-- the actual signed-movement function and must never be described as such.
CREATE FUNCTION air001_signed_fixture.test_model_signed_dispatch(p_occurrence uuid)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE f text; aircraft uuid; changed integer;
BEGIN
 IF NOT pg_try_advisory_xact_lock(583729,10041) THEN RETURN 'dispatch_busy'; END IF;
 SELECT schedule_id::text||':'||flight_local_date::text||':'||weekly_entry::text,
  aircraft_inventory_id INTO f,aircraft
 FROM air001_signed_fixture.section9_dated_flight_occurrences_v1 WHERE id=p_occurrence;
 PERFORM 1 FROM air001_signed_fixture.section9_aircraft_game_fuel_custody_v1
  WHERE aircraft_inventory_id=aircraft FOR UPDATE;
 INSERT INTO air001_signed_fixture.section9_operated_flight_movements_v1
 VALUES(f,'departed','TEST-SYNTHETIC-EVENT-'||p_occurrence::text);
 UPDATE air001_signed_fixture.section9_dated_flight_occurrences_v1 SET booking_status='closed'
 WHERE id=p_occurrence AND booking_status='open';
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'SECTION9_DEPARTURE_BOOKING_CLOSE_UNCONFIRMED_ROLLBACK'; END IF;
 RETURN 'departed';
END $$;

-- Isolated stand-ins for Supabase roles, never created on production.
DO $$BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END$$;
-- Additional synthetic dependency tables for executing the unmodified real signed writer.
CREATE SCHEMA air001_signed_vault;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE TABLE air001_signed_vault.decrypted_secrets(name text PRIMARY KEY,decrypted_secret text NOT NULL);
INSERT INTO air001_signed_vault.decrypted_secrets VALUES('airlinerra_operated_flight_auto_signing_v1',repeat('a',80));
CREATE TABLE air001_signed_fixture.section9_activation_release_policy_v1
 (world_id int PRIMARY KEY, release_state text, enabled_at timestamptz);
CREATE TABLE air001_signed_fixture.section9_trusted_execution_release_policy_v1
 (world_id int PRIMARY KEY, release_state text, enabled_at timestamptz);
CREATE TABLE air001_signed_fixture.section9_flight_engine_readiness_audit_v1
 (world_id int PRIMARY KEY, trusted_flight_execution_release text, fuel_transaction_release text,
 automatic_flight_and_fuel_settlement_enabled boolean);
INSERT INTO air001_signed_fixture.section9_activation_release_policy_v1 VALUES(1,'enabled',now());
INSERT INTO air001_signed_fixture.section9_trusted_execution_release_policy_v1 VALUES(1,'enabled',now());
INSERT INTO air001_signed_fixture.section9_flight_engine_readiness_audit_v1 VALUES(1,'ACTIVATED','ACTIVATED',true);
CREATE TABLE air001_signed_fixture.airlinerra_game_worlds (id int PRIMARY KEY,state text,opens_at timestamptz);
INSERT INTO air001_signed_fixture.airlinerra_game_worlds VALUES(1,'active',now()-interval '3 days');
CREATE TABLE air001_signed_fixture.holding_world_clock_v1
 (world_id int PRIMARY KEY,clock_source text,confirmed_game_date date,last_verified_at timestamptz,engine_proof_ref text);
INSERT INTO air001_signed_fixture.holding_world_clock_v1 VALUES
 (1,'authoritative_game_engine','2026-11-23',now(),'SYNTHETIC-CLOCK-FIXTURE-ONLY');
CREATE TABLE air001_signed_fixture.section9_verified_game_tick_receipts_v1(world_id int,game_date date);
INSERT INTO air001_signed_fixture.section9_verified_game_tick_receipts_v1 VALUES(1,'2026-11-23');
ALTER TABLE air001_signed_fixture.section9_dated_flight_occurrences_v1 ADD COLUMN origin_airport_key text;
ALTER TABLE air001_signed_fixture.section9_dated_flight_occurrences_v1 ADD COLUMN destination_airport_key text;
CREATE TABLE air001_signed_fixture.airline_aircraft_inventory
 (id uuid PRIMARY KEY,airline_id uuid NOT NULL,fleet_status text,configuration_id bigint,registration text);
INSERT INTO air001_signed_fixture.airline_aircraft_inventory VALUES
 ('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222',
 'in_service',100,'D-CI01');
CREATE TABLE air001_signed_fixture.airline_flight_schedule_drafts_v1(
 id uuid PRIMARY KEY,airline_id uuid,aircraft_inventory_id uuid,configuration_id bigint,
 version integer,status text,operationally_verified boolean,weekly_schedule jsonb,
 origin_airport_key text,destination_airport_key text,reference_departure_utc timestamptz,
 reference_arrival_utc timestamptz,world_id int);
INSERT INTO air001_signed_fixture.airline_flight_schedule_drafts_v1 VALUES
 ('11111111-1111-4111-8111-111111111111',
 '22222222-2222-4222-8222-222222222222',
 '33333333-3333-4333-8333-333333333333',100,1,'active',true,
 '[{"day":"0","time":"18:00"},{"day":"0","time":"18:00"},{"day":"0","time":"18:00"}]'::jsonb,
 'TEST-AAA','TEST-BBB','2026-11-23 18:00+00','2026-11-23 19:00+00',1);
CREATE TABLE air001_signed_fixture.section9_verified_schedule_capacity_v1
 (schedule_id uuid,airline_id uuid,schedule_version integer,verification_source text);
INSERT INTO air001_signed_fixture.section9_verified_schedule_capacity_v1 VALUES
 ('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222',1,'synthetic');
CREATE TABLE air001_signed_fixture.airport_reference_profiles(world_id int,airport_key text,timezone_iana text);
INSERT INTO air001_signed_fixture.airport_reference_profiles VALUES(1,'TEST-AAA','UTC');
CREATE TABLE air001_signed_fixture.section9_aircraft_delivery_position_v1
 (aircraft_inventory_id uuid,airline_id uuid,airport_key text,anchored_game_date date,
 acquisition_order_id uuid,inspection_id uuid,inspection_reviewed_at timestamptz,reviewer_reference text);
CREATE TABLE air001_signed_fixture.aircraft_acquisition_orders_v1
 (order_id uuid,airline_id uuid,aircraft_inventory_id uuid,order_status text,registration text,
 configuration_id bigint,delivery_home_airport_key text);
CREATE TABLE air001_signed_fixture.aircraft_delivery_inspections_v1
 (inspection_id uuid,order_id uuid,inspection_status text,reviewed_at timestamptz,reviewer_reference text);
CREATE TABLE air001_signed_fixture.section9_aircraft_current_position_v1
 (aircraft_inventory_id uuid PRIMARY KEY,world_id int,airline_id uuid,location_status text,
 airport_key text,current_flight_occurrence_id text,last_event_utc timestamptz,
 last_departure_utc timestamptz,last_arrival_utc timestamptz,last_engine_event_id text,
 updated_at timestamptz);
ALTER TABLE air001_signed_fixture.section9_operated_flight_movements_v1
 ADD COLUMN world_id int, ADD COLUMN event_hmac_sha256 text,
 ADD COLUMN airline_id uuid,ADD COLUMN aircraft_inventory_id uuid,ADD COLUMN schedule_id uuid,
 ADD COLUMN schedule_version integer,ADD COLUMN weekly_entry integer,
 ADD COLUMN flight_local_date date,ADD COLUMN origin_airport_key text,
 ADD COLUMN destination_airport_key text,ADD COLUMN scheduled_departure_utc timestamptz,
 ADD COLUMN scheduled_arrival_utc timestamptz,ADD COLUMN actual_event_utc timestamptz;
-- Fake dependency proof readers are strictly synthetic and never claim real clock or starter evidence.
CREATE OR REPLACE FUNCTION air001_signed_fixture.section9_verified_berlin_game_hour_v1()
 RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('authoritativeGameHourAvailable',true,'gameHourUtc','2026-11-23 19:00:00+00')
 $$;
CREATE OR REPLACE FUNCTION air001_signed_fixture.section9_starter_origin_evidence_v1(uuid,uuid,date)
 RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT '{"verified":true,"airportKey":"TEST-AAA"}'::jsonb$$;
CREATE OR REPLACE FUNCTION air001_signed_fixture.section9_aircraft_movement_decision_v1(
 text,text,text,text,timestamptz,timestamptz,text,text,text,timestamptz)
 RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN $1='departed' AND $2='grounded' AND $3=$7 THEN
 '{"allowed":true,"newState":"airborne","newAirport":"TEST-AAA"}'::jsonb
 WHEN $1='arrived' AND $2='airborne' AND $4=$9 THEN jsonb_build_object('allowed',true,'newState','grounded','newAirport',$8)
 ELSE '{"allowed":false,"reason":"TEST_STATE_NOT_ELIGIBLE"}'::jsonb END $$;
-- REAL cryptographic signature produced by pgcrypto with synthetic, nonproduction key.
CREATE FUNCTION air001_signed_fixture.test_sign_event(p_event text,p_time timestamptz,p_entry integer)
RETURNS text LANGUAGE sql STABLE AS $$
 SELECT encode(extensions.hmac(
 convert_to(concat_ws(E'\n','airlinerra-operated-game-event-v1','1',
 '22222222-2222-4222-8222-222222222222',
 '11111111-1111-4111-8111-111111111111','1','2026-11-23',p_entry::text,'departed',
 to_char(p_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),p_event),'UTF8'),
 convert_to(repeat('a',80),'UTF8'),'sha256'),'hex')$$;

-- Current live movement checks world_id on the dated occurrence. Historical
-- small synthetic fixture omitted it; add only after old positional INSERTs.
ALTER TABLE air001_signed_fixture.section9_dated_flight_occurrences_v1
 ADD COLUMN world_id smallint NOT NULL DEFAULT 1;

-- Test-only stubs for NEWER deployed delayed-aware signed movement function.
-- No synthetic delay authorisation: normal unchanged 18:00 UTC schedule.
CREATE OR REPLACE FUNCTION air001_signed_fixture.section9_effective_dispatch_window_v1(p_occurrence uuid)
RETURNS TABLE(is_delayed boolean,dispatch_allowed boolean,
 effective_departure_utc timestamptz,effective_arrival_utc timestamptz)
LANGUAGE sql STABLE AS $fn$
 SELECT false,true,
  '2026-11-23 18:00:00+00'::timestamptz,
  '2026-11-23 19:00:00+00'::timestamptz
 WHERE EXISTS(SELECT 1 FROM air001_signed_fixture.section9_dated_flight_occurrences_v1
 WHERE id=p_occurrence)
$fn$;
CREATE OR REPLACE FUNCTION air001_signed_fixture.section9_delayed_turnaround_clear_v1(
 p_aircraft uuid,p_occurrence uuid,p_when timestamptz)
RETURNS boolean LANGUAGE sql STABLE AS $fn$
 SELECT EXISTS(SELECT 1 FROM air001_signed_fixture.section9_dated_flight_occurrences_v1
 WHERE id=p_occurrence AND aircraft_inventory_id=p_aircraft)
$fn$;

ALTER TABLE air001_signed_fixture.airline_aircraft_inventory ADD COLUMN ownership_type text DEFAULT 'leased';
CREATE TABLE air001_signed_fixture.test_coverage(eligible boolean);
INSERT INTO air001_signed_fixture.test_coverage VALUES(false);
CREATE FUNCTION air001_signed_fixture.aircraft_lease_departure_coverage_v1(uuid,uuid,timestamptz,timestamptz) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('eligible',eligible) FROM air001_signed_fixture.test_coverage $$;
-- Exact read-only PROD SQL source captured 2026-11-24. CI ONLY; no keys, users or data.
-- Never apply this snapshot file as a production migration; use drift-guarded
-- patch 20261123200000 to preserve future delayed/crew fixes.
\set ON_ERROR_STOP on
DO $gate$ BEGIN IF current_database()<>'airlinerra_air001_test' OR current_user<>'postgres' THEN RAISE EXCEPTION 'REAL_MOVEMENT_SNAPSHOT_DISPOSABLE_ONLY';END IF;END $gate$;
CREATE OR REPLACE FUNCTION air001_signed_fixture.section9_record_signed_operated_flight_movement_v1(p_airline uuid, p_schedule uuid, p_schedule_version integer, p_local_date date, p_weekly_entry integer, p_phase text, p_event_utc timestamp with time zone, p_event_id text, p_verified_hmac text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'air001_signed_fixture', 'pg_catalog', 'pg_catalog'
AS $function$
DECLARE world_state record;clock_row record;s record;
 hour_proof jsonb;activation_guard record;execution_guard record;engine_guard record;
 capacity record;origin_tz text; weekly_item jsonb;
 local_departure timestamp; scheduled_dep timestamptz;
 scheduled_arr timestamptz; occurrence text;
 fleet record; anchor record;pos record; existing record;
 position_exists boolean:=false; resolution jsonb;starter jsonb;
 timing record; dated_id uuid; dated_status text;
 change_count int; v_signer_secret text; v_expected_sig text; v_signing_payload text;
BEGIN
 IF p_airline IS NULL OR p_schedule IS NULL
  OR p_schedule_version IS NULL OR p_schedule_version<1
  OR p_local_date IS NULL OR p_local_date NOT BETWEEN
   DATE '2000-01-01' AND DATE '2199-12-31'
  OR p_weekly_entry IS NULL OR p_weekly_entry NOT BETWEEN 1 AND 7
  OR p_phase IS NULL OR p_phase NOT IN ('departed','arrived')
  OR p_event_utc IS NULL
  OR (p_event_utc AT TIME ZONE 'UTC')::date NOT BETWEEN
      DATE '2000-01-01' AND DATE '2199-12-31'
  OR length(coalesce(p_event_id,'')) NOT BETWEEN 12 AND 128
  OR coalesce(p_event_id,'') !~ '^[A-Za-z0-9._:-]+$'
  OR coalesce(p_verified_hmac,'') !~ '^[a-f0-9]{64}$'
 THEN RAISE EXCEPTION USING ERRCODE='22023',
  MESSAGE='SECTION9_INVALID_OPERATED_FLIGHT_ENGINE_EVENT';END IF;
 IF current_user IS DISTINCT FROM 'postgres' THEN
  RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_TRUSTED_MOVEMENT_ENGINE_ONLY';END IF;
 -- Require the exact canonical HMAC of this game event, not merely
 -- a 64-character hex string. Only the trusted game scheduler has
 -- access to the encrypted signing secret.
 IF date_trunc('second',p_event_utc) IS DISTINCT FROM p_event_utc THEN
  RAISE EXCEPTION USING ERRCODE='42501',
    MESSAGE='SECTION9_MOVEMENT_TIME_MUST_BE_EXACT_SECOND';END IF;
 SELECT decrypted_secret INTO v_signer_secret FROM air001_signed_vault.decrypted_secrets
 WHERE name='airlinerra_operated_flight_auto_signing_v1';
 IF v_signer_secret IS NULL OR length(v_signer_secret)<64 THEN
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_MOVEMENT_SIGNING_KEY_MISSING';END IF;
 v_signing_payload:=concat_ws(E'\n',
  'airlinerra-operated-game-event-v1','1',p_airline::text,
  p_schedule::text,p_schedule_version::text,p_local_date::text,
  p_weekly_entry::text,p_phase,
  to_char(p_event_utc AT TIME ZONE 'UTC',
   'YYYY-MM-DD"T"HH24:MI:SS"Z"'),p_event_id);
 v_expected_sig:=encode(extensions.hmac(
  pg_catalog.convert_to(v_signing_payload,'UTF8'),
  pg_catalog.convert_to(v_signer_secret,'UTF8'),
  'sha256'),'hex');
 IF v_expected_sig IS DISTINCT FROM p_verified_hmac THEN
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_MOVEMENT_EVENT_SIGNATURE_INVALID';END IF;
 hour_proof:=air001_signed_fixture.section9_verified_berlin_game_hour_v1();
 IF hour_proof->>'authoritativeGameHourAvailable' IS DISTINCT FROM 'true'
 OR p_event_utc>(hour_proof->>'gameHourUtc')::timestamptz+interval '2 seconds' THEN
  RETURN jsonb_build_object('status','blocked_unverified_game_hour',
  'movementRecorded',false,'ledgerPosted',false,'bookingsCreated',false,
  'flightActivated',false);END IF;
 SELECT release_state,enabled_at INTO activation_guard
 FROM air001_signed_fixture.section9_activation_release_policy_v1 WHERE world_id=1;
 SELECT release_state,enabled_at INTO execution_guard
 FROM air001_signed_fixture.section9_trusted_execution_release_policy_v1 WHERE world_id=1;
 SELECT * INTO engine_guard
 FROM air001_signed_fixture.section9_flight_engine_readiness_audit_v1 WHERE world_id=1;
 IF activation_guard.release_state IS DISTINCT FROM 'enabled'
 OR activation_guard.enabled_at IS NULL
 OR execution_guard.release_state IS DISTINCT FROM 'enabled'
 OR execution_guard.enabled_at IS NULL
 OR engine_guard.trusted_flight_execution_release IS DISTINCT FROM 'ACTIVATED'
 OR engine_guard.fuel_transaction_release IS DISTINCT FROM 'ACTIVATED'
 OR engine_guard.automatic_flight_and_fuel_settlement_enabled IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status','blocked_unreleased_movement_engine',
   'movementRecorded',false,'ledgerPosted',false,'bookingsCreated',false,
   'flightActivated',false);END IF;
 -- Signed proof cannot turn a future scheduled event into an early movement.
 IF p_event_utc>clock_timestamp()+interval '2 seconds' THEN
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_FUTURE_OPERATED_MOVEMENT_FORBIDDEN';
 END IF;
 SELECT state,opens_at INTO world_state
 FROM air001_signed_fixture.airlinerra_game_worlds WHERE id=1 FOR SHARE;
 IF world_state.state IS DISTINCT FROM 'active'
  OR world_state.opens_at IS NULL
  OR world_state.opens_at>clock_timestamp() THEN
  RETURN jsonb_build_object('status','blocked_world_not_open',
   'movementRecorded',false,'bookingsCreated',false,
   'ledgerPosted',false,'flightActivated',false);
 END IF;
 SELECT * INTO clock_row FROM air001_signed_fixture.holding_world_clock_v1
 WHERE world_id=1 FOR SHARE;
 IF clock_row.clock_source IS DISTINCT FROM 'authoritative_game_engine'
  OR clock_row.confirmed_game_date IS NULL
  OR clock_row.last_verified_at IS NULL
  OR length(coalesce(clock_row.engine_proof_ref,''))<12
  OR clock_row.confirmed_game_date<
      (p_event_utc AT TIME ZONE 'UTC')::date
  OR clock_row.confirmed_game_date<p_local_date
  OR NOT EXISTS(
   SELECT 1 FROM air001_signed_fixture.section9_verified_game_tick_receipts_v1 t
   WHERE t.world_id=1
    AND t.game_date=(p_event_utc AT TIME ZONE 'UTC')::date)
 THEN RETURN jsonb_build_object('status','blocked_unverified_game_clock',
   'movementRecorded',false,'bookingsCreated',false,
   'ledgerPosted',false,'flightActivated',false);
 END IF;

 SELECT d.id,d.airline_id,d.aircraft_inventory_id,d.configuration_id,
  d.version,d.status,d.operationally_verified,d.weekly_schedule,
  d.origin_airport_key,d.destination_airport_key,
  d.reference_departure_utc,d.reference_arrival_utc,
  f.fleet_status,f.configuration_id AS fleet_configuration
 INTO s
 FROM air001_signed_fixture.airline_flight_schedule_drafts_v1 d
 JOIN air001_signed_fixture.airline_aircraft_inventory f
  ON f.id=d.aircraft_inventory_id AND f.airline_id=d.airline_id
 WHERE d.world_id=1 AND d.airline_id=p_airline AND d.id=p_schedule
 FOR SHARE OF d;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_OPERATED_FLIGHT_SCHEDULE_NOT_REGISTERED';END IF;
 IF s.version IS DISTINCT FROM p_schedule_version
  OR s.status<>'active' OR s.operationally_verified IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status','blocked_schedule_not_operational',
   'movementRecorded',false,'bookingsCreated',false,
   'ledgerPosted',false,'flightActivated',false);
 END IF;
 IF s.fleet_status<>'in_service'
  OR s.fleet_configuration IS DISTINCT FROM s.configuration_id
 THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_OPERATED_AIRCRAFT_NOT_IN_SERVICE';END IF;
 SELECT cap.schedule_id,cap.verification_source INTO capacity
 FROM air001_signed_fixture.section9_verified_schedule_capacity_v1 cap
 WHERE cap.schedule_id=p_schedule AND cap.airline_id=p_airline
  AND cap.schedule_version=p_schedule_version FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_OPERATED_FLIGHT_CAPACITY_NOT_VERIFIED';END IF;
 IF p_weekly_entry>jsonb_array_length(s.weekly_schedule) THEN
  RAISE EXCEPTION USING ERRCODE='22023',
   MESSAGE='SECTION9_OPERATED_WEEKLY_ENTRY_MISSING';END IF;
 weekly_item:=s.weekly_schedule->(p_weekly_entry-1);
 IF jsonb_typeof(weekly_item)<>'object'
  OR coalesce(weekly_item->>'day','')!~'^[0-6]$'
  OR coalesce(weekly_item->>'time','')!~
      '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  OR (weekly_item->>'day')::int<>extract(isodow FROM p_local_date)::int-1
 THEN RAISE EXCEPTION USING ERRCODE='22023',
  MESSAGE='SECTION9_OPERATED_WEEKLY_TIMETABLE_INVALID';END IF;
 SELECT tz.timezone_iana INTO origin_tz
 FROM air001_signed_fixture.airport_reference_profiles tz
 JOIN pg_catalog.pg_timezone_names names
  ON names.name=tz.timezone_iana
 WHERE tz.world_id=1 AND tz.airport_key=s.origin_airport_key;
 IF origin_tz IS NULL THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_OPERATED_ORIGIN_TIMEZONE_UNVERIFIED';END IF;
 local_departure:=p_local_date+
  (weekly_item->>'time')::time;
 scheduled_dep:=local_departure AT TIME ZONE origin_tz;
 scheduled_arr:=scheduled_dep+
  (s.reference_arrival_utc-s.reference_departure_utc);
 IF (scheduled_dep AT TIME ZONE origin_tz) IS DISTINCT FROM local_departure
  OR EXISTS(
    SELECT 1 FROM generate_series(-12,12) AS alternative(offset_15m)
    WHERE alternative.offset_15m<>0
      AND ((scheduled_dep+
        make_interval(mins=>alternative.offset_15m*15))
        AT TIME ZONE origin_tz)=local_departure)
 THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_OPERATED_LOCAL_TIME_AMBIGUOUS_OR_NONEXISTENT';END IF;
 -- Provisional GAME event-time envelope, not an airline delay certificate.
 IF (p_phase='departed' AND (
    p_event_utc<scheduled_dep-interval '2 hours'
    OR p_event_utc>scheduled_dep+interval '24 hours'))
  OR (p_phase='arrived' AND (
    p_event_utc<scheduled_dep
    OR p_event_utc>scheduled_arr+interval '48 hours'))
 THEN RAISE EXCEPTION USING ERRCODE='22023',
  MESSAGE='SECTION9_OPERATED_EVENT_OUTSIDE_SCHEDULE_WINDOW';END IF;
 occurrence:=p_schedule::text||':'||p_local_date::text||':'||
  p_weekly_entry::text;

 -- Serialize all physical movement updates by aircraft, even if two
 -- independent schedules or concurrent workers try to depart together.
 SELECT id INTO fleet FROM air001_signed_fixture.airline_aircraft_inventory
 WHERE id=s.aircraft_inventory_id AND airline_id=p_airline
 AND fleet_status='in_service' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_OPERATED_AIRCRAFT_NO_LONGER_AVAILABLE';END IF;

 -- Exact event retries are stable even after another event (e.g. arrival).
 SELECT * INTO existing
 FROM air001_signed_fixture.section9_operated_flight_movements_v1 m
 WHERE m.engine_event_id=p_event_id OR
  (m.flight_occurrence_id=occurrence AND m.phase=p_phase)
 ORDER BY (m.engine_event_id=p_event_id) DESC LIMIT 1;
 IF FOUND THEN
  IF existing.engine_event_id IS DISTINCT FROM p_event_id OR
   existing.event_hmac_sha256 IS DISTINCT FROM p_verified_hmac OR
   existing.airline_id IS DISTINCT FROM p_airline OR
   existing.schedule_id IS DISTINCT FROM p_schedule OR
   existing.schedule_version IS DISTINCT FROM p_schedule_version OR
   existing.weekly_entry IS DISTINCT FROM p_weekly_entry OR
   existing.flight_local_date IS DISTINCT FROM p_local_date OR
   existing.phase IS DISTINCT FROM p_phase OR
   existing.actual_event_utc IS DISTINCT FROM p_event_utc
  THEN RAISE EXCEPTION USING ERRCODE='23505',
   MESSAGE='SECTION9_OPERATED_EVENT_REPLAY_CONFLICT';END IF;
  RETURN jsonb_build_object('status','operated_movement_replayed',
   'flightOccurrenceId',occurrence,'phase',p_phase,
   'movementRecorded',false,'replayed',true,
   'bookingsCreated',false,'ledgerPosted',false,
   'flightActivated',false);
 END IF;

 -- A delayed dated occurrence has an exact authorised time, while its
 -- original timetable remains the immutable signed schedule identity.
 SELECT o.id,o.booking_status INTO dated_id,dated_status
 FROM air001_signed_fixture.section9_dated_flight_occurrences_v1 o
 WHERE o.schedule_id=p_schedule AND o.schedule_version=p_schedule_version
 AND o.flight_local_date=p_local_date AND o.weekly_entry=p_weekly_entry AND o.airline_id=p_airline;
 IF FOUND THEN
  IF dated_status='cancelled' THEN RAISE EXCEPTION 'SECTION9_CANCELLED_OCCURRENCE_MOVEMENT_FORBIDDEN';END IF;
  SELECT * INTO timing FROM air001_signed_fixture.section9_effective_dispatch_window_v1(dated_id);
  IF timing.is_delayed AND (NOT timing.dispatch_allowed OR p_event_utc IS DISTINCT FROM
    CASE WHEN p_phase='departed' THEN timing.effective_departure_utc ELSE timing.effective_arrival_utc END)
  THEN RAISE EXCEPTION 'SECTION9_REPLACEMENT_MOVEMENT_TIME_NOT_AUTHORIZED';END IF;
  IF p_phase='departed' AND NOT air001_signed_fixture.section9_delayed_turnaround_clear_v1(s.aircraft_inventory_id,dated_id,p_event_utc)
  THEN RAISE EXCEPTION 'SECTION9_DELAYED_TURNAROUND_INCOMPLETE';END IF;
 END IF;


 IF p_phase='departed' AND EXISTS(
  SELECT 1 FROM air001_signed_fixture.airline_aircraft_inventory
  WHERE id=s.aircraft_inventory_id AND airline_id=p_airline AND ownership_type='leased'
 ) THEN
  IF dated_id IS NULL THEN
   RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='LEASE_DATED_DEPARTURE_REQUIRED';
  END IF;
  IF air001_signed_fixture.aircraft_lease_departure_coverage_v1(
   p_airline,s.aircraft_inventory_id,p_event_utc,
   greatest(timing.effective_arrival_utc,p_event_utc+(scheduled_arr-scheduled_dep))
  )->>'eligible' IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='AIRCRAFT_LEASE_PAYMENT_COVERAGE_REQUIRED';
  END IF;
 END IF;
 SELECT delivery_anchor.airport_key,delivery_anchor.anchored_game_date,
  source.order_status,inspection.inspection_status,
  source.registration AS order_registration,
  source.configuration_id AS order_configuration,
  i.registration AS fleet_registration
 INTO anchor
 FROM air001_signed_fixture.section9_aircraft_delivery_position_v1 delivery_anchor
 JOIN air001_signed_fixture.aircraft_acquisition_orders_v1 source
  ON source.order_id=delivery_anchor.acquisition_order_id
   AND source.airline_id=delivery_anchor.airline_id
   AND source.aircraft_inventory_id=delivery_anchor.aircraft_inventory_id
 JOIN air001_signed_fixture.aircraft_delivery_inspections_v1 inspection
  ON inspection.inspection_id=delivery_anchor.inspection_id
   AND inspection.order_id=source.order_id
   AND inspection.inspection_status='approved'
   AND inspection.reviewed_at=delivery_anchor.inspection_reviewed_at
   AND inspection.reviewer_reference=delivery_anchor.reviewer_reference
 JOIN air001_signed_fixture.airline_aircraft_inventory i
  ON i.id=delivery_anchor.aircraft_inventory_id AND i.airline_id=delivery_anchor.airline_id
 WHERE delivery_anchor.aircraft_inventory_id=s.aircraft_inventory_id
  AND delivery_anchor.airline_id=p_airline
  AND delivery_anchor.anchored_game_date<=
   (p_event_utc AT TIME ZONE 'UTC')::date
  AND source.delivery_home_airport_key=delivery_anchor.airport_key
  AND source.order_status='delivered_pending_inspection';
 IF NOT FOUND THEN
  starter:=air001_signed_fixture.section9_starter_origin_evidence_v1(
   p_airline,s.aircraft_inventory_id,
   (p_event_utc AT TIME ZONE 'Europe/Berlin')::date);
  IF starter->>'verified' IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION USING ERRCODE='42501',
    MESSAGE='SECTION9_OPERATED_AIRCRAFT_INITIAL_POSITION_UNVERIFIED';
  END IF;
  anchor.airport_key:=starter->>'airportKey';
 ELSIF anchor.order_registration IS DISTINCT FROM anchor.fleet_registration
  OR anchor.order_configuration IS DISTINCT FROM s.configuration_id
 THEN
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_OPERATED_AIRCRAFT_DELIVERY_ANCHOR_UNVERIFIED';
 END IF;
 SELECT * INTO pos
 FROM air001_signed_fixture.section9_aircraft_current_position_v1
 WHERE aircraft_inventory_id=s.aircraft_inventory_id FOR UPDATE;
 position_exists:=FOUND;
 IF position_exists AND pos.airline_id IS DISTINCT FROM p_airline THEN
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_OPERATED_AIRCRAFT_POSITION_AIRLINE_CHANGED';END IF;
 IF p_phase='arrived' AND NOT EXISTS(
  SELECT 1 FROM air001_signed_fixture.section9_operated_flight_movements_v1 m
  WHERE m.flight_occurrence_id=occurrence AND m.phase='departed'
   AND m.aircraft_inventory_id=s.aircraft_inventory_id)
 THEN RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_OPERATED_ARRIVAL_WITHOUT_DEPARTURE_EVENT';END IF;
 resolution:=air001_signed_fixture.section9_aircraft_movement_decision_v1(
  p_phase,
  CASE WHEN position_exists THEN pos.location_status ELSE 'grounded' END,
  CASE WHEN position_exists THEN pos.airport_key ELSE anchor.airport_key END,
  CASE WHEN position_exists THEN pos.current_flight_occurrence_id ELSE NULL END,
  CASE WHEN position_exists THEN pos.last_event_utc ELSE NULL END,
  CASE WHEN position_exists THEN pos.last_departure_utc ELSE NULL END,
  s.origin_airport_key,s.destination_airport_key,occurrence,p_event_utc
 );
 IF resolution->>'allowed'<>'true' THEN
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_OPERATED_'||resolution->>'reason';END IF;
 INSERT INTO air001_signed_fixture.section9_operated_flight_movements_v1(
  world_id,engine_event_id,event_hmac_sha256,
  airline_id,aircraft_inventory_id,schedule_id,schedule_version,
  weekly_entry,flight_local_date,flight_occurrence_id,phase,
  origin_airport_key,destination_airport_key,
  scheduled_departure_utc,scheduled_arrival_utc,actual_event_utc)
 VALUES(1,p_event_id,p_verified_hmac,p_airline,s.aircraft_inventory_id,
  p_schedule,p_schedule_version,p_weekly_entry,p_local_date,
  occurrence,p_phase,s.origin_airport_key,s.destination_airport_key,
  scheduled_dep,scheduled_arr,p_event_utc);
 INSERT INTO air001_signed_fixture.section9_aircraft_current_position_v1(
  aircraft_inventory_id,world_id,airline_id,
  location_status,airport_key,current_flight_occurrence_id,
  last_event_utc,last_departure_utc,last_arrival_utc,
  last_engine_event_id)
 VALUES(s.aircraft_inventory_id,1,p_airline,
  resolution->>'newState',resolution->>'newAirport',
  CASE WHEN p_phase='departed' THEN occurrence ELSE NULL END,
  p_event_utc,
  CASE WHEN p_phase='departed' THEN p_event_utc ELSE pos.last_departure_utc END,
  CASE WHEN p_phase='arrived' THEN p_event_utc
       ELSE pos.last_arrival_utc END,
  p_event_id)
 ON CONFLICT(aircraft_inventory_id) DO UPDATE SET
  location_status=excluded.location_status,
  airport_key=excluded.airport_key,
  current_flight_occurrence_id=excluded.current_flight_occurrence_id,
  last_event_utc=excluded.last_event_utc,
  last_departure_utc=excluded.last_departure_utc,
  last_arrival_utc=excluded.last_arrival_utc,
  last_engine_event_id=excluded.last_engine_event_id,
  updated_at=clock_timestamp()
 WHERE air001_signed_fixture.section9_aircraft_current_position_v1.airline_id=
  excluded.airline_id;
 GET DIAGNOSTICS change_count=ROW_COUNT;
 IF change_count<>1 THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_OPERATED_AIRCRAFT_POSITION_WRITE_CONFLICT';END IF;
 RETURN jsonb_build_object(
  'status',CASE WHEN p_phase='departed' THEN
    'operated_flight_departure_recorded' ELSE
    'operated_flight_arrival_recorded' END,
  'flightOccurrenceId',occurrence,'phase',p_phase,
  'aircraftInventoryId',s.aircraft_inventory_id,
  'locationStatus',resolution->>'newState',
  'lastVerifiedAirport',resolution->>'newAirport',
  'movementRecorded',true,'replayed',false,
  'bookingsCreated',false,'ledgerPosted',false,
  'flightActivated',false,'canActivateNormalFlight',false);
END $function$
;

DO $test$
DECLARE a uuid:='22222222-2222-4222-8222-222222222222'; s uuid:='11111111-1111-4111-8111-111111111111'; t timestamptz:='2026-11-23 18:00+00'; e text:='AIR001-SIGNED-DEPARTURE'; sig text; j jsonb;
BEGIN
 sig:=air001_signed_fixture.test_sign_event(e,t,1);
 BEGIN
 PERFORM air001_signed_fixture.section9_record_signed_operated_flight_movement_v1(a,s,1,'2026-11-23',1,'departed',t,e,sig);
 RAISE EXCEPTION 'Unpaid departure unexpectedly accepted';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'AIRCRAFT_LEASE_PAYMENT_COVERAGE_REQUIRED' THEN RAISE; END IF; END;
 IF EXISTS(SELECT 1 FROM air001_signed_fixture.section9_operated_flight_movements_v1) THEN RAISE EXCEPTION 'Unpaid movement written'; END IF;
 UPDATE air001_signed_fixture.test_coverage SET eligible=true;
 j:=air001_signed_fixture.section9_record_signed_operated_flight_movement_v1(a,s,1,'2026-11-23',1,'departed',t,e,sig);
 IF j->>'movementRecorded' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Paid movement failed %',j; END IF;
 UPDATE air001_signed_fixture.test_coverage SET eligible=false;
 j:=air001_signed_fixture.section9_record_signed_operated_flight_movement_v1(a,s,1,'2026-11-23',1,'departed',t,e,sig);
 IF j->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Replay failed %',j; END IF;
 RAISE NOTICE 'PASS: signed unpaid rejection, paid departure and replay after coverage loss';
 t:='2026-11-23 19:00+00'; e:='AIR001-SIGNED-ARRIVAL';
 sig:=encode(extensions.hmac(convert_to(concat_ws(E'\n','airlinerra-operated-game-event-v1','1',a::text,s::text,'1','2026-11-23','1','arrived',to_char(t AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),e),'UTF8'),convert_to(repeat('a',80),'UTF8'),'sha256'),'hex');
 j:=air001_signed_fixture.section9_record_signed_operated_flight_movement_v1(a,s,1,'2026-11-23',1,'arrived',t,e,sig);
 IF j->>'movementRecorded' IS DISTINCT FROM 'true' OR NOT EXISTS(SELECT 1 FROM air001_signed_fixture.section9_aircraft_current_position_v1 WHERE location_status='grounded' AND airport_key='TEST-BBB') THEN RAISE EXCEPTION 'Arrival after coverage loss failed %',j; END IF;
 RAISE NOTICE 'PASS: signed arrival after payment coverage loss';

END $test$;
ROLLBACK;
