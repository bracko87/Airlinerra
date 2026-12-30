-- Local review only. No cron installation or release.
CREATE OR REPLACE FUNCTION airlinerra_game.review_run_factory_lease_closeout_v1(p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE candidates jsonb; c jsonb; s record; r jsonb; results jsonb:='[]'::jsonb; a uuid; o uuid; plane uuid;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' OR current_database()<>'airlinerra_air001_test'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION USING ERRCODE='22023'; END IF;
 IF NOT pg_try_advisory_xact_lock(583729,10042) THEN RETURN jsonb_build_object('status','worker_busy','results',results); END IF;
 candidates:=airlinerra_game.review_expired_factory_leases_v1(p_limit);
 FOR c IN SELECT value FROM jsonb_array_elements(candidates->'candidates') LOOP
 a:=(c->>'airline_id')::uuid; o:=(c->>'order_id')::uuid; plane:=(c->>'aircraft_inventory_id')::uuid;
 INSERT INTO airlinerra_game.private_factory_lease_retry_v1(order_id,last_attempt_at) VALUES(o,clock_timestamp())
 ON CONFLICT(order_id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at;
 IF c->>'return_status' IS DISTINCT FROM 'grounded_review_required' THEN
 results:=results||jsonb_build_array(jsonb_build_object('orderId',o,'status',c->>'return_status')); CONTINUE; END IF;
 BEGIN
 FOR s IN SELECT id FROM airlinerra_game.airline_flight_schedule_drafts_v1
 WHERE airline_id=a AND aircraft_inventory_id=plane AND world_id=1 AND status='active'
 ORDER BY id LIMIT 10 LOOP
 r:=airlinerra_game.review_expired_lease_route_closure_v1(a,o,s.id);
 END LOOP;
 r:=airlinerra_game.review_complete_factory_lease_v1(a,o);
 results:=results||jsonb_build_array(r||jsonb_build_object('orderId',o));
 EXCEPTION WHEN OTHERS THEN
 results:=results||jsonb_build_array(jsonb_build_object('orderId',o,'status','closeout_failed','sqlstate',SQLSTATE));
 END;
 END LOOP;
 RETURN jsonb_build_object('status','local_closeout_batch_checked','results',results);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.review_run_factory_lease_closeout_v1(integer) FROM PUBLIC,anon,authenticated,service_role;
