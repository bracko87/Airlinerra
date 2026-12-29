-- Local review candidate: operational clearance only, not a custody transfer.
CREATE OR REPLACE FUNCTION airlinerra_game.review_factory_lease_return_clearance_v1(p_airline uuid,p_order uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE o record; p record; now_utc timestamptz; expiry date;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 SELECT a.* INTO o FROM airlinerra_game.aircraft_acquisition_orders_v1 a
 JOIN airlinerra_game.private_factory_lease_contracts_v1 c ON c.order_id=a.order_id AND c.airline_id=a.airline_id AND c.aircraft_inventory_id=a.aircraft_inventory_id AND c.offer_id=a.offer_id AND c.player_id=a.player_id
 WHERE a.order_id=p_order AND a.airline_id=p_airline AND a.world_id=1 AND a.transaction_type='lease' AND a.order_status='delivered_pending_inspection';
 IF NOT FOUND THEN RETURN jsonb_build_object('status','contract_unverified','cleared',false); END IF;
 now_utc:=airlinerra_game.section9_verified_world_instant_v1();
 SELECT airlinerra_game.aircraft_lease_anniversary_v1(d.anchored_game_date,o.contract_months::integer) INTO expiry FROM airlinerra_game.section9_aircraft_delivery_position_v1 d WHERE d.acquisition_order_id=p_order AND d.airline_id=p_airline AND d.aircraft_inventory_id=o.aircraft_inventory_id AND d.world_id=1;
 IF now_utc IS NULL OR NOT isfinite(now_utc) OR expiry IS NULL OR expiry>(now_utc AT TIME ZONE 'Europe/Berlin')::date THEN RETURN jsonb_build_object('status','expiry_unverified','cleared',false); END IF;
 SELECT * INTO p FROM airlinerra_game.section9_aircraft_current_position_v1 WHERE aircraft_inventory_id=o.aircraft_inventory_id AND airline_id=p_airline AND world_id=1;
 IF NOT FOUND OR p.location_status IS DISTINCT FROM 'grounded' OR p.airport_key IS NULL THEN RETURN jsonb_build_object('status','ground_position_unverified','cleared',false); END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.airline_flight_schedule_drafts_v1 s WHERE s.aircraft_inventory_id=o.aircraft_inventory_id AND s.airline_id=p_airline AND s.status IS DISTINCT FROM 'cancelled') THEN RETURN jsonb_build_object('status','schedule_clearance_required','cleared',false); END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 d WHERE d.aircraft_inventory_id=o.aircraft_inventory_id AND d.airline_id=p_airline AND d.phase='departed' AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 a WHERE a.aircraft_inventory_id=d.aircraft_inventory_id AND a.airline_id=d.airline_id AND a.flight_occurrence_id=d.flight_occurrence_id AND a.phase='arrived' AND a.actual_event_utc>=d.actual_event_utc)) THEN RETURN jsonb_build_object('status','unresolved_movement','cleared',false); END IF;
 RETURN jsonb_build_object('status','basic_clearance_passed','cleared',false,'basicClearancePassed',true,'settlementVerificationRequired',true,'aircraftReturned',false,'ledgerPosted',false);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.review_factory_lease_return_clearance_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
