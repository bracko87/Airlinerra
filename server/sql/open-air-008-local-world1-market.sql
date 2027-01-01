-- Local-only release of the World 1 acquisition market and ferry intents.
-- Never use against hosted Supabase. Run after AIR007/AIR008 installation.
-- Flight departure still requires the existing authoritative engine and fuel gates.
\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
 IF current_database() <> 'airlinerra_world1_local' OR current_user <> 'postgres'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 THEN RAISE EXCEPTION 'AIR008 requires the dedicated local World 1 database'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.airlinerra_game_worlds WHERE id=1 AND state='active' AND opens_at<=clock_timestamp())
 THEN RAISE EXCEPTION 'Local World 1 is not active'; END IF;
 IF to_regprocedure('airlinerra_game.order_new_factory_aircraft_auto_v3(uuid,uuid,uuid,uuid)') IS NULL
 OR to_regprocedure('airlinerra_game.assert_world1_acquisition_market_v1(boolean)') IS NULL
 OR to_regprocedure('airlinerra_game.create_factory_delivery_transfer_intent_v1()') IS NULL
 OR to_regprocedure('airlinerra_game.settle_used_aircraft_auctions_v1(integer)') IS NULL
 OR NOT EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_release_v1 WHERE world_id=1)
 THEN RAISE EXCEPTION 'Install the complete local acquisition review before opening'; END IF;
END $guard$;
INSERT INTO airlinerra_game.aircraft_market_control_v1(world_id,release_state,lease_enabled)
VALUES(1,'live',true)
ON CONFLICT(world_id) DO UPDATE SET release_state='live',lease_enabled=true,updated_at=clock_timestamp();
UPDATE airlinerra_game.acquisition_ferry_release_v1 SET enabled=true WHERE world_id=1;
SELECT airlinerra_game.assert_world1_acquisition_market_v1(false);
SELECT airlinerra_game.assert_world1_acquisition_market_v1(true);
COMMIT;
SELECT world_id,release_state,lease_enabled FROM airlinerra_game.aircraft_market_control_v1 WHERE world_id=1;
