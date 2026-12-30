\set ON_ERROR_STOP on
DO $$ BEGIN
 IF inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR current_database()<>'airlinerra_air001_test' THEN RAISE EXCEPTION 'Local test database required'; END IF;
 IF to_regclass('airlinerra_game.section9_aircraft_delivery_position_v1') IS NOT NULL OR to_regprocedure('airlinerra_game.section9_verified_world_instant_v1()') IS NOT NULL THEN RAISE EXCEPTION 'Expected minimal AIR001 fixture, not a full game schema'; END IF;
END $$;
\ir review-air-001-private-lease-authorization.sql
\ir review-air-001-private-lease-acquisition.sql
BEGIN;
-- All billing objects and simulated clock are removed by final rollback.
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF; END $$;
CREATE TABLE airlinerra_game.section9_aircraft_delivery_position_v1(acquisition_order_id uuid,aircraft_inventory_id uuid PRIMARY KEY,airline_id uuid,world_id smallint,anchored_game_date date,recorded_at timestamptz,inspection_reviewed_at timestamptz);
CREATE TABLE airlinerra_game.test_clock(t timestamptz NOT NULL);
INSERT INTO airlinerra_game.test_clock VALUES('2027-01-31 12:00+00');
CREATE FUNCTION airlinerra_game.section9_verified_world_instant_v1() RETURNS timestamptz LANGUAGE sql AS $$SELECT t FROM airlinerra_game.test_clock$$;
-- psql includes the exact existing billing implementation with its transaction
-- wrappers removed by the companion generated review file.
\ir review-air-001-billing-integration-body.sql
\ir review-air-001-private-lease-billing-worker.sql
CREATE TABLE airlinerra_game.section9_aircraft_current_position_v1(aircraft_inventory_id uuid PRIMARY KEY,airline_id uuid,world_id smallint,location_status text,airport_key text);
CREATE TABLE airlinerra_game.airline_flight_schedule_drafts_v1(aircraft_inventory_id uuid,airline_id uuid,status text);
CREATE TABLE airlinerra_game.section9_operated_flight_movements_v1(aircraft_inventory_id uuid,airline_id uuid,phase text,flight_occurrence_id text,actual_event_utc timestamptz);
\ir review-air-001-lease-return-clearance.sql
CREATE TABLE airlinerra_game.section9_game_maintenance_jobs_v1(job_id uuid PRIMARY KEY,aircraft_inventory_id uuid,status text NOT NULL);
CREATE TABLE airlinerra_game.section9_maintenance_relocation_trips_v1(aircraft_inventory_id uuid,status text NOT NULL);
CREATE TABLE airlinerra_game.aircraft_storage_relocation_requests_v1(aircraft_inventory_id uuid,status text NOT NULL);
CREATE TABLE airlinerra_game.aircraft_storage_sessions_v1(aircraft_inventory_id uuid,storage_ended_utc timestamptz);
CREATE TABLE airlinerra_game.cabin_refit_bookings_v1(job_id uuid,aircraft_inventory_id uuid,applied_at timestamptz);
\ir review-air-001-lease-operational-clearance.sql
\ir review-air-001-private-lease-expiration.sql
\ir review-air-001-lease-settlement-preflight.sql
\ir review-air-001-lease-return-state.sql
\ir review-air-001-lease-return-transaction.sql
DO $test$
DECLARE a record; o record; offer uuid:=gen_random_uuid(); r jsonb; oid uuid; plane uuid; result jsonb; initial_cash numeric; n bigint;
BEGIN
 SELECT * INTO STRICT a FROM airlinerra_game.airlines WHERE id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1';
 SELECT * INTO STRICT o FROM airlinerra_game.aircraft_acquisition_offers_v1 WHERE transaction_type='purchase' AND offer_status='published' LIMIT 1;
 initial_cash:=a.cash_usd;
 INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd)
 SELECT a.id,'STARTING_CAPITAL',initial_cash-coalesce(sum(amount_usd),0) FROM airlinerra_game.airline_ledger WHERE airline_id=a.id HAVING initial_cash<>coalesce(sum(amount_usd),0);
 INSERT INTO airlinerra_game.aircraft_acquisition_offers_v1(offer_id,world_id,configuration_id,offer_status,pricing_basis,transaction_type,upfront_price_usd,recurring_monthly_usd,contract_months,delivery_days)
 VALUES(offer,1,o.configuration_id,'draft','AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2','lease',266000,133000,2,7);
 INSERT INTO airlinerra_game.private_factory_lease_v1 VALUES(a.id,a.owner_player_id,now()+interval '1 hour') ON CONFLICT(airline_id) DO UPDATE SET player_id=excluded.player_id,expires_at=excluded.expires_at;
 r:=airlinerra_game.order_private_factory_lease_v1(a.owner_player_id,a.id,offer,gen_random_uuid());
 oid:=(r->>'orderId')::uuid; plane:=(r->>'aircraftInventoryId')::uuid;
 IF jsonb_array_length(airlinerra_game.run_private_factory_lease_billing_v1(10)->'results')<>0 THEN RAISE EXCEPTION 'Undelivered lease selected by worker'; END IF;
 result:=airlinerra_game.post_aircraft_lease_month_v1(a.id,oid,1);
 IF result->>'status' IS DISTINCT FROM 'delivery_not_verified' THEN RAISE EXCEPTION 'Premature billing %',result; END IF;
 -- Simulate signed delivery only inside this rolled-back fixture.
 UPDATE airlinerra_game.aircraft_acquisition_orders_v1 SET order_status='delivered_pending_inspection',delivery_due_at='2027-01-31 08:00+00' WHERE order_id=oid;
 UPDATE airlinerra_game.airline_aircraft_inventory SET fleet_status='in_service' WHERE id=plane;
 INSERT INTO airlinerra_game.section9_aircraft_delivery_position_v1 VALUES(oid,plane,a.id,1,'2027-01-31','2027-01-31 09:00+00','2027-01-31 09:00+00');
 result:=airlinerra_game.aircraft_lease_departure_coverage_v1(a.id,plane,'2027-01-31 13:00+00','2027-01-31 15:00+00');
 IF result->>'eligible' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Unpaid flight allowed'; END IF;
 result:=airlinerra_game.run_private_factory_lease_billing_v1(10)->'results'->0;
 IF result->>'status' IS DISTINCT FROM 'paid' OR result->>'coverageEndGameDate' IS DISTINCT FROM '2027-02-28' THEN RAISE EXCEPTION 'First billing failed %',result; END IF;
 result:=airlinerra_game.start_delivered_aircraft_lease_v1(a.id,plane);
 IF result->>'status' IS DISTINCT FROM 'already_paid' THEN RAISE EXCEPTION 'Replay failed'; END IF;
 result:=airlinerra_game.post_aircraft_lease_month_v1(a.id,oid,2);
 IF result->>'status' IS DISTINCT FROM 'not_due' THEN RAISE EXCEPTION 'Early charge'; END IF;
 UPDATE airlinerra_game.test_clock SET t='2027-02-28 12:00+00';
 result:=airlinerra_game.run_private_factory_lease_billing_v1(10)->'results'->0;
 IF result->>'status' IS DISTINCT FROM 'paid' OR result->>'coverageEndGameDate' IS DISTINCT FROM '2027-03-31' THEN RAISE EXCEPTION 'Second billing failed %',result; END IF;
 result:=airlinerra_game.post_aircraft_lease_month_v1(a.id,oid,3);
 IF result->>'status' IS DISTINCT FROM 'contract_term_complete' THEN RAISE EXCEPTION 'Overbilling'; END IF;
 IF (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a.id) IS DISTINCT FROM initial_cash-532000 OR (SELECT sum(amount_usd) FROM airlinerra_game.airline_ledger WHERE airline_id=a.id) IS DISTINCT FROM initial_cash-532000 THEN RAISE EXCEPTION 'Cash reconciliation failed'; END IF;
 IF jsonb_array_length(airlinerra_game.run_private_factory_lease_billing_v1(10)->'results')<>0 THEN RAISE EXCEPTION 'Completed lease selected'; END IF;
 result:=airlinerra_game.aircraft_lease_departure_coverage_v1(a.id,plane,'2027-02-28 13:00+00','2027-02-28 15:00+00');
 IF result->>'eligible' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Paid flight blocked %',result; END IF;
 result:=airlinerra_game.aircraft_lease_departure_coverage_v1(a.id,plane,'2027-03-30 22:00+00','2027-03-31 01:00+00');
 IF result->>'status' IS DISTINCT FROM 'lease_term_expired' THEN RAISE EXCEPTION 'Expired flight allowed %',result; END IF;
 IF (SELECT count(*) FROM airlinerra_game.aircraft_lease_monthly_receipts_v1 WHERE order_id=oid)<>2 THEN RAISE EXCEPTION 'Wrong receipt count'; END IF;
 RAISE NOTICE 'PASS: acquisition, verified delivery, private billing worker, replay, early charge protection, term cap, paid and expired flight coverage, cash reconciliation';
 IF jsonb_array_length(airlinerra_game.review_expired_factory_leases_v1(10)->'candidates')<>0 THEN RAISE EXCEPTION 'Premature expiration'; END IF;
 UPDATE airlinerra_game.test_clock SET t='2027-03-31 12:00+00';
 INSERT INTO airlinerra_game.section9_aircraft_current_position_v1 VALUES(plane,a.id,1,'airborne',NULL);
 result:=airlinerra_game.review_expired_factory_leases_v1(10);
 IF result#>>'{candidates,0,return_status}' IS DISTINCT FROM 'await_arrival' OR result#>>'{candidates,0,order_id}' IS DISTINCT FROM oid::text THEN RAISE EXCEPTION 'Airborne expiry failed %',result; END IF;
 UPDATE airlinerra_game.section9_aircraft_current_position_v1 SET location_status='grounded' WHERE aircraft_inventory_id=plane;
 result:=airlinerra_game.review_expired_factory_leases_v1(10);
 IF result#>>'{candidates,0,return_status}' IS DISTINCT FROM 'grounded_review_required' OR result#>>'{candidates,0,return_authorized}' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Grounded expiry failed %',result; END IF;
 DELETE FROM airlinerra_game.section9_aircraft_current_position_v1 WHERE aircraft_inventory_id=plane;
 result:=airlinerra_game.review_expired_factory_leases_v1(10);
 IF result#>>'{candidates,0,return_status}' IS DISTINCT FROM 'position_unverified' THEN RAISE EXCEPTION 'Unknown position expiry failed %',result; END IF;
 IF (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a.id) IS DISTINCT FROM initial_cash-532000 THEN RAISE EXCEPTION 'Expiry review changed cash'; END IF;
 RAISE NOTICE 'PASS: private lease expiry, airborne deferral, grounded review, unknown position and unchanged cash';

 result:=airlinerra_game.review_factory_lease_return_clearance_v1(a.id,oid);
 IF result->>'status' IS DISTINCT FROM 'ground_position_unverified' THEN RAISE EXCEPTION 'Missing position not blocked %',result; END IF;
 INSERT INTO airlinerra_game.section9_aircraft_current_position_v1 VALUES(plane,a.id,1,'airborne',NULL);
 result:=airlinerra_game.review_factory_lease_return_clearance_v1(a.id,oid);
 IF result->>'status' IS DISTINCT FROM 'ground_position_unverified' THEN RAISE EXCEPTION 'Airborne not blocked %',result; END IF;
 UPDATE airlinerra_game.section9_aircraft_current_position_v1 SET location_status='grounded',airport_key='TEST' WHERE aircraft_inventory_id=plane;
 INSERT INTO airlinerra_game.airline_flight_schedule_drafts_v1 VALUES(plane,a.id,'active');
 result:=airlinerra_game.review_factory_lease_return_clearance_v1(a.id,oid);
 IF result->>'status' IS DISTINCT FROM 'schedule_clearance_required' THEN RAISE EXCEPTION 'Active schedule not blocked %',result; END IF;
 UPDATE airlinerra_game.airline_flight_schedule_drafts_v1 SET status='cancelled' WHERE aircraft_inventory_id=plane;
 INSERT INTO airlinerra_game.section9_operated_flight_movements_v1 VALUES(plane,a.id,'departed','TEST-1','2027-03-30 10:00+00');
 result:=airlinerra_game.review_factory_lease_return_clearance_v1(a.id,oid);
 IF result->>'status' IS DISTINCT FROM 'unresolved_movement' THEN RAISE EXCEPTION 'Unresolved movement not blocked %',result; END IF;
 INSERT INTO airlinerra_game.section9_operated_flight_movements_v1 VALUES(plane,a.id,'arrived','TEST-1','2027-03-30 12:00+00');
 result:=airlinerra_game.review_factory_lease_return_clearance_v1(a.id,oid);
 IF result->>'basicClearancePassed' IS DISTINCT FROM 'true' OR result->>'cleared' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Basic clearance failed %',result; END IF;
 RAISE NOTICE 'PASS: return clearance blocks unknown position, airborne aircraft, active schedules and unresolved movements; settlement remains locked';

 INSERT INTO airlinerra_game.section9_game_maintenance_jobs_v1 VALUES(gen_random_uuid(),plane,'payment_required');
 IF airlinerra_game.review_factory_lease_settlement_v1(a.id,oid)->>'settlementReady' IS NOT DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Maintenance payment bypass'; END IF;
 UPDATE airlinerra_game.section9_game_maintenance_jobs_v1 SET status='completed' WHERE aircraft_inventory_id=plane;
 INSERT INTO airlinerra_game.section9_maintenance_relocation_trips_v1 VALUES(plane,'reserved');
 IF airlinerra_game.review_factory_lease_return_clearance_v1(a.id,oid)->>'status' IS DISTINCT FROM 'maintenance_relocation_pending' THEN RAISE EXCEPTION 'Maintenance relocation bypass'; END IF;
 UPDATE airlinerra_game.section9_maintenance_relocation_trips_v1 SET status='completed';
 INSERT INTO airlinerra_game.aircraft_storage_relocation_requests_v1 VALUES(plane,'reactivation_awaiting_review');
 IF airlinerra_game.review_factory_lease_return_clearance_v1(a.id,oid)->>'status' IS DISTINCT FROM 'storage_relocation_pending' THEN RAISE EXCEPTION 'Storage relocation bypass'; END IF;
 UPDATE airlinerra_game.aircraft_storage_relocation_requests_v1 SET status='cancelled';
 INSERT INTO airlinerra_game.aircraft_storage_sessions_v1 VALUES(plane,NULL);
 IF airlinerra_game.review_factory_lease_return_clearance_v1(a.id,oid)->>'status' IS DISTINCT FROM 'storage_session_open' THEN RAISE EXCEPTION 'Storage bypass'; END IF;
 UPDATE airlinerra_game.aircraft_storage_sessions_v1 SET storage_ended_utc=now();
 INSERT INTO airlinerra_game.cabin_refit_bookings_v1 SELECT job_id,plane,NULL FROM airlinerra_game.section9_game_maintenance_jobs_v1 WHERE aircraft_inventory_id=plane;
 IF airlinerra_game.review_factory_lease_return_clearance_v1(a.id,oid)->>'status' IS DISTINCT FROM 'cabin_refit_pending' THEN RAISE EXCEPTION 'Refit bypass'; END IF;
 UPDATE airlinerra_game.cabin_refit_bookings_v1 SET applied_at=now();
 IF airlinerra_game.review_factory_lease_return_clearance_v1(a.id,oid)->>'operationalClearancePassed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Completed activities blocked return'; END IF;
 RAISE NOTICE 'PASS: operational blockers and completed activity clearance';
 result:=airlinerra_game.review_factory_lease_settlement_v1(a.id,oid);
 IF result->>'settlementReady' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Settlement failed %',result; END IF;
 result:=airlinerra_game.review_complete_factory_lease_v1(a.id,oid);
 IF result->>'status' IS DISTINCT FROM 'lease_completed' OR result->>'upfrontRefundUsd' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'Return failed %',result; END IF;
 IF (SELECT fleet_status FROM airlinerra_game.airline_aircraft_inventory WHERE id=plane) IS DISTINCT FROM 'returned_to_lessor' OR (SELECT order_status FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE order_id=oid) IS DISTINCT FROM 'lease_completed' THEN RAISE EXCEPTION 'Terminal state missing'; END IF;
 result:=airlinerra_game.review_complete_factory_lease_v1(a.id,oid);
 IF result->>'status' IS DISTINCT FROM 'already_completed' THEN RAISE EXCEPTION 'Replay failed %',result; END IF;
 IF (SELECT cash_usd FROM airlinerra_game.airlines WHERE id=a.id) IS DISTINCT FROM initial_cash-532000 OR (SELECT sum(amount_usd) FROM airlinerra_game.airline_ledger WHERE airline_id=a.id) IS DISTINCT FROM initial_cash-532000 THEN RAISE EXCEPTION 'Return changed finances'; END IF;
 BEGIN
 UPDATE airlinerra_game.airline_aircraft_inventory SET fleet_status='in_service' WHERE id=plane;
 RAISE EXCEPTION 'Returned aircraft reactivated';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
 UPDATE airlinerra_game.aircraft_acquisition_orders_v1 SET order_status='delivered_pending_inspection' WHERE order_id=oid;
 RAISE EXCEPTION 'Completed lease reopened';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS: terminal return, replay, zero refund, unchanged cash and ledger, immutable terminal states';
END $test$;
ROLLBACK;
