-- A single bounded lifecycle tick, using the existing authoritative game clock.
-- This is intentionally restricted to the dedicated local full-schema clone.
BEGIN;
DO $guard$ BEGIN
 IF current_database()<>'airlinerra_world1_local' OR current_user<>'postgres'
  OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
  RAISE EXCEPTION 'AIR007 requires a dedicated local World 1 database';
 END IF;
END $guard$;
CREATE FUNCTION airlinerra_game.run_local_world1_acquisition_cycle_v1()
 RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE stage record; r jsonb; results jsonb:='{}'; game_now timestamptz;
BEGIN
 IF current_database()<>'airlinerra_world1_local' OR current_user<>'postgres'
  OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 IF NOT pg_try_advisory_xact_lock(583729,10058) THEN RETURN jsonb_build_object('status','cycle_busy'); END IF;
 game_now:=airlinerra_game.section9_verified_world_instant_v1();
 IF game_now IS NULL OR game_now>clock_timestamp() THEN RETURN jsonb_build_object('status','game_clock_unverified'); END IF;
 -- Preflight all workers before any mutation. No partial installation may
 -- accidentally open the auction path or debit lease/credit payments.
 FOR stage IN SELECT * FROM (VALUES
 ('auction','settle_used_aircraft_auctions_v1(integer)','SELECT to_jsonb(airlinerra_game.settle_used_aircraft_auctions_v1(10))'),
 ('ferry','run_acquisition_ferry_cycle_v1()','SELECT airlinerra_game.run_acquisition_ferry_cycle_v1()'),
 ('factory_rent','run_private_factory_lease_billing_v1(integer)','SELECT airlinerra_game.run_private_factory_lease_billing_v1(10)'),
 ('used_rent','run_used_aircraft_lease_billing_v1(integer)','SELECT airlinerra_game.run_used_aircraft_lease_billing_v1(10)'),
 ('credit','run_private_factory_credit_billing_v1(integer)','SELECT airlinerra_game.run_private_factory_credit_billing_v1(10)'),
 ('factory_expiry','review_run_factory_lease_closeout_v1(integer)','SELECT airlinerra_game.review_run_factory_lease_closeout_v1(10)'),
 ('used_expiry','review_run_used_lease_closeout_v1(integer)','SELECT airlinerra_game.review_run_used_lease_closeout_v1(10)')
 ) a(name,signature,statement) LOOP
  IF to_regprocedure('airlinerra_game.'||stage.signature) IS NULL THEN
   RETURN jsonb_build_object('status','worker_missing','stage',stage.name);
  END IF;
 END LOOP;
 -- Market-specific workers independently check their release and evidence.
 -- A failed settlement cannot suppress later airborne arrival or debt service.
 FOR stage IN SELECT * FROM (VALUES
 ('auction','SELECT to_jsonb(airlinerra_game.settle_used_aircraft_auctions_v1(10))'),
 ('ferry','SELECT airlinerra_game.run_acquisition_ferry_cycle_v1()'),
 ('factory_rent','SELECT airlinerra_game.run_private_factory_lease_billing_v1(10)'),
 ('used_rent','SELECT airlinerra_game.run_used_aircraft_lease_billing_v1(10)'),
 ('credit','SELECT airlinerra_game.run_private_factory_credit_billing_v1(10)'),
 ('factory_expiry','SELECT airlinerra_game.review_run_factory_lease_closeout_v1(10)'),
 ('used_expiry','SELECT airlinerra_game.review_run_used_lease_closeout_v1(10)')
 ) a(name,statement) LOOP
  BEGIN
   EXECUTE stage.statement INTO r;
   results:=results||jsonb_build_object(stage.name,r);
  EXCEPTION WHEN OTHERS THEN
   results:=results||jsonb_build_object(stage.name,jsonb_build_object('status','stage_failed','sqlstate',SQLSTATE));
  END;
 END LOOP;
 RETURN jsonb_build_object('status','cycle_checked','gameNow',game_now,'results',results);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.run_local_world1_acquisition_cycle_v1() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
