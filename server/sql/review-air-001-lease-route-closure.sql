-- Review candidate only. Requires existing route cancellation and lease coverage guards.
CREATE OR REPLACE FUNCTION airlinerra_game.review_expired_lease_route_closure_v1(p_airline uuid,p_order uuid,p_schedule uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE o record; s record; c record; t timestamptz; expiry date; q jsonb; r jsonb;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(583729,10041);
 PERFORM pg_advisory_xact_lock(583729,10027);
 SELECT a.* INTO o FROM airlinerra_game.aircraft_acquisition_orders_v1 a
 JOIN airlinerra_game.private_factory_lease_contracts_v1 lease_provenance ON lease_provenance.order_id=a.order_id AND lease_provenance.airline_id=a.airline_id AND lease_provenance.aircraft_inventory_id=a.aircraft_inventory_id AND lease_provenance.offer_id=a.offer_id AND lease_provenance.player_id=a.player_id
 WHERE a.order_id=p_order AND a.airline_id=p_airline AND a.world_id=1 AND a.transaction_type='lease' AND a.order_status='delivered_pending_inspection';
 IF NOT FOUND THEN RETURN jsonb_build_object('status','contract_unverified','confirmed',false); END IF;
 t:=airlinerra_game.section9_verified_world_instant_v1();
 SELECT airlinerra_game.aircraft_lease_anniversary_v1(d.anchored_game_date,o.contract_months::integer) INTO expiry FROM airlinerra_game.section9_aircraft_delivery_position_v1 d WHERE d.acquisition_order_id=p_order AND d.airline_id=p_airline AND d.aircraft_inventory_id=o.aircraft_inventory_id AND d.world_id=1;
 IF t IS NULL OR NOT isfinite(t) OR expiry IS NULL OR expiry>(t AT TIME ZONE 'Europe/Berlin')::date THEN RETURN jsonb_build_object('status','expiry_unverified','confirmed',false); END IF;
 SELECT * INTO s FROM airlinerra_game.airline_flight_schedule_drafts_v1 WHERE id=p_schedule AND airline_id=p_airline AND aircraft_inventory_id=o.aircraft_inventory_id AND world_id=1 FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','schedule_unverified','confirmed',false); END IF;
 IF s.status='cancelled' THEN RETURN jsonb_build_object('status','route_already_closed','confirmed',true); END IF;
 IF s.status IS DISTINCT FROM 'active' OR s.operationally_verified IS DISTINCT FROM true THEN RETURN jsonb_build_object('status','draft_clearance_required','confirmed',false); END IF;
 SELECT * INTO c FROM airlinerra_game.route_closure_requests_v1 WHERE schedule_id=p_schedule;
 IF FOUND THEN
  IF c.airline_id IS DISTINCT FROM p_airline THEN RAISE EXCEPTION 'CLOSURE_OWNER_MISMATCH'; END IF;
  RETURN airlinerra_game.finalize_player_route_closure_v1(p_schedule);
 END IF;
 q:=airlinerra_game.owned_route_cancellation_v1(o.player_id,p_airline,p_schedule,'immediate',NULL,t,NULL,NULL);
 IF q->>'status' IS DISTINCT FROM 'cancellation_preview' THEN RETURN q; END IF;
 r:=airlinerra_game.owned_route_cancellation_v1(o.player_id,p_airline,p_schedule,'immediate',NULL,t,q->>'quote',gen_random_uuid());
 RETURN r;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.review_expired_lease_route_closure_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
