-- Synthetic PG17 disposable test for blocker and candidate-exclusion telemetry.
DO $roles$ BEGIN
 IF current_database()<>'airlinerra_disposable' THEN RAISE EXCEPTION 'disposable database required';END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon;END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated;END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role;END IF;
END $roles$;
CREATE SCHEMA IF NOT EXISTS airlinerra_game;
CREATE SCHEMA IF NOT EXISTS airlinerra;
CREATE TABLE airlinerra_game.section9_dispatch_blocker_observations_v1 (
 physical_flight_id text NOT NULL,occurrence_id uuid NOT NULL,
 phase text NOT NULL,blocker_code text NOT NULL,
 observation_source text NOT NULL DEFAULT 'dispatcher_blocker',
 observed_game_hour_utc timestamptz NOT NULL,
 first_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 occurrence_count integer NOT NULL DEFAULT 1,
 PRIMARY KEY(physical_flight_id,phase,blocker_code,observed_game_hour_utc));
CREATE TABLE airlinerra_game.section9_dated_flight_occurrences_v1(
 id uuid,schedule_id uuid,airline_id uuid,aircraft_inventory_id uuid,schedule_version int,
 flight_local_date date,weekly_entry int,departure_utc timestamptz,arrival_utc timestamptz,
 source_kind text,booking_status text,world_id int);
CREATE TABLE airlinerra_game.airline_flight_schedule_drafts_v1(
 id uuid,airline_id uuid,version int,status text,operationally_verified boolean,configuration_id bigint);
CREATE TABLE airlinerra_game.airline_aircraft_inventory(id uuid,airline_id uuid);
CREATE TABLE airlinerra.aircraft_catalog_configuration_inventory(configuration_id bigint);
CREATE TABLE airlinerra_game.airlines(id uuid);
CREATE TABLE airlinerra_game.section9_operated_flight_movements_v1(flight_occurrence_id text,phase text);
INSERT INTO airlinerra_game.section9_dated_flight_occurrences_v1 VALUES
 ('33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444',
  '55555555-5555-4555-8555-555555555555','66666666-6666-4666-8666-666666666666',1,
  current_date,1,now()-interval '5 minutes',now()+interval '55 minutes',
  'game_verified_saleable_schedule_v1','cancelled',1);
INSERT INTO airlinerra_game.airline_flight_schedule_drafts_v1 VALUES
 ('44444444-4444-4444-8444-444444444444','55555555-5555-4555-8555-555555555555',1,'active',true,1);
INSERT INTO airlinerra_game.airline_aircraft_inventory VALUES
 ('66666666-6666-4666-8666-666666666666','55555555-5555-4555-8555-555555555555');
INSERT INTO airlinerra.aircraft_catalog_configuration_inventory VALUES(1);
INSERT INTO airlinerra_game.airlines VALUES('55555555-5555-4555-8555-555555555555');
CREATE OR REPLACE FUNCTION airlinerra_game.section9_auto_dispatch_due_flight_events_v1(p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'airlinerra_game','pg_catalog' AS $function$
DECLARE evt record;reason text:='GAME_AIRCRAFT_FUEL_NOT_PROVEN';blocked integer:=0;warnings jsonb:='{}'::jsonb;
 now_utc timestamptz:=clock_timestamp();
BEGIN
  FOR evt IN
  SELECT o.id AS occurrence_id,o.schedule_id,o.airline_id,
   o.schedule_id::text||':'||o.flight_local_date::text||':'||o.weekly_entry::text physical_id,
   'departed'::text phase,now_utc AS event_time
  FROM airlinerra_game.section9_dated_flight_occurrences_v1 o
  LOOP
  IF reason IS NOT NULL THEN
    blocked:=blocked+1;
    warnings:=jsonb_set(warnings,ARRAY[reason],
      to_jsonb(coalesce((warnings->>reason)::integer,0)+1),true);
    CONTINUE;
  END IF;
  END LOOP;
 RETURN jsonb_build_object('blocked',blocked,'blockerCounts',warnings);
END $function$;
REVOKE ALL ON FUNCTION airlinerra_game.section9_auto_dispatch_due_flight_events_v1(integer)
 FROM PUBLIC,anon,authenticated,service_role;
