-- Local review candidate. Not scheduled or released.
-- Terminal status transition only; external custody and operational
-- dependency integration must pass before any production release.
CREATE OR REPLACE FUNCTION airlinerra_game.review_complete_factory_lease_v1(p_airline uuid,p_order uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE o record; i record; result jsonb;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' OR current_database() NOT IN ('airlinerra_air001_test','airlinerra_world1_local')
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 IF p_airline IS NULL OR p_order IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(583729,10041);
 PERFORM pg_advisory_xact_lock(583729,10027);
 PERFORM 1 FROM airlinerra_game.airlines WHERE id=p_airline AND world_id=1 FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','airline_unverified','aircraftReturned',false); END IF;
 SELECT a.* INTO o FROM airlinerra_game.aircraft_acquisition_orders_v1 a
 JOIN airlinerra_game.private_factory_lease_contracts_v1 c ON c.order_id=a.order_id AND c.airline_id=a.airline_id AND c.aircraft_inventory_id=a.aircraft_inventory_id AND c.offer_id=a.offer_id AND c.player_id=a.player_id
 WHERE a.order_id=p_order AND a.airline_id=p_airline AND a.world_id=1 AND a.transaction_type='lease' FOR UPDATE OF a;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','contract_unverified','aircraftReturned',false); END IF;
 SELECT * INTO i FROM airlinerra_game.airline_aircraft_inventory WHERE id=o.aircraft_inventory_id AND airline_id=p_airline FOR UPDATE;
 IF NOT FOUND OR i.ownership_type IS DISTINCT FROM 'leased' THEN RETURN jsonb_build_object('status','aircraft_unverified','aircraftReturned',false); END IF;
 IF o.order_status='lease_completed' AND i.fleet_status='returned_to_lessor' THEN
 RETURN jsonb_build_object('status','already_completed','aircraftReturned',true,'replayed',true,'upfrontRefundUsd',0,'ledgerPosted',false); END IF;
 IF o.order_status IS DISTINCT FROM 'delivered_pending_inspection' OR i.fleet_status IS DISTINCT FROM 'in_service' THEN
 RETURN jsonb_build_object('status','aircraft_state_requires_review','aircraftReturned',false); END IF;
 result:=airlinerra_game.review_factory_lease_settlement_v1(p_airline,p_order);
 IF result->>'settlementReady' IS DISTINCT FROM 'true' THEN RETURN result; END IF;
 UPDATE airlinerra_game.airline_aircraft_inventory SET fleet_status='returned_to_lessor' WHERE id=i.id AND airline_id=p_airline AND fleet_status='in_service';
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_RETURN_STATE_CHANGED'; END IF;
 UPDATE airlinerra_game.aircraft_acquisition_orders_v1 SET order_status='lease_completed' WHERE order_id=p_order AND airline_id=p_airline AND order_status='delivered_pending_inspection';
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_ORDER_STATE_CHANGED'; END IF;
 RETURN jsonb_build_object('status','lease_completed','aircraftReturned',true,'replayed',false,'upfrontRefundUsd',0,'ledgerPosted',false);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.review_complete_factory_lease_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

