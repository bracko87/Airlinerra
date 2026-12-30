-- Review only. No cron registration or production activation.
CREATE OR REPLACE FUNCTION airlinerra_game.review_run_factory_lease_cycle_v1()
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE billing jsonb; closeout jsonb;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 IF current_database()<>'airlinerra_air001_test' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 -- Obtain closeout and dispatch locks before billing takes airline cash locks.
 IF NOT pg_try_advisory_xact_lock(583729,10043) THEN RETURN jsonb_build_object('status','cycle_busy'); END IF;
 IF NOT pg_try_advisory_xact_lock(583729,10042) THEN RETURN jsonb_build_object('status','cycle_busy'); END IF;
 IF NOT pg_try_advisory_xact_lock(583729,10041) THEN RETURN jsonb_build_object('status','cycle_busy'); END IF;
 IF NOT pg_try_advisory_xact_lock(583729,10027) THEN RETURN jsonb_build_object('status','cycle_busy'); END IF;
 billing:=airlinerra_game.run_private_factory_lease_billing_v1(10);
 IF billing->>'status' IS DISTINCT FROM 'private_lease_batch_checked' OR billing->>'gameDate' IS NULL THEN
 RETURN jsonb_build_object('status','billing_unverified','billing',billing);
 END IF;
 closeout:=airlinerra_game.review_run_factory_lease_closeout_v1(10);
 RETURN jsonb_build_object('status','cycle_checked','billing',billing,'closeout',closeout);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.review_run_factory_lease_cycle_v1() FROM PUBLIC,anon,authenticated,service_role;
