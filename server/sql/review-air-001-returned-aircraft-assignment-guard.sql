-- Local review only. Preserve historical rows; block new assignments.
DO $$ BEGIN
 IF current_user<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR NOT (current_database()='airlinerra_world1_local' OR (current_database()='airlinerra_air001_test' AND inet_server_port()=55432)) THEN RAISE EXCEPTION 'LOCAL_TEST_DATABASE_REQUIRED'; END IF;
END $$;
CREATE OR REPLACE FUNCTION airlinerra_game.guard_returned_aircraft_assignment_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE state text;
BEGIN
 IF NEW.aircraft_inventory_id IS NULL THEN RETURN NEW; END IF;
 SELECT fleet_status INTO state FROM airlinerra_game.airline_aircraft_inventory
 WHERE id=NEW.aircraft_inventory_id FOR SHARE;
 IF state='returned_to_lessor' THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='RETURNED_AIRCRAFT_ASSIGNMENT_FORBIDDEN';
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.guard_returned_aircraft_assignment_v1() FROM PUBLIC,anon,authenticated,service_role;
DO $install$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY[
 'airline_flight_schedule_drafts_v1','airline_route_planning_drafts_v1',
 'aircraft_cabin_drafts_v1','aircraft_cabin_refit_plans_v1',
 'cabin_refit_bookings_v1','cabin_refit_prepared_quotes_v1',
 'section9_game_maintenance_jobs_v1','section9_maintenance_relocation_trips_v1',
 'aircraft_storage_booking_approvals_v1','aircraft_storage_relocation_requests_v1',
 'aircraft_storage_sessions_v1','section9_schedule_activation_preparations_v1',
 'section9_dated_flight_occurrences_v1'
 ] LOOP
 EXECUTE format('CREATE TRIGGER air001_returned_assignment_guard BEFORE INSERT OR UPDATE OF aircraft_inventory_id ON airlinerra_game.%I FOR EACH ROW EXECUTE FUNCTION airlinerra_game.guard_returned_aircraft_assignment_v1()',t);
 END LOOP;
END $install$;
