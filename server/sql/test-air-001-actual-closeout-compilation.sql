\set ON_ERROR_STOP on
\set air001_keep_transaction 1
\ir test-air-001-actual-dispatch-compilation.sql
CREATE TABLE airlinerra_game.private_factory_lease_contracts_v1 (
 order_id uuid PRIMARY KEY REFERENCES airlinerra_game.aircraft_acquisition_orders_v1(order_id) ON DELETE RESTRICT,
 offer_id uuid NOT NULL, airline_id uuid NOT NULL, player_id uuid NOT NULL,
 aircraft_inventory_id uuid NOT NULL UNIQUE
);
ALTER TABLE airlinerra_game.private_factory_lease_contracts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.private_factory_lease_contracts_v1 FROM PUBLIC,anon,authenticated,service_role;
\ir review-air-001-private-lease-expiration.sql
\ir review-air-001-lease-route-closure.sql
\ir review-air-001-lease-return-clearance.sql
\ir review-air-001-lease-settlement-preflight.sql
\ir review-air-001-lease-return-state.sql
\ir review-air-001-lease-return-transaction.sql
\ir review-air-001-lease-closeout-worker.sql
DO $test$
DECLARE j jsonb; a uuid:=gen_random_uuid(); o uuid:=gen_random_uuid();
BEGIN
 j:=airlinerra_game.review_factory_lease_settlement_v1(a,o);
 IF j->>'status' IS DISTINCT FROM 'contract_unverified' THEN RAISE EXCEPTION 'Unknown settlement accepted %',j; END IF;
 j:=airlinerra_game.review_complete_factory_lease_v1(a,o);
 IF j->>'status' IS DISTINCT FROM 'airline_unverified' OR j->>'aircraftReturned' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Unknown return accepted %',j; END IF;
 BEGIN
 PERFORM airlinerra_game.review_run_factory_lease_closeout_v1(0);
 RAISE EXCEPTION 'Invalid worker limit accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 RAISE NOTICE 'PASS: actual schema closeout installation and negative entry-point checks';
END $test$;
ROLLBACK;
\echo PASS: rollback completed
