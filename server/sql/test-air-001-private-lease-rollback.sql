\set ON_ERROR_STOP on
DO $$ BEGIN
 IF inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR current_database()<>'airlinerra_air001_test' THEN RAISE EXCEPTION 'Local test database required'; END IF;
END $$;
\ir review-air-001-private-lease-authorization.sql
\ir review-air-001-private-lease-acquisition.sql
BEGIN;
DO $test$
DECLARE a record; o record; offer uuid:=gen_random_uuid(); req uuid:=gen_random_uuid(); r jsonb; replay jsonb; n bigint; l bigint; stock_before int; refused boolean; balance numeric;
BEGIN
 SELECT * INTO STRICT a FROM airlinerra_game.airlines WHERE id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1';
 SELECT * INTO STRICT o FROM airlinerra_game.aircraft_acquisition_offers_v1 WHERE transaction_type='purchase' AND offer_status='published' LIMIT 1;
 INSERT INTO airlinerra_game.aircraft_acquisition_offers_v1(offer_id,world_id,configuration_id,offer_status,pricing_basis,transaction_type,upfront_price_usd,recurring_monthly_usd,contract_months,delivery_days)
 VALUES(offer,1,o.configuration_id,'draft','AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2','lease',266000,133000,60,7);
 DELETE FROM airlinerra_game.private_factory_lease_v1 WHERE airline_id=a.id;
 refused:=false;
 BEGIN PERFORM airlinerra_game.order_private_factory_lease_v1(a.owner_player_id,a.id,offer,req);
 EXCEPTION WHEN insufficient_privilege THEN refused:=true; END;
 IF NOT refused THEN RAISE EXCEPTION 'Unauthorized lease accepted'; END IF;
 INSERT INTO airlinerra_game.private_factory_lease_v1 VALUES(a.id,a.owner_player_id,now()+interval '1 hour');
 refused:=false;
 BEGIN PERFORM airlinerra_game.order_private_factory_lease_v1(gen_random_uuid(),a.id,offer,req);
 EXCEPTION WHEN insufficient_privilege THEN refused:=true; END;
 IF NOT refused THEN RAISE EXCEPTION 'Foreign owner accepted'; END IF;
 SELECT count(*) INTO n FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=a.id;
 SELECT count(*) INTO l FROM airlinerra_game.airline_ledger WHERE airline_id=a.id;
 SELECT stocked_units INTO stock_before FROM airlinerra_game.factory_model_stock_v1 WHERE world_id=1 AND configuration_id=o.configuration_id;
 r:=airlinerra_game.order_private_factory_lease_v1(a.owner_player_id,a.id,offer,req);
 IF r->>'transactionType' IS DISTINCT FROM 'lease' OR r->>'canActivateFlight' IS DISTINCT FROM 'false' OR r->>'registration' IS DISTINCT FROM 'YU-AAC' THEN RAISE EXCEPTION 'Invalid receipt %',r; END IF;
 SELECT cash_usd INTO balance FROM airlinerra_game.airlines WHERE id=a.id;
 IF balance IS DISTINCT FROM a.cash_usd-266000 THEN RAISE EXCEPTION 'Incorrect debit'; END IF;
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE order_id=(r->>'orderId')::uuid AND transaction_type='lease' AND contract_months=60 AND recurring_monthly_usd=133000 AND paid_upfront_usd=266000) THEN RAISE EXCEPTION 'Missing contract'; END IF;
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.airline_aircraft_inventory WHERE id=(r->>'aircraftInventoryId')::uuid AND ownership_type='leased' AND fleet_status='stored') THEN RAISE EXCEPTION 'Invalid inventory'; END IF;
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.factory_delivery_reservations_v1 WHERE order_id=(r->>'orderId')::uuid) THEN RAISE EXCEPTION 'Missing reservation'; END IF;
 replay:=airlinerra_game.order_private_factory_lease_v1(a.owner_player_id,a.id,offer,req);
 IF replay->>'replayed' IS DISTINCT FROM 'true' OR replay->>'orderId' IS DISTINCT FROM r->>'orderId' THEN RAISE EXCEPTION 'Invalid replay'; END IF;
 IF (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a.id) IS DISTINCT FROM balance OR (SELECT count(*) FROM airlinerra_game.airline_ledger WHERE airline_id=a.id)<>l+1 OR (SELECT count(*) FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=a.id)<>n+1 THEN RAISE EXCEPTION 'Duplicate writes'; END IF;
 IF (SELECT stocked_units FROM airlinerra_game.factory_model_stock_v1 WHERE world_id=1 AND configuration_id=o.configuration_id) IS DISTINCT FROM greatest(stock_before-1,0) THEN RAISE EXCEPTION 'Wrong stock'; END IF;
 UPDATE airlinerra_game.airlines SET cash_usd=0 WHERE id=a.id;
 refused:=false;
 BEGIN PERFORM airlinerra_game.order_private_factory_lease_v1(a.owner_player_id,a.id,offer,gen_random_uuid());
 EXCEPTION WHEN raise_exception THEN refused:=SQLERRM='INSUFFICIENT_AIRLINE_CASH'; END;
 IF NOT refused THEN RAISE EXCEPTION 'Insufficient funds not rejected'; END IF;
 IF (SELECT count(*) FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=a.id)<>n+1 OR (SELECT count(*) FROM airlinerra_game.airline_ledger WHERE airline_id=a.id)<>l+1 THEN RAISE EXCEPTION 'Failed lease left writes'; END IF;
 RAISE NOTICE 'PASS: private authorization, registration, lease terms, cash, inventory, reservation, replay, insufficient funds';
END $test$;
ROLLBACK;
