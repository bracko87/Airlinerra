-- Run after the AIR007 review on a dedicated, populated test database.
-- All test acquisitions and switch changes are rolled back.
\set ON_ERROR_STOP on
BEGIN;
DO $test$
DECLARE p uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); wrong uuid:=gen_random_uuid();
 purchase uuid:='00000000-0000-4000-8000-000000000002';
 lease uuid:=gen_random_uuid(); req uuid:=gen_random_uuid(); c_req uuid:=gen_random_uuid();
 r jsonb; replay jsonb; funds numeric:=1000000000; before_cash numeric;
BEGIN
 IF current_database()<>'airlinerra_world1_local' OR current_user<>'postgres'
  OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'AIR007 test database required'; END IF;
 INSERT INTO airlinerra_game.airlines(id,owner_player_id,world_id,home_airport_key,cash_usd) VALUES(a,p,1,'BEG',funds);
 INSERT INTO airlinerra_game.world_memberships(world_id,player_id,state) VALUES(1,p,'active');
 INSERT INTO airlinerra_game.aircraft_acquisition_offers_v1(offer_id,world_id,configuration_id,offer_status,pricing_basis,transaction_type,upfront_price_usd,recurring_monthly_usd,contract_months,delivery_days)
 VALUES(lease,1,1,'draft','AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2','lease',300000,150000,60,7);
 UPDATE airlinerra_game.aircraft_market_control_v1 SET release_state='disabled',lease_enabled=false WHERE world_id=1;
 BEGIN
  PERFORM airlinerra_game.order_new_factory_aircraft_auto_v3(p,a,purchase,req);
  RAISE EXCEPTION 'Closed market accepted purchase';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'AIRCRAFT_MARKET_NOT_OPEN' THEN RAISE;END IF;END;
 UPDATE airlinerra_game.aircraft_market_control_v1 SET release_state='live',lease_enabled=true WHERE world_id=1;
 BEGIN
  PERFORM airlinerra_game.order_new_factory_aircraft_auto_v3(wrong,a,purchase,req);
  RAISE EXCEPTION 'Unauthorized purchase accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM airlinerra_game.order_private_factory_lease_v1(wrong,a,lease,req);
  RAISE EXCEPTION 'Unauthorized lease accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM airlinerra_game.order_private_factory_credit_v1(wrong,a,purchase,req,60,2046000000);
  RAISE EXCEPTION 'Unauthorized credit accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF EXISTS(SELECT 1 FROM airlinerra_game.private_factory_lease_v1 WHERE airline_id=a) OR
    EXISTS(SELECT 1 FROM airlinerra_game.private_factory_credit_v1 WHERE airline_id=a) OR
    EXISTS(SELECT 1 FROM airlinerra_game.private_factory_purchase_v1 WHERE airline_id=a) THEN RAISE EXCEPTION 'Unexpected pilot authorization'; END IF;
 r:=airlinerra_game.order_new_factory_aircraft_auto_v3(p,a,purchase,req);
 IF r->>'registration' IS DISTINCT FROM 'YU-AAC' THEN RAISE EXCEPTION 'Registration collision: %',r; END IF;
 replay:=airlinerra_game.order_new_factory_aircraft_auto_v3(p,a,purchase,req);
 IF replay->>'orderId' IS DISTINCT FROM r->>'orderId' OR replay->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Cash replay invalid'; END IF;
 r:=airlinerra_game.order_new_factory_aircraft_bulk_v1(p,a,purchase,gen_random_uuid(),2);
 IF r->>'quantity' IS DISTINCT FROM '2' THEN RAISE EXCEPTION 'Bulk purchase failed';END IF;
 FOR n IN 1..3 LOOP
  r:=airlinerra_game.order_private_factory_lease_v1(p,a,lease,gen_random_uuid());
  IF r->>'transactionType' IS DISTINCT FROM 'lease' THEN RAISE EXCEPTION 'Lease failed'; END IF;
 END LOOP;
 r:=airlinerra_game.order_private_factory_credit_v1(p,a,purchase,c_req,60,2046000000);
 replay:=airlinerra_game.order_private_factory_credit_v1(p,a,purchase,c_req,60,2046000000);
 IF replay->>'orderId' IS DISTINCT FROM r->>'orderId' OR replay->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Credit replay invalid'; END IF;
 r:=airlinerra_game.order_private_factory_credit_v1(p,a,purchase,gen_random_uuid(),36,2046000000);
 IF r->>'transactionType' IS DISTINCT FROM 'credit' THEN RAISE EXCEPTION 'Second credit failed'; END IF;
 IF (SELECT count(*) FROM airlinerra_game.private_factory_lease_contracts_v1 WHERE airline_id=a)<>3 OR
    (SELECT count(*) FROM airlinerra_game.private_factory_credit_contracts_v1 WHERE airline_id=a)<>2 OR
    (SELECT count(*) FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=a)<>8 OR
    (SELECT count(DISTINCT registration) FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=a)<>8 OR
    (SELECT count(*) FROM airlinerra_game.airline_ledger WHERE airline_id=a)<>8 THEN RAISE EXCEPTION 'Acquisition count/replay mismatch'; END IF;
 SELECT cash_usd INTO before_cash FROM airlinerra_game.airlines WHERE id=a;
 IF before_cash<>funds-3*20460000-3*300000-2*4092000 OR
    (SELECT sum(amount_usd) FROM airlinerra_game.airline_ledger WHERE airline_id=a)<>before_cash-funds THEN RAISE EXCEPTION 'Cash ledger mismatch'; END IF;
 UPDATE airlinerra_game.aircraft_market_control_v1 SET lease_enabled=false WHERE world_id=1;
 BEGIN
  PERFORM airlinerra_game.order_private_factory_lease_v1(p,a,lease,gen_random_uuid());
  RAISE EXCEPTION 'Disabled lease accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'AIRCRAFT_MARKET_NOT_OPEN' THEN RAISE;END IF;END;
 UPDATE airlinerra_game.airlines SET cash_usd=0 WHERE id=a;
 BEGIN
  PERFORM airlinerra_game.order_new_factory_aircraft_auto_v3(p,a,purchase,gen_random_uuid());
  RAISE EXCEPTION 'Insufficient funds accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'INSUFFICIENT_AIRLINE_CASH' THEN RAISE;END IF;END;
 IF (SELECT count(*) FROM airlinerra_game.airline_ledger WHERE airline_id=a)<>8 THEN RAISE EXCEPTION 'Rejected payment changed ledger'; END IF;
 RAISE NOTICE 'PASS: owner-only World 1, closed market, three leases, two credits, cash and bulk, registration collisions, replay, ledger, disabled lease and affordability';
END $test$;
ROLLBACK;
