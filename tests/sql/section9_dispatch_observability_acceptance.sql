DO $test$
DECLARE j jsonb;n integer;
BEGIN
 IF current_database()<>'airlinerra_disposable' THEN RAISE EXCEPTION 'disposable database required';END IF;
 INSERT INTO airlinerra_game.section9_dispatch_blocker_observations_v1(
  physical_flight_id,occurrence_id,phase,blocker_code,observation_source,
  observed_game_hour_utc,first_seen_at,last_seen_at)
 VALUES('old-synthetic-flight','99999999-9999-4999-8999-999999999999','departed',
  'OLD_SYNTHETIC_BLOCKER','dispatcher_blocker',date_trunc('hour',clock_timestamp()-interval '31 days'),
  clock_timestamp()-interval '31 days',clock_timestamp()-interval '31 days');
 j:=airlinerra_game.section9_auto_dispatch_due_flight_events_v1(10);
 j:=airlinerra_game.section9_auto_dispatch_due_flight_events_v1(10);
 IF (SELECT count(*) FROM airlinerra_game.section9_dispatch_blocker_observations_v1)<>2
  OR NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_dispatch_blocker_observations_v1
    WHERE observation_source='dispatcher_blocker' AND blocker_code='GAME_AIRCRAFT_FUEL_NOT_PROVEN'
      AND occurrence_count=2)
  OR NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_dispatch_blocker_observations_v1
    WHERE observation_source='candidate_exclusion' AND blocker_code='CANDIDATE_BOOKING_NOT_DISPATCHABLE'
      AND occurrence_count=2)
 THEN RAISE EXCEPTION 'dispatcher telemetry, exclusion capture or duplicate suppression failed';END IF;
 IF has_table_privilege('anon','airlinerra_game.section9_dispatch_blocker_observations_v1','SELECT')
  OR has_table_privilege('authenticated','airlinerra_game.section9_dispatch_blocker_observations_v1','SELECT')
  OR has_table_privilege('service_role','airlinerra_game.section9_dispatch_blocker_observations_v1','SELECT')
 THEN RAISE EXCEPTION 'telemetry access grant drift';END IF;
 SELECT count(*) INTO n FROM airlinerra_game.section9_dispatch_blocker_observations_v1
 WHERE physical_flight_id='old-synthetic-flight';
 IF n<>0 THEN RAISE EXCEPTION 'retention did not remove expired synthetic telemetry';END IF;
 IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid='airlinerra_game.section9_dispatch_blocker_observations_v1'::regclass)
 THEN RAISE EXCEPTION 'telemetry row level security is disabled';END IF;
 RAISE NOTICE 'PASS per-flight blocker, excluded candidate, duplicate suppression and restricted access';
END $test$;
