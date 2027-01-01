-- Local review only. No cron installation or release.
CREATE TABLE IF NOT EXISTS airlinerra_game.private_factory_lease_route_retry_v1 (
 order_id uuid NOT NULL REFERENCES airlinerra_game.aircraft_acquisition_orders_v1(order_id) ON DELETE CASCADE,
 schedule_id uuid NOT NULL REFERENCES airlinerra_game.airline_flight_schedule_drafts_v1(id) ON DELETE CASCADE,
 last_attempt_at timestamptz NOT NULL,
 PRIMARY KEY(order_id,schedule_id)
);
ALTER TABLE airlinerra_game.private_factory_lease_route_retry_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.private_factory_lease_route_retry_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION airlinerra_game.review_run_factory_lease_closeout_v1(p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE candidates jsonb; c jsonb; s record; r jsonb; results jsonb:='[]'::jsonb; a uuid; o uuid; plane uuid;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' OR current_database() NOT IN ('airlinerra_air001_test','airlinerra_world1_local')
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
 FOR s IN SELECT d.id FROM airlinerra_game.airline_flight_schedule_drafts_v1 d
 LEFT JOIN airlinerra_game.private_factory_lease_route_retry_v1 q ON q.order_id=o AND q.schedule_id=d.id
 WHERE d.airline_id=a AND d.aircraft_inventory_id=plane AND d.world_id=1 AND d.status='active'
 ORDER BY q.last_attempt_at NULLS FIRST,d.id LIMIT 10 LOOP
 INSERT INTO airlinerra_game.private_factory_lease_route_retry_v1(order_id,schedule_id,last_attempt_at)
 VALUES(o,s.id,clock_timestamp()) ON CONFLICT(order_id,schedule_id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at;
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

