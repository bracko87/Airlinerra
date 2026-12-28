\set ON_ERROR_STOP on
DO $$ BEGIN
 IF inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR current_database() <> 'airlinerra_air001_test' THEN RAISE EXCEPTION 'Wrong database'; END IF;
END $$;
\ir review-air-001-private-auto-registration.sql
\ir review-air-001-bulk-purchase.sql
BEGIN;
DO $$
DECLARE a record; o record; r jsonb; replay jsonb; req uuid:=gen_random_uuid(); bad uuid:=gen_random_uuid(); n bigint; balance numeric; failed boolean:=false;
BEGIN
 SELECT * INTO STRICT a FROM airlinerra_game.airlines WHERE id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1';
 SELECT * INTO STRICT o FROM airlinerra_game.aircraft_acquisition_offers_v1 WHERE world_id=1 AND offer_status='published' AND transaction_type='purchase' ORDER BY upfront_price_usd LIMIT 1;
 INSERT INTO airlinerra_game.private_factory_purchase_v1 VALUES(a.id,a.owner_player_id,now()+interval '1 hour') ON CONFLICT(airline_id) DO UPDATE SET player_id=excluded.player_id,expires_at=excluded.expires_at;
 SELECT count(*) INTO n FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=a.id;
 r:=airlinerra_game.order_new_factory_aircraft_bulk_v1(a.owner_player_id,a.id,o.offer_id,req,3);
 IF jsonb_array_length(r->'aircraft')<>3 OR (r->>'paidUpfrontUsd')::numeric IS DISTINCT FROM 3*o.upfront_price_usd OR (SELECT count(DISTINCT x->>'registration') FROM jsonb_array_elements(r->'aircraft') x)<>3 THEN RAISE EXCEPTION 'Bulk receipt mismatch'; END IF;
 balance:=a.cash_usd-3*o.upfront_price_usd;
 IF (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a.id) IS DISTINCT FROM balance OR (SELECT count(*) FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=a.id)<>n+3 THEN RAISE EXCEPTION 'Bulk accounting mismatch'; END IF;
 replay:=airlinerra_game.order_new_factory_aircraft_bulk_v1(a.owner_player_id,a.id,o.offer_id,req,3);
 IF replay IS DISTINCT FROM (r||jsonb_build_object('replayed',true)) THEN RAISE EXCEPTION 'Replay mismatch'; END IF;
 BEGIN
 PERFORM airlinerra_game.order_new_factory_aircraft_bulk_v1(a.owner_player_id,a.id,o.offer_id,req,2);
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ACQUISITION_IDEMPOTENCY_KEY_REUSED' THEN RAISE; END IF; failed:=true;
 END;
 IF NOT failed THEN RAISE EXCEPTION 'Changed quantity accepted'; END IF;
 IF (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a.id) IS DISTINCT FROM balance THEN RAISE EXCEPTION 'Replay charged cash'; END IF;
 UPDATE airlinerra_game.airlines SET cash_usd=o.upfront_price_usd WHERE id=a.id;
 failed:=false;
 BEGIN
 PERFORM airlinerra_game.order_new_factory_aircraft_bulk_v1(a.owner_player_id,a.id,o.offer_id,bad,2);
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'INSUFFICIENT_AIRLINE_CASH' THEN RAISE; END IF; failed:=true;
 END;
 IF NOT failed OR (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a.id) IS DISTINCT FROM o.upfront_price_usd OR (SELECT count(*) FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=a.id)<>n+3 OR EXISTS(SELECT 1 FROM airlinerra_game.private_factory_bulk_requests_v1 WHERE airline_id=a.id AND request_id=bad) THEN RAISE EXCEPTION 'Atomic rollback failed'; END IF;
 RAISE NOTICE 'PASS: three aircraft, unique registrations, exact debit, replay, changed quantity rejection, insufficient funds rollback';
END $$;
ROLLBACK;
