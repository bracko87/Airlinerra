\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database()<>'airlinerra_air001_test' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Local fixture required'; END IF; END $$;
\ir review-air-001-private-lease-authorization.sql
\ir review-air-001-private-lease-acquisition.sql
-- Synthetic predicate functions, not production delivery implementations.
BEGIN;
CREATE TABLE airlinerra_game.air001_delivery_fixture(id integer PRIMARY KEY,order_id uuid,offer_id uuid,airline_id uuid,player_id uuid,aircraft_inventory_id uuid,transaction_type text,offer_status text,pricing_basis text,approved boolean);
INSERT INTO airlinerra_game.air001_delivery_fixture(id,transaction_type,offer_status,pricing_basis,approved) VALUES
(1,'purchase','published','AIRLINERRA_GAME_BALANCE_V1:test',true),
(2,'purchase','published','AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2',true),
(3,'lease','draft','AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2',true),
(4,'purchase','draft','AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2',true),
(5,'purchase','published','AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2',false),
(6,'lease','published','AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2',true),
(7,'purchase','retired','AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2',true);
CREATE FUNCTION airlinerra_game.section9_capture_approved_delivery_position_v1(uuid,uuid) RETURNS integer[] LANGUAGE plpgsql AS $$BEGIN RETURN ARRAY(SELECT o.id FROM airlinerra_game.air001_delivery_fixture o JOIN airlinerra_game.air001_delivery_fixture approved_offer ON approved_offer.id=o.id AND approved_offer.offer_status IN ('published','retired') AND approved_offer.pricing_basis LIKE 'AIRLINERRA_GAME_BALANCE_V1:%' WHERE o.approved ORDER BY o.id); END$$;
CREATE FUNCTION airlinerra_game.section9_sync_approved_delivery_positions_v1(integer) RETURNS integer[] LANGUAGE plpgsql AS $$BEGIN RETURN ARRAY(SELECT o.id FROM airlinerra_game.air001_delivery_fixture o JOIN airlinerra_game.air001_delivery_fixture approved_offer ON approved_offer.id=o.id AND approved_offer.offer_status IN ('published','retired') AND approved_offer.pricing_basis LIKE 'AIRLINERRA_GAME_BALANCE_V1:%' WHERE o.approved ORDER BY o.id); END$$;
CREATE FUNCTION airlinerra_game.section9_owned_aircraft_delivery_position_preview_v1(uuid,uuid) RETURNS integer[] LANGUAGE plpgsql AS $$BEGIN RETURN ARRAY(SELECT o.id FROM airlinerra_game.air001_delivery_fixture o JOIN airlinerra_game.air001_delivery_fixture approved_offer ON approved_offer.id=o.id AND approved_offer.offer_status IN ('published','retired') AND approved_offer.pricing_basis LIKE 'AIRLINERRA_GAME_BALANCE_V1:%' WHERE o.approved ORDER BY o.id); END$$;
DO $seed$
DECLARE a record; o record; offer uuid:=gen_random_uuid(); r jsonb;
BEGIN
 SELECT * INTO STRICT a FROM airlinerra_game.airlines WHERE id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1';
 SELECT * INTO STRICT o FROM airlinerra_game.aircraft_acquisition_offers_v1 WHERE transaction_type='purchase' AND offer_status='published' LIMIT 1;
 INSERT INTO airlinerra_game.aircraft_acquisition_offers_v1(offer_id,world_id,configuration_id,offer_status,pricing_basis,transaction_type,upfront_price_usd,recurring_monthly_usd,contract_months,delivery_days) VALUES(offer,1,o.configuration_id,'draft','AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2','lease',266000,133000,60,7);
 INSERT INTO airlinerra_game.private_factory_lease_v1 VALUES(a.id,a.owner_player_id,now()+interval '1 hour') ON CONFLICT(airline_id) DO UPDATE SET player_id=excluded.player_id,expires_at=excluded.expires_at;
 r:=airlinerra_game.order_private_factory_lease_v1(a.owner_player_id,a.id,offer,gen_random_uuid());
 UPDATE airlinerra_game.air001_delivery_fixture SET order_id=(r->>'orderId')::uuid,offer_id=offer,airline_id=a.id,player_id=a.owner_player_id,aircraft_inventory_id=(r->>'aircraftInventoryId')::uuid WHERE id=3;
 INSERT INTO airlinerra_game.air001_delivery_fixture SELECT 8,order_id,offer_id,airline_id,gen_random_uuid(),aircraft_inventory_id,transaction_type,offer_status,pricing_basis,approved FROM airlinerra_game.air001_delivery_fixture WHERE id=3;
 INSERT INTO airlinerra_game.air001_delivery_fixture SELECT 9,order_id,offer_id,airline_id,player_id,aircraft_inventory_id,transaction_type,offer_status,pricing_basis,false FROM airlinerra_game.air001_delivery_fixture WHERE id=3;
 DELETE FROM airlinerra_game.private_factory_lease_v1 WHERE airline_id=a.id;
END $seed$;
\set air001_delivery_fixture 1
\ir review-air-001-private-lease-delivery.sql
