-- Only a private clone: create fresh locally generated signing material, never
-- copy a hosted Vault secret. Keep the existing Berlin due-time and clock rules.
\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'airlinerra_world1_local' OR current_user<>'postgres'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Local World 1 required';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.airlinerra_game_worlds WHERE id=1 AND state='active') THEN RAISE EXCEPTION 'World 1 not active';END IF;
END $guard$;
INSERT INTO vault.decrypted_secrets(name,decrypted_secret)
 VALUES('airlinerra_operated_flight_auto_signing_v1',encode(extensions.gen_random_bytes(48),'hex')),
 ('airlinerra_local_clock_signing_v1',encode(extensions.gen_random_bytes(48),'hex'))
ON CONFLICT(name) DO NOTHING;
REVOKE ALL ON SCHEMA vault FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON TABLE vault.decrypted_secrets FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION airlinerra_game.advance_local_world1_clock_v1() RETURNS jsonb
 LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE due jsonb; key text; proof text; r jsonb; n integer:=0;
BEGIN
 IF current_database()<>'airlinerra_world1_local' OR current_user<>'postgres'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 IF NOT pg_try_advisory_xact_lock(583729,10059) THEN RETURN jsonb_build_object('status','clock_busy');END IF;
 SELECT decrypted_secret INTO key FROM vault.decrypted_secrets WHERE name='airlinerra_local_clock_signing_v1';
 IF key IS NULL OR length(key)<64 THEN RETURN jsonb_build_object('status','local_clock_key_missing');END IF;
 -- Catch up sequentially and in bounded batches; never advance beyond today.
 FOR i IN 1..7 LOOP
  due:=airlinerra_game.section9_clock_producer_due_v1(1::smallint);
  IF due->>'status' IS DISTINCT FROM 'due' THEN EXIT; END IF;
  proof:=encode(extensions.hmac(convert_to('AIRLINERRA_LOCAL_WORLD1_CLOCK_V1|'||(due->>'eventId')||'|'||(due->>'gameDate'),'UTF8'),convert_to(key,'UTF8'),'sha256'),'hex');
  r:=airlinerra_game.section9_accept_scheduled_game_tick_v1(1::smallint,(due->>'gameDate')::date,due->>'eventId',proof);
  IF r->>'status' NOT IN ('verified_tick_accepted','already_applied') OR r->>'status' IS NULL
  THEN RETURN jsonb_build_object('status','local_clock_tick_blocked','result',r);END IF;
  n:=n+1;
 END LOOP;
 RETURN jsonb_build_object('status',CASE WHEN airlinerra_game.section9_verified_berlin_game_hour_v1()->>'status'='verified_berlin_realtime_hour' THEN 'clock_verified' ELSE 'clock_pending' END,'daysAdvanced',n);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.advance_local_world1_clock_v1() FROM PUBLIC,anon,authenticated,service_role;
-- Do not change the generic native fixture or its clock; only initialized
-- populated clones have this local clock wrapper. There is no hosted worker.
CREATE OR REPLACE FUNCTION airlinerra_game.run_populated_local_world1_cycle_v1() RETURNS jsonb
 LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE c jsonb;
BEGIN
 c:=airlinerra_game.advance_local_world1_clock_v1();
 IF c->>'status' IS DISTINCT FROM 'clock_verified' THEN RETURN c;END IF;
 RETURN airlinerra_game.run_local_world1_acquisition_cycle_v1();
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.run_populated_local_world1_cycle_v1() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
