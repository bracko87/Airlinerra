-- Existing unflown factory orders have durable supplier reservations. Convert
-- these to handover intents without asserting location, changing availability,
-- charging cash, or touching any delivered aircraft.
\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'airlinerra_world1_local' OR current_user<>'postgres'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Local World 1 required';END IF;
END $guard$;
CREATE OR REPLACE FUNCTION airlinerra_game.backfill_local_factory_transfer_intents_v1() RETURNS integer
 LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE n integer;
BEGIN
 IF current_database()<>'airlinerra_world1_local' OR current_user<>'postgres'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 WITH eligible AS (
  SELECT o.order_id,o.world_id,o.airline_id,o.aircraft_inventory_id,
   g.airport_key AS origin,o.delivery_home_airport_key AS destination,r.delivery_due_at
  FROM airlinerra_game.aircraft_acquisition_orders_v1 o
  JOIN airlinerra_game.factory_delivery_reservations_v1 r ON r.order_id=o.order_id AND r.configuration_id=o.configuration_id AND r.world_id=o.world_id
  JOIN airlinerra_game.factory_game_handover_hubs_v1 h ON h.world_id=o.world_id AND h.manufacturer_name=r.manufacturer_name
  JOIN airlinerra_game.airport_player_game_roster_v1 g ON g.world_id=o.world_id AND g.game_lookup_code=h.airport_code
  JOIN airlinerra.aircraft_catalog_configuration_inventory c ON c.configuration_id=o.configuration_id AND c.manufacturer_name=h.manufacturer_name
  JOIN airlinerra_game.airline_aircraft_inventory f ON f.id=o.aircraft_inventory_id AND f.airline_id=o.airline_id AND f.configuration_id=o.configuration_id
  WHERE o.world_id=1 AND o.order_status='awaiting_delivery' AND f.fleet_status='stored' AND r.delivery_due_at IS NOT NULL
  AND g.dispatch_eligible_by_airport_admission AND g.game_remote_stands>0
  AND c.takeoff_runway_m>0 AND c.landing_runway_m>0 AND g.game_runway_length_m>=greatest(c.takeoff_runway_m,c.landing_runway_m)
  AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_aircraft_current_position_v1 p WHERE p.aircraft_inventory_id=f.id)
  AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 m WHERE m.aircraft_inventory_id=f.id)
  AND NOT EXISTS(SELECT 1 FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 i WHERE i.order_id=o.order_id)
 ), added AS (
  INSERT INTO airlinerra_game.aircraft_acquisition_delivery_intents_v1(order_id,world_id,airline_id,aircraft_inventory_id,origin_airport_key,destination_airport_key,available_for_transfer_at)
  SELECT order_id,world_id,airline_id,aircraft_inventory_id,origin,destination,delivery_due_at FROM eligible
  ON CONFLICT(order_id) DO NOTHING RETURNING aircraft_inventory_id,airline_id
 ), maintenance AS (
  INSERT INTO airlinerra_game.aircraft_maintenance_state_v1(aircraft_inventory_id,airline_id)
  SELECT aircraft_inventory_id,airline_id FROM added ON CONFLICT(aircraft_inventory_id) DO NOTHING RETURNING 1
 )
 SELECT count(*) INTO n FROM added;
 -- Do not silently leave a previously ordered factory airframe on the old
 -- direct-delivery path. Unexpected existing evidence requires review.
 IF EXISTS(SELECT 1 FROM airlinerra_game.aircraft_acquisition_orders_v1 o
 JOIN airlinerra_game.factory_delivery_reservations_v1 r ON r.order_id=o.order_id
 WHERE o.world_id=1 AND o.order_status='awaiting_delivery'
 AND NOT EXISTS(SELECT 1 FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 i WHERE i.order_id=o.order_id))
 THEN RAISE EXCEPTION 'A pending factory order lacks a verified transfer handover mapping';END IF;
 RETURN n;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.backfill_local_factory_transfer_intents_v1() FROM PUBLIC,anon,authenticated,service_role;
SELECT airlinerra_game.backfill_local_factory_transfer_intents_v1() AS existing_factory_orders_prepared;
COMMIT;
