-- Review only. Requires AIR-003 cash market review and the existing shared
-- phase/fuel/tariff engine. No release switches, cron jobs, or cash writes.
BEGIN;
ALTER TABLE airlinerra_game.aircraft_acquisition_delivery_intents_v1
 DROP CONSTRAINT IF EXISTS aircraft_acquisition_delivery_intents_v1_status_check,
 ADD CONSTRAINT aircraft_acquisition_delivery_intents_v1_status_check
 CHECK(status IN ('awaiting_transfer_planning','quoted','planning_blocked')),
 ADD COLUMN IF NOT EXISTS quote jsonb,
 ADD COLUMN IF NOT EXISTS last_planned_at timestamptz;
CREATE OR REPLACE FUNCTION airlinerra_game.quote_acquisition_transfer_v1(
 p_configuration bigint,p_world smallint,p_origin text,p_destination text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $quote$
DECLARE c record;o record;d record;f record;g record;phases jsonb;fuel jsonb;
 price numeric;burn numeric;fuel_cost numeric;fees numeric;lines jsonb;
BEGIN
 IF p_world IS DISTINCT FROM 1::smallint THEN
  RETURN jsonb_build_object('status','world_not_supported');END IF;
 SELECT range_km,takeoff_runway_m,landing_runway_m INTO c
 FROM airlinerra.aircraft_catalog_configuration_inventory WHERE configuration_id=p_configuration;
 IF NOT FOUND OR c.range_km IS NULL OR c.range_km<=0 OR c.takeoff_runway_m IS NULL
 OR c.takeoff_runway_m<=0 OR c.landing_runway_m IS NULL OR c.landing_runway_m<=0
 THEN RETURN jsonb_build_object('status','aircraft_performance_unavailable');END IF;
 SELECT * INTO o FROM airlinerra_game.airport_player_game_roster_v1
 WHERE world_id=p_world AND airport_key=p_origin AND dispatch_eligible_by_airport_admission
 AND game_remote_stands>0;
 SELECT * INTO d FROM airlinerra_game.airport_player_game_roster_v1
 WHERE world_id=p_world AND airport_key=p_destination AND dispatch_eligible_by_airport_admission
 AND game_remote_stands>0;
 IF o.airport_key IS NULL OR d.airport_key IS NULL THEN
  RETURN jsonb_build_object('status','airport_unavailable');END IF;
 IF p_origin=p_destination THEN
  RETURN jsonb_build_object('status','already_at_destination','directOperatingCostUsd',0,
   'origin',p_origin,'destination',p_destination,'dispatchAuthorized',false,'ledgerPosted',false);
 END IF;
 IF o.game_runway_length_m IS NULL OR d.game_runway_length_m IS NULL
 OR o.game_runway_length_m<c.takeoff_runway_m OR d.game_runway_length_m<c.landing_runway_m
 THEN RETURN jsonb_build_object('status','runway_unavailable');END IF;
 phases:=airlinerra_game.section9_game_route_phase_profile_v1(p_configuration,p_origin,p_destination,NULL);
 IF phases IS NULL OR phases->>'distanceKm' IS NULL OR (phases->>'distanceKm')::numeric<=0
 THEN RETURN jsonb_build_object('status','phase_model_unavailable');END IF;
 IF (phases->>'distanceKm')::numeric>c.range_km THEN
  RETURN jsonb_build_object('status','intermediate_stop_required','phases',phases);END IF;
 fuel:=airlinerra_game.section9_game_reserve_aware_fuel_quote_v1(p_configuration,0,
  (phases->>'taxiOutMinutes')::int,(phases->>'climbMinutes')::int,(phases->>'cruiseMinutes')::int,
  (phases->>'descentMinutes')::int,(phases->>'taxiInMinutes')::int);
 IF fuel->>'status' IS DISTINCT FROM 'game_reserve_aware_fuel_estimate_only' OR fuel->>'tripBurnKg' IS NULL
 THEN RETURN jsonb_build_object('status','fuel_model_unavailable');END IF;
 IF fuel->>'withinGameTankIncludingReserve' IS DISTINCT FROM 'true' THEN
  RETURN jsonb_build_object('status','intermediate_stop_required','phases',phases);END IF;
 SELECT min(fuel_price_assumption_usd_per_kg) INTO price
 FROM airlinerra.aircraft_expansion_group3_economics_v1 WHERE fuel_price_assumption_usd_per_kg>0;
 IF price IS NULL OR EXISTS(SELECT 1 FROM airlinerra.aircraft_expansion_group3_economics_v1
 WHERE fuel_price_assumption_usd_per_kg IS DISTINCT FROM price)
 THEN RETURN jsonb_build_object('status','fuel_price_unavailable');END IF;
 SELECT * INTO f FROM airlinerra_game.aircraft_storage_relocation_fee_endpoint_v1(p_origin,false);
 SELECT * INTO g FROM airlinerra_game.aircraft_storage_relocation_fee_endpoint_v1(p_destination,false);
 IF f.departure IS NULL OR f.handling IS NULL OR f.navigation IS NULL OR g.landing IS NULL
 OR g.parking_per_day IS NULL OR g.navigation IS NULL OR f.tariff_reference IS NULL OR g.tariff_reference IS NULL
 OR least(f.departure,f.handling,f.navigation,g.landing,g.parking_per_day,g.navigation)<0
 THEN RETURN jsonb_build_object('status','tariff_unavailable');END IF;
 burn:=(fuel->>'tripBurnKg')::numeric;
 IF burn<=0 THEN RETURN jsonb_build_object('status','fuel_model_unavailable');END IF;
 fuel_cost:=round(burn*price,2);
 lines:=jsonb_build_object('departureAirportMovementUsd',round(f.departure,2),
 'arrivalLandingUsd',round(g.landing,2),'departureGroundHandlingUsd',round(f.handling,2),
 'arrivalStandParkingUsd',round(g.parking_per_day*45/1440,2),
 'terminalAirTrafficControlUsd',round(f.navigation+g.navigation,2),
 'enrouteAirTrafficControlUsd',round((f.navigation+g.navigation)*0.35,2));
 SELECT sum(value::numeric) INTO fees FROM jsonb_each_text(lines);
 RETURN jsonb_build_object('status','direct_transfer_quote','origin',p_origin,'destination',p_destination,
 'phases',phases,'fuel',fuel,'fuelCostUsd',fuel_cost,'feeLinesUsd',lines,'airportFeesUsd',fees,
 'directOperatingCostUsd',fees+fuel_cost,'originTariffReference',f.tariff_reference,
 'destinationTariffReference',g.tariff_reference,'passengers',0,'cargoTonnes',0,'ticketRevenueUsd',0,
 'dispatchAuthorized',false,'ledgerPosted',false,'excludesCrew',true);
END $quote$;
REVOKE ALL ON FUNCTION airlinerra_game.quote_acquisition_transfer_v1(bigint,smallint,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Bounded, retryable quote-only worker. A blocked candidate cannot starve
-- later candidates; an existing quote is not a reservation or settlement.
CREATE OR REPLACE FUNCTION airlinerra_game.plan_acquisition_transfers_v1(p_limit integer DEFAULT 30)
 RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog AS $plan$
DECLARE x record;q jsonb;n integer:=0;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'INVALID_TRANSFER_BATCH';END IF;
 FOR x IN SELECT i.*,o.configuration_id FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 i
 JOIN airlinerra_game.aircraft_acquisition_orders_v1 o ON o.order_id=i.order_id AND o.airline_id=i.airline_id
 AND o.aircraft_inventory_id=i.aircraft_inventory_id AND o.world_id=i.world_id
 WHERE o.order_status='awaiting_delivery' AND i.status IN ('awaiting_transfer_planning','planning_blocked')
 AND (i.last_planned_at IS NULL OR i.last_planned_at<clock_timestamp()-interval '10 minutes')
 ORDER BY i.last_planned_at NULLS FIRST,i.created_at,i.order_id LIMIT p_limit FOR UPDATE OF i SKIP LOCKED
 LOOP
  q:=airlinerra_game.quote_acquisition_transfer_v1(x.configuration_id,x.world_id,x.origin_airport_key,x.destination_airport_key);
  UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET quote=q,last_planned_at=clock_timestamp(),
   status=CASE WHEN q->>'status' IN ('direct_transfer_quote','already_at_destination') THEN 'quoted' ELSE 'planning_blocked' END
   WHERE order_id=x.order_id;
  n:=n+1;
 END LOOP;
 RETURN n;
END $plan$;
REVOKE ALL ON FUNCTION airlinerra_game.plan_acquisition_transfers_v1(integer) FROM PUBLIC,anon,authenticated,service_role;
-- Protect only linked transfer orders; existing factory delivery remains
-- unchanged until verified factory origins and arrival evidence are integrated.
CREATE OR REPLACE FUNCTION airlinerra_game.check_owned_aircraft_delivery_v1(p_player_id uuid, p_airline_id uuid, p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
DECLARE company record; requested record; inspection_state text; transfer_required boolean;
BEGIN
 IF p_player_id IS NULL OR p_airline_id IS NULL OR p_order_id IS NULL
 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_DELIVERY_CHECK_INPUT'; END IF;
 SELECT a.id,a.owner_player_id,a.world_id,w.state
 INTO company
 FROM airlinerra_game.airlines a
 JOIN airlinerra_game.world_memberships w
 ON w.world_id=a.world_id AND w.player_id=a.owner_player_id
 WHERE a.id=p_airline_id FOR SHARE OF a,w;
 IF NOT FOUND OR company.owner_player_id IS DISTINCT FROM p_player_id
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='AIRLINE_NOT_OWNED_BY_VERIFIED_PLAYER'; END IF;
 IF company.world_id<>1 OR company.state<>'active'
 THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AIRLINE_WORLD_NOT_ACTIVE_FOR_DELIVERY'; END IF;

 SELECT o.* INTO requested
 FROM airlinerra_game.aircraft_acquisition_orders_v1 o
 WHERE o.order_id=p_order_id AND o.airline_id=p_airline_id
 AND o.player_id=p_player_id
 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='AIRCRAFT_ORDER_NOT_OWNED'; END IF;

 SELECT EXISTS(SELECT 1 FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 i WHERE i.order_id=requested.order_id) INTO transfer_required;
 IF NOT transfer_required AND requested.order_status='awaiting_delivery' AND now()>=requested.delivery_due_at THEN
  UPDATE airlinerra_game.aircraft_acquisition_orders_v1
  SET order_status='delivered_pending_inspection'
  WHERE order_id=p_order_id AND order_status='awaiting_delivery';
  INSERT INTO airlinerra_game.aircraft_delivery_inspections_v1(
   order_id,aircraft_inventory_id)
  VALUES(requested.order_id,requested.aircraft_inventory_id)
  ON CONFLICT (order_id) DO NOTHING;
  requested.order_status:='delivered_pending_inspection';
 END IF;
 SELECT inspection_status INTO inspection_state
 FROM airlinerra_game.aircraft_delivery_inspections_v1
 WHERE order_id=requested.order_id;
 RETURN jsonb_build_object(
  'orderId',requested.order_id,
  'aircraftInventoryId',requested.aircraft_inventory_id,
  'registration',requested.registration,
  'deliveryDueAt',requested.delivery_due_at,
  'deliveryStatus',requested.order_status,
  'inspectionStatus',coalesce(inspection_state,'not_requested'),
  'readyForDelivery',NOT transfer_required AND now()>=requested.delivery_due_at,
  'transferRequired',transfer_required,
  'fleetStatus',(
    SELECT i.fleet_status FROM airlinerra_game.airline_aircraft_inventory i
    WHERE i.id=requested.aircraft_inventory_id),
  'canScheduleFlight',false,
  'canActivateFlight',false
 );
END $function$

;
COMMIT;
