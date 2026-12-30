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
\ir review-air-001-lease-route-closure.sql
\ir review-air-001-lease-return-clearance.sql
DO $test$
DECLARE j jsonb; a uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); s uuid:=gen_random_uuid();
BEGIN
 j:=airlinerra_game.review_expired_lease_route_closure_v1(a,o,s);
 IF j->>'status' IS DISTINCT FROM 'contract_unverified' OR j->>'confirmed' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Unknown contract closure accepted: %',j; END IF;
 RAISE NOTICE 'PASS: actual closure rejects unknown contract';
 j:=airlinerra_game.review_factory_lease_return_clearance_v1(a,o);
 IF j->>'status' IS DISTINCT FROM 'contract_unverified' OR j->>'cleared' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Unknown contract return accepted: %',j; END IF;
 RAISE NOTICE 'PASS: actual return clearance rejects unknown contract';
END $test$;
ROLLBACK;
\echo PASS: rollback completed
