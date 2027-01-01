-- Local review only. Not a production migration.
DO $$ BEGIN
 IF current_database() NOT IN ('airlinerra_air001_test','airlinerra_world1_local') OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
 RAISE EXCEPTION 'LOCAL_TEST_DATABASE_REQUIRED'; END IF;
END $$;
ALTER TABLE airlinerra_game.aircraft_acquisition_orders_v1
 DROP CONSTRAINT IF EXISTS aircraft_acquisition_orders_v1_order_status_check,
 ADD CONSTRAINT aircraft_acquisition_orders_v1_order_status_check CHECK
 (order_status IN ('awaiting_delivery','delivered_pending_inspection','cancelled_with_refund','lease_completed'));
ALTER TABLE airlinerra_game.airline_aircraft_inventory
 DROP CONSTRAINT IF EXISTS airline_aircraft_inventory_fleet_status_check,
 ADD CONSTRAINT airline_aircraft_inventory_fleet_status_check CHECK
 (fleet_status IN ('in_service','maintenance','stored','retired','returned_to_lessor'));
CREATE OR REPLACE FUNCTION airlinerra_game.guard_completed_factory_lease_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 IF OLD.order_status='lease_completed' THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='COMPLETED_LEASE_IMMUTABLE';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF NEW.order_status='lease_completed' AND (OLD.transaction_type IS DISTINCT FROM 'lease' OR NEW.transaction_type IS DISTINCT FROM 'lease') THEN
  RAISE EXCEPTION 'LEASE_COMPLETION_REQUIRES_LEASE';
 END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER guard_completed_factory_lease BEFORE UPDATE OR DELETE
 ON airlinerra_game.aircraft_acquisition_orders_v1 FOR EACH ROW
 EXECUTE FUNCTION airlinerra_game.guard_completed_factory_lease_v1();
CREATE OR REPLACE FUNCTION airlinerra_game.guard_returned_factory_aircraft_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 IF OLD.fleet_status='returned_to_lessor' THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='RETURNED_AIRCRAFT_IMMUTABLE';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF NEW.fleet_status='returned_to_lessor' AND (OLD.ownership_type IS DISTINCT FROM 'leased' OR NEW.ownership_type IS DISTINCT FROM 'leased') THEN
  RAISE EXCEPTION 'AIRCRAFT_RETURN_REQUIRES_LEASE';
 END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER guard_returned_factory_aircraft BEFORE UPDATE OR DELETE
 ON airlinerra_game.airline_aircraft_inventory FOR EACH ROW
 EXECUTE FUNCTION airlinerra_game.guard_returned_factory_aircraft_v1();
REVOKE ALL ON FUNCTION airlinerra_game.guard_completed_factory_lease_v1() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION airlinerra_game.guard_returned_factory_aircraft_v1() FROM PUBLIC,anon,authenticated,service_role;

