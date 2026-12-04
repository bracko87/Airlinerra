-- Minimal synthetic dependency fixture for the route cancellation candidate.
-- No hosted credentials, real airline data, or storage feature setup.
\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database()<>'airlinerra_route_cancel_test' OR coalesce(inet_server_addr()::text,'127.0.0.1') NOT IN('127.0.0.1','::1') THEN RAISE EXCEPTION 'Isolated test DB only'; END IF;END $$;
CREATE SCHEMA airlinerra_game;
DO $$ DECLARE r text;BEGIN FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN',r);END IF;END LOOP;END $$;

CREATE TABLE airlinerra_game.airlines(id uuid PRIMARY KEY,owner_player_id uuid,world_id smallint);
CREATE TABLE airlinerra_game.world_memberships(world_id smallint,player_id uuid,state text);
CREATE TABLE airlinerra_game.airline_flight_schedule_drafts_v1(id uuid PRIMARY KEY,airline_id uuid,world_id smallint,version int,status text,operationally_verified boolean,weekly_schedule jsonb,reference_departure_utc timestamptz,reference_arrival_utc timestamptz,origin_airport_key text,destination_airport_key text,updated_at timestamptz);
CREATE TABLE airlinerra_game.airport_reference_profiles(world_id smallint,airport_key text,timezone_iana text);
CREATE TABLE airlinerra_game.section6_airport_slot_capacity_v1(world_id smallint,airport_key text);
CREATE TABLE airlinerra_game.section6_weekly_airport_slot_reservations_v1(schedule_id uuid,airport_key text,direction text);
CREATE TABLE airlinerra_game.section9_dated_flight_occurrences_v1(id uuid PRIMARY KEY,schedule_id uuid,airline_id uuid,schedule_version int,flight_local_date date,weekly_entry int,departure_utc timestamptz,booking_status text,booked_seats int,recognized_revenue_usd numeric,source_kind text);
CREATE TABLE airlinerra_game.section9_occurrence_capacity_inventory_v1(physical_flight_id text PRIMARY KEY,airline_id uuid,schedule_id uuid,schedule_version int,departure_utc timestamptz,passengers_held int,cargo_held_tonnes numeric);
CREATE TABLE airlinerra_game.section9_operated_flight_movements_v1(flight_occurrence_id text,schedule_id uuid,phase text);
CREATE TABLE airlinerra_game.section9_actual_ticket_finance_preparations_v1(physical_flight_id text);
CREATE TABLE airlinerra_game.section9_route_posted_flight_financials_v1(physical_flight_id text);
CREATE TABLE airlinerra_game.section9_passenger_reservation_batches_v1(occurrence_id uuid,seats_requested int,quoted_fare_usd numeric,reservation_status text,paid_upfront boolean,recognized_revenue_usd numeric);
CREATE TABLE airlinerra_game.section9_atomic_itinerary_holds_v1(source_allocation_key text,physical_flight_ids text[],status text,cargo_tonnes numeric);
CREATE TABLE airlinerra_game.section9_flight_cancellation_receipts_v1(occurrence_id uuid PRIMARY KEY,physical_flight_id text,airline_id uuid,cancelled_at timestamptz,reason text CONSTRAINT section9_flight_cancellation_receipts_v1_reason_check CHECK(reason IN('maximum_delay_exceeded','aircraft_at_wrong_airport')),cancelled_seats int,released_held_seats int,cancelled_holds int,foregone_ticket_quote_usd numeric);
CREATE TABLE airlinerra_game.section9_disruption_release_v1(world_id smallint,cancellation_enabled boolean);
INSERT INTO airlinerra_game.section9_disruption_release_v1 VALUES(1,true);
CREATE TABLE airlinerra_game.fixture_clock(now_utc timestamptz);
INSERT INTO airlinerra_game.fixture_clock VALUES('2026-12-04 15:00:00+00');
CREATE FUNCTION airlinerra_game.section9_verified_world_instant_v1() RETURNS timestamptz LANGUAGE sql STABLE AS $$SELECT now_utc FROM airlinerra_game.fixture_clock$$;
-- Connecting itinerary recovery is outside this focused fixture; refuse it rather than simulate success.
CREATE FUNCTION airlinerra_game.section9_automatic_disruption_ready_v1() RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
CREATE FUNCTION airlinerra_game.section9_recover_connecting_passengers_v1(text,text,integer) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"recovered":false}'::jsonb$$;
-- Existing production definitions are installed by the candidate, after fixture construction.
CREATE OR REPLACE FUNCTION airlinerra_game.section9_cancel_with_passenger_recovery_v1(p_occurrence uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'airlinerra_game'
AS $function$
DECLARE physical text; h record; response jsonb; n int:=0;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'PRIVATE_CONNECTION_CANCELLATION';END IF;
 IF NOT airlinerra_game.section9_automatic_disruption_ready_v1() THEN
 RETURN airlinerra_game.section9_cancel_unflown_occurrence_v1(p_occurrence,p_reason);END IF;
 PERFORM pg_advisory_xact_lock(583729,10041);
 SELECT o.schedule_id::text||':'||o.flight_local_date::text||':'||o.weekly_entry::text INTO physical FROM airlinerra_game.section9_dated_flight_occurrences_v1 o WHERE o.id=p_occurrence;
 IF physical IS NULL THEN RETURN jsonb_build_object('status','unknown_occurrence','cancelled',false);END IF;
 BEGIN
 FOR h IN SELECT source_allocation_key FROM airlinerra_game.section9_atomic_itinerary_holds_v1
 WHERE physical=ANY(physical_flight_ids) AND status='preflight_only' AND cardinality(physical_flight_ids)=2
 ORDER BY source_allocation_key
 LOOP
  response:=airlinerra_game.section9_recover_connecting_passengers_v1(h.source_allocation_key,physical,1440);
  IF response->>'recovered' IS DISTINCT FROM 'true' THEN RAISE SQLSTATE 'ZX003';END IF;
  n:=n+1;
 END LOOP;
 response:=airlinerra_game.section9_cancel_unflown_occurrence_v1(p_occurrence,p_reason);
 IF response->>'cancelled' IS DISTINCT FROM 'true' THEN RAISE SQLSTATE 'ZX003';END IF;
 EXCEPTION WHEN SQLSTATE 'ZX003' THEN
 RETURN jsonb_build_object('status','integrated_cancellation_recovery_blocked','cancelled',false,'recoveryRolledBack',true,'detail',response);
 END;
 RETURN response||jsonb_build_object('connectionsRecovered',n);
END;
$function$
;

INSERT INTO airlinerra_game.airlines VALUES('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003',1);
INSERT INTO airlinerra_game.world_memberships VALUES(1,'00000000-0000-4000-8000-000000000003','active');
INSERT INTO airlinerra_game.airport_reference_profiles VALUES(1,'A','UTC'),(1,'B','UTC');
INSERT INTO airlinerra_game.section6_airport_slot_capacity_v1 VALUES(1,'A'),(1,'B');
INSERT INTO airlinerra_game.airline_flight_schedule_drafts_v1
SELECT ('00000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'00000000-0000-4000-8000-000000000001',1,1,'active',true,'[{"day":4,"time":"16:00"}]'::jsonb,'2026-12-04 16:00+00','2026-12-04 17:00+00','A','B',now()
FROM generate_series(10,14) i;
INSERT INTO airlinerra_game.section6_weekly_airport_slot_reservations_v1 SELECT id,'A','departure' FROM airlinerra_game.airline_flight_schedule_drafts_v1 UNION ALL SELECT id,'B','arrival' FROM airlinerra_game.airline_flight_schedule_drafts_v1;
-- schedule 10 immediate, 11 notice, 12 single, 13 in-flight, 14 paid reservation blocker.
INSERT INTO airlinerra_game.section9_dated_flight_occurrences_v1
SELECT ('00000000-0000-4000-8000-'||lpad((i+100)::text,12,'0'))::uuid,('00000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'00000000-0000-4000-8000-000000000001',1,'2026-12-04',1,'2026-12-04 16:00+00',CASE WHEN i=13 THEN 'closed' ELSE 'open' END,10,0,'game_verified_saleable_schedule_v1' FROM generate_series(10,14) i;
INSERT INTO airlinerra_game.section9_dated_flight_occurrences_v1 VALUES('00000000-0000-4000-8000-000000000211','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001',1,'2026-12-11',1,'2026-12-11 16:00+00','open',7,0,'game_verified_saleable_schedule_v1');
INSERT INTO airlinerra_game.section9_occurrence_capacity_inventory_v1 SELECT schedule_id::text||':'||flight_local_date::text||':'||weekly_entry::text,airline_id,schedule_id,schedule_version,departure_utc,booked_seats,0 FROM airlinerra_game.section9_dated_flight_occurrences_v1;
INSERT INTO airlinerra_game.section9_passenger_reservation_batches_v1 SELECT id,booked_seats,79,'reserved',schedule_id='00000000-0000-4000-8000-000000000014',0 FROM airlinerra_game.section9_dated_flight_occurrences_v1;
INSERT INTO airlinerra_game.section9_operated_flight_movements_v1 VALUES('00000000-0000-4000-8000-000000000013:2026-12-04:1','00000000-0000-4000-8000-000000000013','departed');
