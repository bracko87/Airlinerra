\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF current_database()<>'airlinerra_world1_local' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR current_user<>'postgres'
  OR to_regprocedure('airlinerra_game.section9_verified_world_instant_v1()') IS NOT NULL THEN
  RAISE EXCEPTION 'AIR007 empty worker-interface fixture required';
 END IF;
END $$;
CREATE TABLE airlinerra_game.air007_fixture_calls(id bigint GENERATED ALWAYS AS IDENTITY,stage text);
CREATE FUNCTION airlinerra_game.section9_verified_world_instant_v1() RETURNS timestamptz LANGUAGE sql AS $$ SELECT now()-interval '1 second' $$;
CREATE FUNCTION airlinerra_game.settle_used_aircraft_auctions_v1(integer) RETURNS integer LANGUAGE plpgsql AS $$ BEGIN INSERT INTO airlinerra_game.air007_fixture_calls(stage) VALUES('auction');RETURN 1;END $$;
DO $$ DECLARE r jsonb;BEGIN
 r:=airlinerra_game.run_local_world1_acquisition_cycle_v1();
 IF r->>'status' IS DISTINCT FROM 'worker_missing' OR EXISTS(SELECT 1 FROM airlinerra_game.air007_fixture_calls) THEN RAISE EXCEPTION 'Partial installation mutated state: %',r; END IF;
END $$;
CREATE FUNCTION airlinerra_game.run_acquisition_ferry_cycle_v1() RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN INSERT INTO airlinerra_game.air007_fixture_calls(stage) VALUES('ferry');RETURN '{"status":"checked"}';END $$;
CREATE FUNCTION airlinerra_game.run_private_factory_lease_billing_v1(integer) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN INSERT INTO airlinerra_game.air007_fixture_calls(stage) VALUES('factory_rent');RETURN '{"status":"checked"}';END $$;
CREATE FUNCTION airlinerra_game.run_used_aircraft_lease_billing_v1(integer) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN INSERT INTO airlinerra_game.air007_fixture_calls(stage) VALUES('used_rent');RETURN '{"status":"checked"}';END $$;
CREATE FUNCTION airlinerra_game.run_private_factory_credit_billing_v1(integer) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN INSERT INTO airlinerra_game.air007_fixture_calls(stage) VALUES('credit');RAISE EXCEPTION 'Controlled payment failure';END $$;
CREATE FUNCTION airlinerra_game.review_run_factory_lease_closeout_v1(integer) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN INSERT INTO airlinerra_game.air007_fixture_calls(stage) VALUES('factory_expiry');RETURN '{"status":"checked"}';END $$;
CREATE FUNCTION airlinerra_game.review_run_used_lease_closeout_v1(integer) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN INSERT INTO airlinerra_game.air007_fixture_calls(stage) VALUES('used_expiry');RETURN '{"status":"checked"}';END $$;
DO $$ DECLARE r jsonb;BEGIN
 r:=airlinerra_game.run_local_world1_acquisition_cycle_v1();
 IF r->>'status' IS DISTINCT FROM 'cycle_checked' OR r->'results'->'credit'->>'status' IS DISTINCT FROM 'stage_failed' THEN RAISE EXCEPTION 'Worker failure not isolated: %',r; END IF;
 IF (SELECT array_agg(stage ORDER BY id) FROM airlinerra_game.air007_fixture_calls) IS DISTINCT FROM ARRAY['auction','ferry','factory_rent','used_rent','factory_expiry','used_expiry'] THEN RAISE EXCEPTION 'Unexpected stage order or error rollback';END IF;
 RAISE NOTICE 'PASS: incomplete workers do not mutate; cycle order; one failed stage rolls back without starving other workers';
END $$;
ROLLBACK;
