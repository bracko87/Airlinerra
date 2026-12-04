-- Flight-scoped, secret-free blocker telemetry. This migration patches only
-- the exact existing per-event blocker branch; it refuses function drift.
CREATE TABLE IF NOT EXISTS airlinerra_game.section9_dispatch_blocker_observations_v1 (
 physical_flight_id text NOT NULL,
 occurrence_id uuid NOT NULL,
 phase text NOT NULL CHECK (phase IN ('departed','arrived')),
 observation_source text NOT NULL DEFAULT 'dispatcher_blocker'
  CHECK (observation_source IN ('dispatcher_blocker','candidate_exclusion')),
 blocker_code text NOT NULL CHECK (blocker_code ~ '^[A-Z0-9_]{3,96}$'),
 observed_game_hour_utc timestamptz NOT NULL,
 first_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 occurrence_count integer NOT NULL DEFAULT 1 CHECK (occurrence_count>0),
 PRIMARY KEY(physical_flight_id,phase,blocker_code,observed_game_hour_utc)
);
ALTER TABLE airlinerra_game.section9_dispatch_blocker_observations_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE airlinerra_game.section9_dispatch_blocker_observations_v1
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION airlinerra_game.section9_record_dispatch_blocker_v1(
 p_physical_flight_id text,p_occurrence_id uuid,p_phase text,
 p_blocker_code text,p_game_hour_utc timestamptz,
 p_observation_source text DEFAULT 'dispatcher_blocker')
RETURNS void LANGUAGE plpgsql
SET search_path TO 'airlinerra_game','pg_catalog'
AS $function$
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='SECTION9_DISPATCH_TELEMETRY_TRUSTED_WORKER_ONLY';
 END IF;
 IF p_physical_flight_id IS NULL OR p_occurrence_id IS NULL
  OR p_phase IS NULL OR p_phase NOT IN ('departed','arrived')
  OR p_blocker_code IS NULL OR p_blocker_code !~ '^[A-Z0-9_]{3,96}$'
  OR p_game_hour_utc IS NULL
  OR p_observation_source IS NULL
  OR p_observation_source NOT IN ('dispatcher_blocker','candidate_exclusion') THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='SECTION9_DISPATCH_TELEMETRY_INPUT_INVALID';
 END IF;
 INSERT INTO airlinerra_game.section9_dispatch_blocker_observations_v1(
  physical_flight_id,occurrence_id,phase,blocker_code,observation_source,observed_game_hour_utc)
 VALUES(p_physical_flight_id,p_occurrence_id,p_phase,p_blocker_code,p_observation_source,
  date_trunc('hour',p_game_hour_utc))
 ON CONFLICT(physical_flight_id,phase,blocker_code,observed_game_hour_utc)
 DO UPDATE SET last_seen_at=clock_timestamp(),
  occurrence_count=airlinerra_game.section9_dispatch_blocker_observations_v1.occurrence_count+1
 WHERE airlinerra_game.section9_dispatch_blocker_observations_v1.occurrence_id=EXCLUDED.occurrence_id;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='SECTION9_DISPATCH_TELEMETRY_IDENTITY_CONFLICT';END IF;
 IF pg_catalog.pg_try_advisory_xact_lock(583729,10042) THEN
  DELETE FROM airlinerra_game.section9_dispatch_blocker_observations_v1
   WHERE last_seen_at < clock_timestamp()-interval '30 days';
 END IF;
END $function$;
REVOKE ALL ON FUNCTION airlinerra_game.section9_record_dispatch_blocker_v1(text,uuid,text,text,timestamptz,text)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE INDEX IF NOT EXISTS section9_dispatch_blocker_observed_at_idx
 ON airlinerra_game.section9_dispatch_blocker_observations_v1(last_seen_at);

CREATE OR REPLACE FUNCTION airlinerra_game.section9_record_dispatch_candidate_exclusions_v1(
 p_limit integer,p_game_hour_utc timestamptz)
RETURNS integer LANGUAGE plpgsql
SET search_path TO 'airlinerra_game','airlinerra','pg_catalog'
AS $function$
DECLARE r record;n integer:=0;code text;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='SECTION9_DISPATCH_TELEMETRY_TRUSTED_WORKER_ONLY';
 END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_game_hour_utc IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='SECTION9_DISPATCH_CANDIDATE_LIMIT_INVALID';
 END IF;
 FOR r IN
  SELECT o.id,o.schedule_id,o.airline_id,o.aircraft_inventory_id,o.schedule_version,
   o.flight_local_date,o.weekly_entry,o.source_kind,o.booking_status,
   o.schedule_id::text||':'||o.flight_local_date::text||':'||o.weekly_entry::text physical_id,
   ph.phase,ph.event_time,s.id joined_schedule_id,s.version current_schedule_version,
   s.status schedule_status,s.operationally_verified,f.id joined_aircraft_id,
   conf.configuration_id joined_configuration_id,a.id joined_airline_id
  FROM airlinerra_game.section9_dated_flight_occurrences_v1 o
  CROSS JOIN LATERAL(VALUES('departed'::text,o.departure_utc),('arrived'::text,o.arrival_utc)) ph(phase,event_time)
  LEFT JOIN airlinerra_game.airline_flight_schedule_drafts_v1 s
   ON s.id=o.schedule_id AND s.airline_id=o.airline_id
  LEFT JOIN airlinerra_game.airline_aircraft_inventory f
   ON f.id=o.aircraft_inventory_id AND f.airline_id=o.airline_id
  LEFT JOIN airlinerra.aircraft_catalog_configuration_inventory conf
   ON conf.configuration_id=s.configuration_id
  LEFT JOIN airlinerra_game.airlines a ON a.id=o.airline_id
  WHERE o.world_id=1 AND ph.event_time>p_game_hour_utc-interval '10 minutes'
   AND ph.event_time<=p_game_hour_utc
   AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 m
    WHERE m.flight_occurrence_id=o.schedule_id::text||':'||o.flight_local_date::text||':'||o.weekly_entry::text
     AND m.phase=ph.phase)
   AND (o.source_kind IS DISTINCT FROM 'game_verified_saleable_schedule_v1'
    OR o.booking_status IS NULL OR o.booking_status NOT IN ('open','closed')
    OR s.id IS NULL OR s.version IS DISTINCT FROM o.schedule_version
    OR s.status IS DISTINCT FROM 'active' OR s.operationally_verified IS DISTINCT FROM true
    OR f.id IS NULL OR conf.configuration_id IS NULL OR a.id IS NULL)
  ORDER BY ph.event_time,o.schedule_id,o.flight_local_date,o.weekly_entry,ph.phase
  LIMIT p_limit
 LOOP
  code:=CASE
   WHEN r.source_kind IS DISTINCT FROM 'game_verified_saleable_schedule_v1' THEN 'CANDIDATE_SOURCE_NOT_SALEABLE'
   WHEN r.booking_status NOT IN ('open','closed') OR r.booking_status IS NULL THEN 'CANDIDATE_BOOKING_NOT_DISPATCHABLE'
   WHEN r.joined_schedule_id IS NULL OR r.current_schedule_version IS DISTINCT FROM r.schedule_version
     OR r.schedule_status IS DISTINCT FROM 'active' OR r.operationally_verified IS DISTINCT FROM true
     THEN 'CANDIDATE_SCHEDULE_JOIN_EXCLUDED'
   WHEN r.joined_aircraft_id IS NULL THEN 'CANDIDATE_AIRCRAFT_JOIN_EXCLUDED'
   WHEN r.joined_configuration_id IS NULL THEN 'CANDIDATE_CONFIGURATION_JOIN_EXCLUDED'
   ELSE 'CANDIDATE_AIRLINE_JOIN_EXCLUDED' END;
  PERFORM airlinerra_game.section9_record_dispatch_blocker_v1(
   r.physical_id,r.id,r.phase,code,p_game_hour_utc,'candidate_exclusion');
  n:=n+1;
 END LOOP;
 RETURN n;
END $function$;
REVOKE ALL ON FUNCTION airlinerra_game.section9_record_dispatch_candidate_exclusions_v1(integer,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE v_definition text;v_anchor text;v_insertion text;
 v_reset_anchor text;v_reset_insertion text;
 v_handler_anchor text;v_handler_insertion text;
 v_candidate_anchor text;v_candidate_insertion text;
BEGIN
 v_definition:=pg_get_functiondef(
  'airlinerra_game.section9_auto_dispatch_due_flight_events_v1(integer)'::regprocedure);
 IF md5(v_definition)<>'7ef977a05bec5b899d52d1548afbf1d8' THEN
  RAISE EXCEPTION 'SECTION9_DISPATCH_OBSERVABILITY_SOURCE_FINGERPRINT_DRIFT';
 END IF;
 v_anchor:=$anchor$  IF reason IS NOT NULL THEN
    IF event_isolation_enabled THEN RAISE EXCEPTION USING ERRCODE='ZXV01',MESSAGE=reason;END IF;
    blocked:=blocked+1;
    warnings:=jsonb_set(warnings,ARRAY[reason],
      to_jsonb(coalesce((warnings->>reason)::integer,0)+1),true);
    CONTINUE;
  END IF;$anchor$;
 IF length(v_definition)-length(replace(v_definition,v_anchor,''))<>length(v_anchor) THEN
  RAISE EXCEPTION 'SECTION9_DISPATCH_OBSERVABILITY_DRIFT: expected one exact blocker branch';
 END IF;
 v_insertion:=$call$    PERFORM airlinerra_game.section9_record_dispatch_blocker_v1(
      evt.physical_id,evt.occurrence_id,evt.phase,reason,evt.event_time);
$call$;
 v_definition:=replace(v_definition,'    CONTINUE;'||E'\n  END IF;',v_insertion||'    CONTINUE;'||E'\n  END IF;');
 IF position('section9_record_dispatch_blocker_v1(' IN v_definition)=0 THEN
  RAISE EXCEPTION 'SECTION9_DISPATCH_OBSERVABILITY_PATCH_FAILED';
 END IF;
 v_reset_anchor:=$reset$  used:=used+1;reason:=NULL;event_committed:=false;crew_capture:=NULL;turnaround_result:=NULL;
$reset$;
 IF length(v_definition)-length(replace(v_definition,v_reset_anchor,''))<>length(v_reset_anchor) THEN
  RAISE EXCEPTION 'SECTION9_DISPATCH_EVENT_STATE_RESET_DRIFT';
 END IF;
 v_reset_insertion:=$reset_call$  used:=used+1;reason:=NULL;event_committed:=false;crew_capture:=NULL;turnaround_result:=NULL;event_block_key:=NULL;
$reset_call$;
 v_definition:=replace(v_definition,v_reset_anchor,v_reset_insertion);
 v_handler_anchor:=$handler$  END;
  IF event_committed THEN$handler$;
 IF length(v_definition)-length(replace(v_definition,v_handler_anchor,''))<>length(v_handler_anchor) THEN
  RAISE EXCEPTION 'SECTION9_DISPATCH_EVENT_HANDLER_DRIFT';
 END IF;
 v_handler_insertion:=$handler_call$  END;
  IF event_block_key IS NOT NULL THEN
    PERFORM airlinerra_game.section9_record_dispatch_blocker_v1(
     evt.physical_id,evt.occurrence_id,evt.phase,event_block_key,evt.event_time);
    event_block_key:=NULL;
  END IF;
  IF event_committed THEN$handler_call$;
 v_definition:=replace(v_definition,v_handler_anchor,v_handler_insertion);
 v_candidate_anchor:=$candidate$ FOR evt IN
  SELECT o.id AS occurrence_id,o.schedule_id,o.airline_id,$candidate$;
 IF length(v_definition)-length(replace(v_definition,v_candidate_anchor,''))<>length(v_candidate_anchor) THEN
  RAISE EXCEPTION 'SECTION9_DISPATCH_CANDIDATE_OBSERVABILITY_DRIFT: expected one candidate loop';
 END IF;
 v_candidate_insertion:=$candidate_call$  PERFORM airlinerra_game.section9_record_dispatch_candidate_exclusions_v1(p_limit,now_utc);
$candidate_call$;
 v_definition:=replace(v_definition,v_candidate_anchor,v_candidate_insertion||v_candidate_anchor);
 EXECUTE v_definition;
END $patch$;

DO $verify$
DECLARE v_definition text;
BEGIN
 v_definition:=pg_get_functiondef(
  'airlinerra_game.section9_auto_dispatch_due_flight_events_v1(integer)'::regprocedure);
 IF position('section9_record_dispatch_blocker_v1(' IN v_definition)=0
 OR position('section9_record_dispatch_candidate_exclusions_v1(' IN v_definition)=0
 OR has_function_privilege('anon','airlinerra_game.section9_auto_dispatch_due_flight_events_v1(integer)','EXECUTE')
 OR has_function_privilege('authenticated','airlinerra_game.section9_auto_dispatch_due_flight_events_v1(integer)','EXECUTE')
 OR has_function_privilege('service_role','airlinerra_game.section9_auto_dispatch_due_flight_events_v1(integer)','EXECUTE')
 THEN RAISE EXCEPTION 'SECTION9_DISPATCH_OBSERVABILITY_POSTCONDITION_FAILED';END IF;
END $verify$;
