-- Supplemental fixture for aircraft_storage_dispatcher_runtime_fixture.sql.
-- Uses its existing synthetic flight IDs and only creates missing permission
-- schema objects. Safe to reapply; never points to production.
DO $guard$ BEGIN
 IF current_database()<>'airlinerra_disposable' THEN RAISE EXCEPTION 'disposable database required';END IF;
END $guard$;

ALTER TABLE airlinerra_game.airline_aircraft_inventory
 ADD COLUMN IF NOT EXISTS ownership_type text NOT NULL DEFAULT 'owned';
ALTER TABLE airlinerra_game.airport_reference_profiles
 ADD COLUMN IF NOT EXISTS country_iso text NOT NULL DEFAULT 'DE';
ALTER TABLE airlinerra_game.section9_occurrence_capacity_inventory_v1
 ADD COLUMN IF NOT EXISTS commercial_version integer NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS airlinerra_game.section9_game_permission_applications_v1(
 id uuid PRIMARY KEY,airline_id uuid,status text,permission_code text,
 ledger_entry_id uuid,issued_game_date date,valid_until_game_date date);
CREATE TABLE IF NOT EXISTS airlinerra_game.section9_operator_licence_evidence_v1(
 world_id smallint,airline_id uuid,jurisdiction_iso2 text,evidence_status text,
 valid_from date,valid_until date,evidence_reference text,issued_application_id uuid);
CREATE TABLE IF NOT EXISTS airlinerra_game.section9_route_operating_permission_evidence_v1(
 world_id smallint,airline_id uuid,origin_airport_key text,destination_airport_key text,
 service_type text,evidence_status text,valid_from date,valid_until date,
 evidence_reference text,issued_application_id uuid);

INSERT INTO airlinerra_game.section9_game_permission_applications_v1
 SELECT '55555555-5555-4555-8555-555555555555',o.airline_id,'issued',
  'AIR_OPERATOR_CERTIFICATE','66666666-6666-4666-8666-666666666666',
  o.flight_local_date-1,o.flight_local_date+1
 FROM airlinerra_game.section9_dated_flight_occurrences_v1 o
 WHERE NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_game_permission_applications_v1 a
  WHERE a.id='55555555-5555-4555-8555-555555555555');
INSERT INTO airlinerra_game.section9_game_permission_applications_v1
 SELECT '77777777-7777-4777-8777-777777777777',o.airline_id,'issued',
  'SYNTHETIC_GAME_TRAFFIC_RIGHT','88888888-8888-4888-8888-888888888888',
  o.flight_local_date-1,o.flight_local_date+1
 FROM airlinerra_game.section9_dated_flight_occurrences_v1 o
 WHERE NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_game_permission_applications_v1 a
  WHERE a.id='77777777-7777-4777-8777-777777777777');
INSERT INTO airlinerra_game.section9_operator_licence_evidence_v1
 SELECT 1,o.airline_id,'DE','verified',o.flight_local_date-1,o.flight_local_date+1,
  'game-permission-issued-v1-55555555-5555-4555-8555-555555555555',
  '55555555-5555-4555-8555-555555555555'
 FROM airlinerra_game.section9_dated_flight_occurrences_v1 o
 WHERE NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_operator_licence_evidence_v1 l
  WHERE l.issued_application_id='55555555-5555-4555-8555-555555555555');
INSERT INTO airlinerra_game.section9_route_operating_permission_evidence_v1
 SELECT 1,o.airline_id,o.origin_airport_key,o.destination_airport_key,'passenger','verified',
  o.flight_local_date-1,o.flight_local_date+1,
  'game-permission-issued-v1-77777777-7777-4777-8777-777777777777',
  '77777777-7777-4777-8777-777777777777'
 FROM airlinerra_game.section9_dated_flight_occurrences_v1 o
 WHERE NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_route_operating_permission_evidence_v1 r
  WHERE r.issued_application_id='77777777-7777-4777-8777-777777777777'
   AND r.origin_airport_key=o.origin_airport_key
   AND r.destination_airport_key=o.destination_airport_key);

CREATE OR REPLACE FUNCTION airlinerra_game.section9_required_game_traffic_permission_v1(
 text,text,text,text,date) RETURNS text LANGUAGE sql STABLE
 AS $$SELECT 'SYNTHETIC_GAME_TRAFFIC_RIGHT'::text$$;

COMMENT ON TABLE airlinerra_game.section9_game_permission_applications_v1
 IS 'Synthetic test rows only; disposable dispatcher acceptance fixture.';
