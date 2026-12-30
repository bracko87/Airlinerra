-- Review only. No cron registration or production activation.
CREATE FUNCTION airlinerra_game.review_run_factory_lease_cycle_v1()
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE billing jsonb; closeout jsonb;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 IF NOT pg_try_advisory_xact_lock(583729,10043) THEN RETURN jsonb_build_object('status','cycle_busy'); END IF;
 billing:=airlinerra_game.run_aircraft_lease_billing_v1(10);
 IF billing->>'status' IS DISTINCT FROM 'lease_batch_checked' OR billing->>'gameDate' IS NULL THEN
 RETURN jsonb_build_object('status','billing_unverified','billing',billing);
 END IF;
 closeout:=airlinerra_game.review_run_factory_lease_closeout_v1(10);
 RETURN jsonb_build_object('status','cycle_checked','billing',billing,'closeout',closeout);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.review_run_factory_lease_cycle_v1() FROM PUBLIC,anon,authenticated,service_role;
