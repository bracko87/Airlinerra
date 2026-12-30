\set ON_ERROR_STOP on
DO $$ BEGIN
 IF inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR current_database()<>'airlinerra_air001_test' OR current_user<>'postgres' THEN RAISE EXCEPTION 'Local test required'; END IF;
END $$;
BEGIN;
\ir review-air-001-lease-scheduler.sql
DO $test$
DECLARE r jsonb;
BEGIN
 -- Independent backend must hold the scheduler lock. No fixture writes allowed.
 IF NOT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=583729 AND objid=10043 AND objsubid=2 AND granted AND pid<>pg_backend_pid()) THEN RAISE EXCEPTION 'Independent scheduler lock not held'; END IF;
 r:=airlinerra_game.review_run_factory_lease_cycle_v1();
 IF r->>'status' IS DISTINCT FROM 'cycle_busy' THEN RAISE EXCEPTION 'Concurrent scheduler invocation was not rejected: %',r; END IF;
 RAISE NOTICE 'PASS: independent backend scheduler lock rejects concurrent cycle before billing';
END $test$;
ROLLBACK;
