-- Local review candidate; install after base return clearance.
ALTER FUNCTION airlinerra_game.review_factory_lease_return_clearance_v1(uuid,uuid) RENAME TO review_factory_lease_basic_clearance_v1;
CREATE FUNCTION airlinerra_game.review_factory_lease_return_clearance_v1(p_airline uuid,p_order uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE r jsonb; plane uuid; blocker text;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 r:=airlinerra_game.review_factory_lease_basic_clearance_v1(p_airline,p_order);
 IF r->>'basicClearancePassed' IS DISTINCT FROM 'true' THEN RETURN r; END IF;
 SELECT aircraft_inventory_id INTO STRICT plane FROM airlinerra_game.private_factory_lease_contracts_v1 WHERE order_id=p_order AND airline_id=p_airline;
 IF EXISTS(SELECT 1 FROM airlinerra_game.section9_game_maintenance_jobs_v1 WHERE aircraft_inventory_id=plane AND status NOT IN ('completed','cancelled')) THEN blocker:='maintenance_pending';
 ELSIF EXISTS(SELECT 1 FROM airlinerra_game.section9_maintenance_relocation_trips_v1 WHERE aircraft_inventory_id=plane AND status NOT IN ('completed','cancelled')) THEN blocker:='maintenance_relocation_pending';
 ELSIF EXISTS(SELECT 1 FROM airlinerra_game.aircraft_storage_relocation_requests_v1 WHERE aircraft_inventory_id=plane AND status NOT IN ('completed','cancelled')) THEN blocker:='storage_relocation_pending';
 ELSIF EXISTS(SELECT 1 FROM airlinerra_game.aircraft_storage_sessions_v1 WHERE aircraft_inventory_id=plane AND storage_ended_utc IS NULL) THEN blocker:='storage_session_open';
 ELSIF EXISTS(SELECT 1 FROM airlinerra_game.cabin_refit_bookings_v1 b LEFT JOIN airlinerra_game.section9_game_maintenance_jobs_v1 j ON j.job_id=b.job_id AND j.aircraft_inventory_id=b.aircraft_inventory_id WHERE b.aircraft_inventory_id=plane AND (j.job_id IS NULL OR (j.status IS DISTINCT FROM 'cancelled' AND (j.status IS DISTINCT FROM 'completed' OR b.applied_at IS NULL)))) THEN blocker:='cabin_refit_pending';
 END IF;
 IF blocker IS NOT NULL THEN RETURN jsonb_build_object('status',blocker,'cleared',false,'basicClearancePassed',false,'aircraftReturned',false); END IF;
 RETURN r||jsonb_build_object('operationalClearancePassed',true);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.review_factory_lease_return_clearance_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
