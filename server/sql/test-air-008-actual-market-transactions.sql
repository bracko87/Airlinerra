-- Run only against the isolated full-schema AIR008 review database with the
-- admitted ATR 72-600 (configuration 28), TLS/FRA/BEG and fee/reference data.
-- All mutations, including the World 1 market opening, roll back.
\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
 IF current_database() <> 'airlinerra_world1_local' OR current_user <> 'postgres'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR EXISTS(SELECT 1 FROM airlinerra_game.aircraft_acquisition_orders_v1)
 OR EXISTS(SELECT 1 FROM airlinerra_game.used_aircraft_auction_lots_v1)
 THEN RAISE EXCEPTION 'AIR008 requires an isolated, empty local acquisition database'; END IF;
END $guard$;
INSERT INTO airlinerra_game.aircraft_market_control_v1(world_id,release_state,lease_enabled) VALUES(1,'live',true) ON CONFLICT(world_id) DO UPDATE SET release_state='live',lease_enabled=true;
UPDATE airlinerra_game.acquisition_ferry_release_v1 SET enabled=true WHERE world_id=1;
INSERT INTO auth.users(id) VALUES('00000000-0000-4000-8000-000000000008');
INSERT INTO airlinerra_game.world_memberships(world_id,player_id,state) VALUES(1,'00000000-0000-4000-8000-000000000008','active');
INSERT INTO airlinerra_game.airlines(id,world_id,owner_player_id,name,home_airport_key,cash_usd) VALUES('00000000-0000-4000-8000-000000000009',1,'00000000-0000-4000-8000-000000000008','AIR008 local regression','OURAIRPORTS:4610',1000000000);
INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES('00000000-0000-4000-8000-000000000009','ADJUSTMENT',1000000000);
DO $test$
DECLARE p uuid:='00000000-0000-4000-8000-000000000008'; a uuid:='00000000-0000-4000-8000-000000000009'; cash_offer uuid; lease_offer uuid; rid uuid:=gen_random_uuid(); r jsonb; old jsonb; expected numeric; n int; b numeric; lot uuid; lease_lot uuid; bid_id uuid; bid_request uuid; reg text;
BEGIN
 SELECT offer_id INTO STRICT cash_offer FROM airlinerra_game.aircraft_acquisition_offers_v1 WHERE configuration_id=28 AND transaction_type='purchase';
 SELECT offer_id INTO STRICT lease_offer FROM airlinerra_game.aircraft_acquisition_offers_v1 WHERE configuration_id=28 AND transaction_type='lease';
 r:=airlinerra_game.order_new_factory_aircraft_auto_v3(p,a,cash_offer,rid);
 RAISE NOTICE 'Cash: %',r;
 old:=r; r:=airlinerra_game.order_new_factory_aircraft_auto_v3(p,a,cash_offer,rid);
 IF r->>'replayed'<>'true' OR r->>'orderId'<>old->>'orderId' THEN RAISE EXCEPTION 'cash replay failed'; END IF;
 FOR i IN 1..3 LOOP
  r:=airlinerra_game.order_private_factory_lease_v1(p,a,lease_offer,gen_random_uuid()); RAISE NOTICE 'Lease %: %',i,r->>'registration';
 END LOOP;
 FOR i IN 1..2 LOOP
  r:=airlinerra_game.order_private_factory_credit_v1(p,a,cash_offer,gen_random_uuid(),60,2368000000::bigint); RAISE NOTICE 'Credit %: %',i,r->>'registration';
 END LOOP;
 IF (SELECT count(*) FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE airline_id=a)<>6 OR (SELECT count(*) FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 WHERE airline_id=a AND origin_airport_key='OURAIRPORTS:4070' AND destination_airport_key='OURAIRPORTS:4610')<>6 THEN RAISE EXCEPTION 'Order or transfer intent count mismatch';END IF;
 IF (SELECT count(DISTINCT registration) FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=a)<>6 THEN RAISE EXCEPTION 'Registration collision'; END IF;
 IF (SELECT count(*) FROM airlinerra_game.aircraft_installed_cabins_v1 WHERE airline_id=a)<>6 THEN RAISE EXCEPTION 'Missing actual installed cabins'; END IF;
 IF (SELECT count(*) FROM airlinerra_game.aircraft_maintenance_state_v1 WHERE airline_id=a AND verified_tracking_started_utc IS NULL AND tracked_flight_hours IS NULL AND tracked_flight_cycles IS NULL)<>6 THEN RAISE EXCEPTION 'Missing new maintenance identities or premature tracking'; END IF;
 SELECT cash_usd INTO b FROM airlinerra_game.airlines WHERE id=a;
 IF b<>(SELECT sum(amount_usd) FROM airlinerra_game.airline_ledger WHERE airline_id=a) OR b<>1000000000-23680000-3*308000-2*4736000 THEN RAISE EXCEPTION 'Cash mismatch: %',b;END IF;
 RAISE NOTICE 'PASS: actual schema cash, replay, three leases, two credits, installed cabins, registration, six automatic transfer intents and ledger';
 INSERT INTO airlinerra_game.used_aircraft_auction_lots_v1(configuration_id,offering_type,manufacture_year,condition_pct,next_c_check_in_hours,provisional_new_value_usd,opening_bid_usd,min_bid_increment_usd,seller_id) VALUES(28,'purchase',2018,91,1000,23680000,10000000,100000,1) RETURNING listing_id INTO lot;
 INSERT INTO airlinerra_game.used_aircraft_auction_lots_v1(configuration_id,offering_type,manufacture_year,condition_pct,next_c_check_in_hours,provisional_new_value_usd,opening_bid_usd,min_bid_increment_usd,seller_id,fixed_lease_deposit_usd,lease_months) VALUES(28,'lease',2018,91,1000,23680000,100000,1000,1,200000,36) RETURNING listing_id INTO lease_lot;
 IF (SELECT count(*) FROM airlinerra_game.used_aircraft_auction_lots_v1 WHERE listing_id IN(lot,lease_lot) AND cabin_origin='model_default' AND jsonb_typeof(cabin_snapshot)='object')<>2 THEN RAISE EXCEPTION 'Actual generated default cabin fixture missing'; END IF;
 bid_request:=gen_random_uuid();reg:=airlinerra_game.allocate_world1_registration_v1(p,a);
 r:=airlinerra_game.place_used_aircraft_bid_v1(p,a,lot,10000000,reg,bid_request);
 IF r->>'status'<>'bid_accepted' THEN RAISE EXCEPTION 'Used purchase bid failed: %',r; END IF;
 r:=airlinerra_game.place_used_aircraft_bid_v1(p,a,lot,10000000,reg,bid_request);
 IF r->>'status'<>'accepted_replay' THEN RAISE EXCEPTION 'Used purchase replay failed: %',r; END IF;
 r:=airlinerra_game.place_used_aircraft_bid_v1(p,a,lease_lot,100000,airlinerra_game.allocate_world1_registration_v1(p,a),gen_random_uuid());
 IF r->>'status'<>'bid_accepted' THEN RAISE EXCEPTION 'Used lease bid failed: %',r; END IF;
 UPDATE airlinerra_game.used_aircraft_auction_lots_v1 SET close_after_utc=clock_timestamp()-interval '1 second',last_bid_utc=clock_timestamp()-interval '16 minutes' WHERE listing_id IN(lot,lease_lot);
 n:=airlinerra_game.settle_used_aircraft_auctions_v1(10);
 IF n<>2 OR airlinerra_game.settle_used_aircraft_auctions_v1(10)<>0 THEN RAISE EXCEPTION 'Used award failed: %',n; END IF;
 IF (SELECT count(*) FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 WHERE airline_id=a AND origin_airport_key='OURAIRPORTS:2212' AND destination_airport_key='OURAIRPORTS:4610')<>2 THEN RAISE EXCEPTION 'Used transfer intents missing'; END IF;
 IF (SELECT count(*) FROM airlinerra_game.used_aircraft_lease_first_rent_v1 WHERE airline_id=a)<>1 THEN RAISE EXCEPTION 'Used lease contract missing'; END IF;
 IF (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a)<>b-10300000 OR (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a)<>(SELECT sum(amount_usd) FROM airlinerra_game.airline_ledger WHERE airline_id=a) THEN RAISE EXCEPTION 'Used acquisition cash mismatch';END IF;
 RAISE NOTICE 'PASS: actual schema used purchase and lease escrow, award, replay and automatic delivery intents';
END $test$;
ROLLBACK;
