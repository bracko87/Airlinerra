\set ON_ERROR_STOP on
\set air001_keep_transaction 1
\ir test-air-001-actual-dispatch-compilation.sql
\ir review-air-001-lease-return-state.sql
\ir review-air-001-returned-aircraft-assignment-guard.sql
DO $$ BEGIN
 IF (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='airlinerra_game' AND t.tgname='air001_returned_assignment_guard' AND t.tgenabled='O')<>13 THEN RAISE EXCEPTION 'Assignment guard installation incomplete'; END IF;
END $$;
\echo PASS: thirteen actual-schema assignment triggers installed
-- Exercise the exact trigger body against isolated minimal inventory rows.
ALTER SCHEMA airlinerra_game RENAME TO air001_guard_actual;
CREATE SCHEMA airlinerra_game;
CREATE TABLE airlinerra_game.airline_aircraft_inventory(id uuid PRIMARY KEY,fleet_status text NOT NULL);
INSERT INTO airlinerra_game.airline_aircraft_inventory VALUES
 ('00000000-0000-0000-0000-000000000001','in_service'),
 ('00000000-0000-0000-0000-000000000002','returned_to_lessor');
CREATE TEMP TABLE assignment_probe(aircraft_inventory_id uuid);
CREATE TRIGGER assignment_probe_guard BEFORE INSERT OR UPDATE OF aircraft_inventory_id ON assignment_probe FOR EACH ROW EXECUTE FUNCTION air001_guard_actual.guard_returned_aircraft_assignment_v1();
INSERT INTO assignment_probe VALUES ('00000000-0000-0000-0000-000000000001');
DO $$ BEGIN
 BEGIN
 INSERT INTO assignment_probe VALUES ('00000000-0000-0000-0000-000000000002');
 RAISE EXCEPTION 'Returned insert accepted';
 EXCEPTION WHEN insufficient_privilege THEN
 IF SQLERRM<>'RETURNED_AIRCRAFT_ASSIGNMENT_FORBIDDEN' THEN RAISE; END IF;
 END;
 BEGIN
 UPDATE assignment_probe SET aircraft_inventory_id='00000000-0000-0000-0000-000000000002';
 RAISE EXCEPTION 'Returned reassignment accepted';
 EXCEPTION WHEN insufficient_privilege THEN
 IF SQLERRM<>'RETURNED_AIRCRAFT_ASSIGNMENT_FORBIDDEN' THEN RAISE; END IF;
 END;
 IF (SELECT count(*) FROM assignment_probe WHERE aircraft_inventory_id='00000000-0000-0000-0000-000000000001')<>1 THEN RAISE EXCEPTION 'Original assignment changed'; END IF;
END $$;
\echo PASS: normal assignment allowed, returned insert and reassignment rejected
ROLLBACK;
\echo PASS: rollback completed
