-- Game supplier handover hubs, not claims about exact real assembly sites.
-- Read-only hosted catalogue checked all 37 currently eligible configurations
-- against these hubs: admitted airports with sufficient runway.
BEGIN;
ALTER TABLE airlinerra_game.aircraft_acquisition_delivery_intents_v1
 ADD COLUMN available_for_transfer_at timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE TABLE airlinerra_game.factory_game_handover_hubs_v1(
 world_id smallint NOT NULL,manufacturer_name text NOT NULL,airport_code text NOT NULL,
 PRIMARY KEY(world_id,manufacturer_name)
);
INSERT INTO airlinerra_game.factory_game_handover_hubs_v1 VALUES
 (1,'Airbus','TLS'),(1,'Airbus Canada','YMX'),(1,'ATR','TLS'),(1,'Boeing','SEA'),
 (1,'COMAC','PVG'),(1,'Dornier','MUC'),(1,'Embraer','GRU'),(1,'Let Aircraft Industries','PRG'),
 (1,'Textron Aviation','ICT'),(1,'Tupolev','KZN');
ALTER TABLE airlinerra_game.factory_game_handover_hubs_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.factory_game_handover_hubs_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION airlinerra_game.create_factory_delivery_transfer_intent_v1()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE o record;origin text;
BEGIN
 -- No new transfer obligations on the existing pilot path until enabled.
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_release_v1 WHERE world_id=NEW.world_id AND enabled) THEN RETURN NEW;END IF;
 SELECT * INTO o FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE order_id=NEW.order_id
 AND world_id=NEW.world_id AND configuration_id=NEW.configuration_id AND order_status='awaiting_delivery';
 IF NOT FOUND THEN RAISE EXCEPTION 'FACTORY_TRANSFER_ORDER_NOT_FOUND';END IF;
 SELECT r.airport_key INTO STRICT origin FROM airlinerra_game.factory_game_handover_hubs_v1 h
 JOIN airlinerra_game.airport_player_game_roster_v1 r ON r.world_id=h.world_id AND r.game_lookup_code=h.airport_code
 JOIN airlinerra.aircraft_catalog_configuration_inventory c ON c.configuration_id=NEW.configuration_id AND c.manufacturer_name=h.manufacturer_name
 WHERE h.world_id=NEW.world_id AND h.manufacturer_name=NEW.manufacturer_name AND r.dispatch_eligible_by_airport_admission
 AND r.game_remote_stands>0 AND c.takeoff_runway_m>0 AND c.landing_runway_m>0
 AND r.game_runway_length_m>=greatest(c.takeoff_runway_m,c.landing_runway_m);
 INSERT INTO airlinerra_game.aircraft_acquisition_delivery_intents_v1(order_id,world_id,airline_id,aircraft_inventory_id,
 origin_airport_key,destination_airport_key,available_for_transfer_at)
 VALUES(o.order_id,o.world_id,o.airline_id,o.aircraft_inventory_id,origin,o.delivery_home_airport_key,NEW.delivery_due_at);
 -- Create the maintenance identity required by the verified ferry departure.
 -- Do not assert age, condition, hours, cycles or physical position before
 -- handover; verified flight tracking starts at actual departure.
 INSERT INTO airlinerra_game.aircraft_maintenance_state_v1(aircraft_inventory_id,airline_id)
 VALUES(o.aircraft_inventory_id,o.airline_id)
 ON CONFLICT(aircraft_inventory_id) DO NOTHING;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.create_factory_delivery_transfer_intent_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER create_factory_delivery_transfer_intent AFTER INSERT ON airlinerra_game.factory_delivery_reservations_v1
 FOR EACH ROW EXECUTE FUNCTION airlinerra_game.create_factory_delivery_transfer_intent_v1();

DO $patch$
DECLARE src text;marker constant text:='IF i.status<>''quoted'' THEN RETURN jsonb_build_object(''status'',''transfer_not_quoted'');END IF;';
BEGIN
 src:=pg_get_functiondef('airlinerra_game.reserve_acquisition_ferry_v1(uuid)'::regprocedure);
 IF position(marker IN src)=0 THEN RAISE EXCEPTION 'Ferry reservation drift';END IF;
 EXECUTE replace(src,marker,marker||$ready$
 IF (airlinerra_game.section9_verified_world_instant_v1()>=i.available_for_transfer_at) IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status','aircraft_not_ready_for_transfer');END IF;$ready$);
END $patch$;
COMMIT;
