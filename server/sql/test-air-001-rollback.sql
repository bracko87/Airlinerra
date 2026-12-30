-- Local disposable database only. Run with psql -v ON_ERROR_STOP=1.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR current_database() <> 'airlinerra_air001_test' THEN
 RAISE EXCEPTION 'Wrong database: use local airlinerra_air001_test only';
 END IF;
END $$;
\ir review-air-001-private-auto-registration.sql
BEGIN;
DO $$
DECLARE a record; o record; receipt jsonb; replay jsonb; req uuid:=gen_random_uuid(); balance numeric; expected text; fleet_count bigint;
BEGIN
 SELECT * INTO STRICT a FROM airlinerra_game.airlines WHERE id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1';
 SELECT o1.* INTO STRICT o FROM airlinerra_game.aircraft_acquisition_offers_v1 o1
 JOIN airlinerra.aircraft_catalog_configuration_inventory m USING(configuration_id)
 JOIN airlinerra_game.factory_model_stock_v1 s ON s.configuration_id=o1.configuration_id AND s.world_id=o1.world_id
 WHERE o1.world_id=1 AND o1.offer_status='published' AND o1.transaction_type='purchase'
 AND o1.pricing_basis='AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2' AND m.production_status='in_production'
 AND m.model_catalog_status='service_verified' AND m.configuration_review_status='verified' AND m.civilian_service_status='active'
 AND m.production_start_year<=extract(year from now()) AND (m.production_end_year IS NULL OR m.production_end_year>=extract(year from now()))
 AND o1.upfront_price_usd<=a.cash_usd ORDER BY o1.upfront_price_usd LIMIT 1;
 INSERT INTO airlinerra_game.private_factory_purchase_v1 VALUES(a.id,a.owner_player_id,now()+interval '1 hour') ON CONFLICT(airline_id) DO UPDATE SET player_id=excluded.player_id,expires_at=excluded.expires_at;
 SELECT count(*) INTO fleet_count FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=a.id;
 SELECT candidate INTO expected FROM (SELECT n,'YU-'||chr(65+n/676)||chr(65+(n/26)%26)||chr(65+n%26) candidate FROM generate_series(0,17575)n)c
 WHERE NOT EXISTS(SELECT 1 FROM airlinerra_game.airline_aircraft_inventory i WHERE upper(i.registration)=candidate)
 AND NOT EXISTS(SELECT 1 FROM airlinerra_game.used_aircraft_auction_lots_v1 l WHERE l.status='bidding' AND upper(l.highest_registration)=candidate) ORDER BY n LIMIT 1;
 receipt:=airlinerra_game.order_new_factory_aircraft_auto_v3(a.owner_player_id,a.id,o.offer_id,req);
 IF receipt->>'registration' IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Wrong registration'; END IF;
 SELECT cash_usd INTO balance FROM airlinerra_game.airlines WHERE id=a.id;
 IF balance IS DISTINCT FROM a.cash_usd-o.upfront_price_usd THEN RAISE EXCEPTION 'Wrong debit'; END IF;
 replay:=airlinerra_game.order_new_factory_aircraft_auto_v3(a.owner_player_id,a.id,o.offer_id,req);
 IF replay->>'replayed' IS DISTINCT FROM 'true' OR replay->>'orderId' IS DISTINCT FROM receipt->>'orderId' THEN RAISE EXCEPTION 'Replay failed'; END IF;
 IF (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a.id) IS DISTINCT FROM balance THEN RAISE EXCEPTION 'Duplicate debit'; END IF;
 IF (SELECT count(*) FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=a.id)<>fleet_count+1 THEN RAISE EXCEPTION 'Wrong fleet count'; END IF;
 RAISE NOTICE 'PASS: registration %, debit %, fleet +1, replay safe',expected,o.upfront_price_usd;
END $$;
ROLLBACK;
