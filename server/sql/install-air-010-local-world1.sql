-- Run once on a fresh, populated clone of the hosted game schemas.
\set ON_ERROR_STOP on
DO $guard$
BEGIN
 IF current_database()<>'airlinerra_world1_local' OR current_user<>'postgres'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Local World 1 required';END IF;
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.airlines WHERE world_id=1)
 OR NOT EXISTS(SELECT 1 FROM airlinerra_game.aircraft_acquisition_offers_v1)
 OR NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_external_crew_rate_v1)
 THEN RAISE EXCEPTION 'Populated game snapshot required'; END IF;
 IF to_regclass('airlinerra_game.private_factory_lease_contracts_v1') IS NULL OR
 to_regclass('airlinerra_game.private_factory_credit_contracts_v1') IS NULL
 THEN RAISE EXCEPTION 'Fresh snapshot must contain current hosted purchase, lease and credit tables';END IF;
 IF to_regclass('airlinerra_game.world1_aircraft_registration_prefixes_v1') IS NOT NULL
 THEN RAISE EXCEPTION 'Local review already initialized; do not reinstall over player data';END IF;
END $guard$;
\ir review-air-007-general-world1-acquisition.sql
BEGIN;
\ir review-air-001-billing-integration-body.sql
\ir review-air-001-private-lease-billing-worker.sql
\ir review-air-001-private-lease-expiration.sql
\ir review-air-001-lease-route-closure.sql
\ir review-air-001-lease-return-clearance.sql
\ir review-air-001-lease-operational-clearance.sql
\ir review-air-001-lease-settlement-preflight.sql
\ir review-air-001-lease-return-state.sql
\ir review-air-001-lease-return-transaction.sql
\ir review-air-001-lease-closeout-worker.sql
\ir review-air-001-returned-aircraft-assignment-guard.sql
\ir review-air-002-private-credit-billing.sql
\ir review-air-002-private-credit-payoff.sql
COMMIT;
\ir review-air-003-used-market-cash.sql
\ir review-air-004-acquisition-transfer-planning.sql
\ir review-air-005-acquisition-multileg-planning.sql
\ir review-air-005-used-lease-billing.sql
\ir review-air-006-acquisition-ferry-engine.sql
\ir review-air-006-delivery-anchor.sql
\ir review-air-006-factory-transfer-intents.sql
\ir review-air-006-used-lease-expiry.sql
\ir review-air-007-local-world1-cycle.sql
\ir review-air-010-ferry-crew-and-certification.sql
\ir review-air-010-pending-factory-transfers.sql
\ir install-air-010-local-clock.sql
\ir open-air-008-local-world1-market.sql
-- Check live snapshot readiness, then mark the installation complete.
DO $guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.aircraft_market_control_v1 WHERE world_id=1 AND release_state='live' AND lease_enabled)
 OR NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_flight_crew_model_policy_v1)
 OR NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_trusted_execution_release_policy_v1 WHERE world_id=1 AND release_state='enabled')
 OR NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_fuel_and_settlement_release_policy_v1 WHERE world_id=1 AND release_state='enabled')
 THEN RAISE EXCEPTION 'Local market or flight engine not ready'; END IF;
END $guard$;
CREATE TABLE airlinerra_game.local_world1_installation_v1(completed_at timestamptz NOT NULL DEFAULT clock_timestamp(),version text PRIMARY KEY);
REVOKE ALL ON airlinerra_game.local_world1_installation_v1 FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO airlinerra_game.local_world1_installation_v1(version) VALUES('AIR010');
SELECT count(*) AS world1_airlines FROM airlinerra_game.airlines WHERE world_id=1;
SELECT count(*) AS local_aircraft_catalogue_configurations FROM airlinerra.aircraft_catalog_configuration_inventory;
