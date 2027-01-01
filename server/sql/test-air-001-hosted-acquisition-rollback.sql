DO $test$
DECLARE a uuid:='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1'; p uuid; o uuid; r uuid:=gen_random_uuid(); cash_before numeric; price numeric; c1 jsonb; c2 jsonb; n bigint; before_stock integer; config bigint; ledger_before bigint; inventory_before bigint;
BEGIN
 SELECT owner_player_id,cash_usd INTO p,cash_before FROM airlinerra_game.airlines WHERE id=a;
 SELECT count(*) INTO ledger_before FROM airlinerra_game.airline_ledger WHERE airline_id=a;
 SELECT count(*) INTO inventory_before FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=a;
 SELECT x.offer_id,x.upfront_price_usd,x.configuration_id,s.stocked_units INTO o,price,config,before_stock FROM airlinerra_game.aircraft_acquisition_offers_v1 x JOIN airlinerra.aircraft_catalog_configuration_inventory m ON m.configuration_id=x.configuration_id JOIN airlinerra_game.factory_model_stock_v1 s ON s.world_id=x.world_id AND s.configuration_id=x.configuration_id WHERE x.world_id=1 AND x.transaction_type='lease' AND x.offer_status='draft' AND x.pricing_basis='AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2' AND m.production_status='in_production' AND m.model_catalog_status='service_verified' AND m.configuration_review_status='verified' AND m.civilian_service_status='active' AND m.production_start_year<=extract(year from now()) AND (m.production_end_year IS NULL OR m.production_end_year>=extract(year from now())) AND s.stocked_units>0 AND NOT EXISTS(SELECT 1 FROM airlinerra.aircraft_expansion_group3 g WHERE g.configuration_id=x.configuration_id) ORDER BY x.upfront_price_usd LIMIT 1;
 IF o IS NULL OR p IS NULL OR cash_before<price THEN RAISE EXCEPTION 'Missing actual fixture'; END IF;
 BEGIN
  INSERT INTO airlinerra_game.private_factory_lease_v1 VALUES(a,p,clock_timestamp()+interval '10 minutes');
  BEGIN PERFORM airlinerra_game.order_private_factory_lease_v1(gen_random_uuid(),a,o,r); RAISE EXCEPTION 'Unauthorized lease accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  c1:=airlinerra_game.order_private_factory_lease_v1(p,a,o,r);
  c2:=airlinerra_game.order_private_factory_lease_v1(p,a,o,r);
  IF c1->>'transactionType' IS DISTINCT FROM 'lease' OR c2->>'replayed' IS DISTINCT FROM 'true' OR c1->>'aircraftInventoryId' IS DISTINCT FROM c2->>'aircraftInventoryId' THEN RAISE EXCEPTION 'Lease receipt mismatch % %',c1,c2; END IF;
  IF (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a) IS DISTINCT FROM cash_before-price THEN RAISE EXCEPTION 'Cash mismatch'; END IF;
  IF (SELECT count(*) FROM airlinerra_game.airline_ledger WHERE airline_id=a)<>ledger_before+1 OR (SELECT count(*) FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=a)<>inventory_before+1 OR (SELECT stocked_units FROM airlinerra_game.factory_model_stock_v1 WHERE world_id=1 AND configuration_id=config)<>before_stock-1 THEN RAISE EXCEPTION 'Ledger, fleet, or stock mismatch'; END IF;
  IF NOT EXISTS(SELECT 1 FROM airlinerra_game.airline_aircraft_inventory WHERE id=(c1->>'aircraftInventoryId')::uuid AND ownership_type='leased' AND fleet_status='stored') THEN RAISE EXCEPTION 'Incorrect inventory'; END IF;
  BEGIN PERFORM airlinerra_game.order_private_factory_lease_v1(p,a,o,gen_random_uuid()); RAISE EXCEPTION 'Second order accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE airlinerra_game.aircraft_acquisition_orders_v1 SET order_status='delivered_pending_inspection' WHERE order_id=(c1->>'orderId')::uuid; RAISE EXCEPTION 'Delivery hold failed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE airlinerra_game.airline_aircraft_inventory SET fleet_status='in_service' WHERE id=(c1->>'aircraftInventoryId')::uuid; RAISE EXCEPTION 'Fleet hold failed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE SQLSTATE 'ZX001' USING MESSAGE='Successful private acquisition rehearsal rollback';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN NULL;
 END;
 IF (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a) IS DISTINCT FROM cash_before OR (SELECT count(*) FROM airlinerra_game.airline_ledger WHERE airline_id=a)<>ledger_before OR (SELECT count(*) FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=a)<>inventory_before OR (SELECT stocked_units FROM airlinerra_game.factory_model_stock_v1 WHERE world_id=1 AND configuration_id=config)<>before_stock OR EXISTS(SELECT 1 FROM airlinerra_game.private_factory_lease_v1 WHERE airline_id=a) OR EXISTS(SELECT 1 FROM airlinerra_game.private_factory_lease_contracts_v1 WHERE airline_id=a) THEN RAISE EXCEPTION 'Rollback verification failed'; END IF;
END $test$;
select 'PASS: actual schema private order, replay, one-order limit, cash and stock reconciliation, delivery and fleet holds, rollback' as result;