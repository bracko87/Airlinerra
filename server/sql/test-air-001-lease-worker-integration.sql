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
CREATE TABLE airlinerra_game.airline_flight_schedule_drafts_v1(id uuid PRIMARY KEY,aircraft_inventory_id uuid,airline_id uuid,world_id smallint,version int,status text,operationally_verified boolean,weekly_schedule jsonb,reference_departure_utc timestamptz,reference_arrival_utc timestamptz,origin_airport_key text,destination_airport_key text,updated_at timestamptz);
CREATE TABLE airlinerra_game.airport_reference_profiles(world_id smallint,airport_key text,timezone_iana text);
CREATE TABLE airlinerra_game.section6_airport_slot_capacity_v1(world_id smallint,airport_key text);
CREATE TABLE airlinerra_game.section6_weekly_airport_slot_reservations_v1(schedule_id uuid,airport_key text,direction text);
CREATE TABLE airlinerra_game.section9_dated_flight_occurrences_v1(id uuid PRIMARY KEY,schedule_id uuid,airline_id uuid,schedule_version int,flight_local_date date,weekly_entry int,departure_utc timestamptz,booking_status text,booked_seats int,recognized_revenue_usd numeric,source_kind text);
CREATE TABLE airlinerra_game.section9_occurrence_capacity_inventory_v1(physical_flight_id text PRIMARY KEY,airline_id uuid,schedule_id uuid,schedule_version int,departure_utc timestamptz,passengers_held int,cargo_held_tonnes numeric);
CREATE TABLE airlinerra_game.section9_operated_flight_movements_v1(flight_occurrence_id text,schedule_id uuid,phase text,aircraft_inventory_id uuid,airline_id uuid,actual_event_utc timestamptz);
CREATE TABLE airlinerra_game.section9_actual_ticket_finance_preparations_v1(physical_flight_id text);
CREATE TABLE airlinerra_game.section9_route_posted_flight_financials_v1(physical_flight_id text);
CREATE TABLE airlinerra_game.section9_passenger_reservation_batches_v1(occurrence_id uuid,seats_requested int,quoted_fare_usd numeric,reservation_status text,paid_upfront boolean,recognized_revenue_usd numeric);
CREATE TABLE airlinerra_game.section9_atomic_itinerary_holds_v1(source_allocation_key text,physical_flight_ids text[],status text,cargo_tonnes numeric);
CREATE TABLE airlinerra_game.section9_flight_cancellation_receipts_v1(occurrence_id uuid PRIMARY KEY,physical_flight_id text,airline_id uuid,cancelled_at timestamptz,reason text CONSTRAINT section9_flight_cancellation_receipts_v1_reason_check CHECK(reason IN('maximum_delay_exceeded','aircraft_at_wrong_airport')),cancelled_seats int,released_held_seats int,cancelled_holds int,foregone_ticket_quote_usd numeric);
CREATE TABLE airlinerra_game.section9_disruption_release_v1(world_id smallint,cancellation_enabled boolean);
INSERT INTO airlinerra_game.section9_disruption_release_v1 VALUES(1,true);
-- Connecting itinerary recovery is outside this focused fixture; refuse it rather than simulate success.
CREATE FUNCTION airlinerra_game.section9_automatic_disruption_ready_v1() RETURNS boolean LANGUAGE sql AS $SELECT false$;
CREATE FUNCTION airlinerra_game.section9_recover_connecting_passengers_v1(text,text,integer) RETURNS jsonb LANGUAGE sql AS $SELECT '{"recovered":false}'::jsonb$;
-- Existing production definitions are installed by the candidate, after fixture construction.
CREATE OR REPLACE FUNCTION airlinerra_game.section9_cancel_with_passenger_recovery_v1(p_occurrence uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'airlinerra_game'
AS $function$
DECLARE physical text; h record; response jsonb; n int:=0;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'PRIVATE_CONNECTION_CANCELLATION';END IF;
 IF NOT airlinerra_game.section9_automatic_disruption_ready_v1() THEN
 RETURN airlinerra_game.section9_cancel_unflown_occurrence_v1(p_occurrence,p_reason);END IF;
 PERFORM pg_advisory_xact_lock(583729,10041);
 SELECT o.schedule_id::text||':'||o.flight_local_date::text||':'||o.weekly_entry::text INTO physical FROM airlinerra_game.section9_dated_flight_occurrences_v1 o WHERE o.id=p_occurrence;
 IF physical IS NULL THEN RETURN jsonb_build_object('status','unknown_occurrence','cancelled',false);END IF;
 BEGIN
 FOR h IN SELECT source_allocation_key FROM airlinerra_game.section9_atomic_itinerary_holds_v1
 WHERE physical=ANY(physical_flight_ids) AND status='preflight_only' AND cardinality(physical_flight_ids)=2
 ORDER BY source_allocation_key
 LOOP
  response:=airlinerra_game.section9_recover_connecting_passengers_v1(h.source_allocation_key,physical,1440);
  IF response->>'recovered' IS DISTINCT FROM 'true' THEN RAISE SQLSTATE 'ZX003';END IF;
  n:=n+1;
 END LOOP;
 response:=airlinerra_game.section9_cancel_unflown_occurrence_v1(p_occurrence,p_reason);
 IF response->>'cancelled' IS DISTINCT FROM 'true' THEN RAISE SQLSTATE 'ZX003';END IF;
 EXCEPTION WHEN SQLSTATE 'ZX003' THEN
 RETURN jsonb_build_object('status','integrated_cancellation_recovery_blocked','cancelled',false,'recoveryRolledBack',true,'detail',response);
 END;
 RETURN response||jsonb_build_object('connectionsRecovered',n);
END;
$function$
;


CREATE TABLE airlinerra_game.route_closure_requests_v1(
 schedule_id uuid PRIMARY KEY REFERENCES airlinerra_game.airline_flight_schedule_drafts_v1(id),
 airline_id uuid NOT NULL REFERENCES airlinerra_game.airlines(id),
 effective_utc timestamptz NOT NULL, requested_at timestamptz NOT NULL,
 mode text NOT NULL CHECK(mode IN('immediate','notice','notice3','tomorrow')),
 closed_at timestamptz, slots_released integer CHECK(slots_released>=0)
);
CREATE TABLE airlinerra_game.route_cancellation_receipts_v1(
 request_key uuid PRIMARY KEY, airline_id uuid NOT NULL, schedule_id uuid NOT NULL,
 mode text NOT NULL, occurrence_id uuid, quoted_effective_utc timestamptz NOT NULL, result jsonb NOT NULL
);
ALTER TABLE airlinerra_game.route_closure_requests_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE airlinerra_game.route_cancellation_receipts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.route_closure_requests_v1,airlinerra_game.route_cancellation_receipts_v1 FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE airlinerra_game.section9_flight_cancellation_receipts_v1
 DROP CONSTRAINT section9_flight_cancellation_receipts_v1_reason_check,
 ADD CONSTRAINT section9_flight_cancellation_receipts_v1_reason_check CHECK(reason IN('maximum_delay_exceeded','aircraft_at_wrong_airport','player_route_cancellation','player_flight_cancellation'));
CREATE OR REPLACE FUNCTION airlinerra_game.section9_cancel_unflown_occurrence_v1(p_occurrence uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
DECLARE o record; c record; prior record; physical text; seats int; held int; gross numeric; n int; v_now timestamptz;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FLIGHT_CANCELLATION';END IF;
 IF p_reason IS NULL OR p_reason NOT IN ('maximum_delay_exceeded','aircraft_at_wrong_airport','player_route_cancellation','player_flight_cancellation') THEN RAISE EXCEPTION 'INVALID_CANCELLATION_REASON';END IF;
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_disruption_release_v1 WHERE world_id=1 AND cancellation_enabled) THEN RETURN jsonb_build_object('status','flight_cancellation_not_released','cancelled',false,'ledgerPosted',false);END IF;
 -- Serialize against signed commercial dispatch.
 PERFORM pg_advisory_xact_lock(583729,10041);
 SELECT * INTO prior FROM airlinerra_game.section9_flight_cancellation_receipts_v1 WHERE occurrence_id=p_occurrence;
 IF FOUND THEN RETURN jsonb_build_object('status','flight_cancelled','cancelled',true,'replayed',true,'ledgerPosted',false);END IF;
 SELECT * INTO o FROM airlinerra_game.section9_dated_flight_occurrences_v1 WHERE id=p_occurrence;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unknown_occurrence','cancelled',false,'ledgerPosted',false);END IF;
 physical:=o.schedule_id::text||':'||o.flight_local_date::text||':'||o.weekly_entry::text;
 -- Existing ticket writers lock capacity before occurrence.
 SELECT * INTO c FROM airlinerra_game.section9_occurrence_capacity_inventory_v1 WHERE physical_flight_id=physical FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','capacity_missing','cancelled',false,'ledgerPosted',false);END IF;
 SELECT * INTO o FROM airlinerra_game.section9_dated_flight_occurrences_v1 WHERE id=p_occurrence FOR UPDATE;
 IF o.booking_status<>'open' OR o.source_kind<>'game_verified_saleable_schedule_v1' OR c.airline_id<>o.airline_id OR c.schedule_version<>o.schedule_version OR o.recognized_revenue_usd<>0 THEN RETURN jsonb_build_object('status','flight_not_cancellable','cancelled',false,'ledgerPosted',false);END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 WHERE flight_occurrence_id=physical) OR EXISTS(SELECT 1 FROM airlinerra_game.section9_actual_ticket_finance_preparations_v1 WHERE physical_flight_id=physical) THEN RETURN jsonb_build_object('status','flight_already_operated_or_settled','cancelled',false,'ledgerPosted',false);END IF;
 -- Connecting journeys and mixed cargo require a separate atomic multi-leg
 -- cancellation transaction, not cancellation of half an itinerary.
 IF c.cargo_held_tonnes<>0 OR EXISTS(SELECT 1 FROM airlinerra_game.section9_atomic_itinerary_holds_v1 h WHERE physical=ANY(h.physical_flight_ids) AND h.status='preflight_only' AND (cardinality(h.physical_flight_ids)<>1 OR h.cargo_tonnes<>0)) THEN RETURN jsonb_build_object('status','connecting_or_cargo_recovery_required','cancelled',false,'ledgerPosted',false);END IF;
 SELECT coalesce(sum(seats_requested),0),coalesce(sum(seats_requested*quoted_fare_usd),0) INTO seats,gross FROM airlinerra_game.section9_passenger_reservation_batches_v1 WHERE occurrence_id=o.id AND reservation_status='reserved' AND NOT paid_upfront AND recognized_revenue_usd=0;
 IF seats<>o.booked_seats OR c.passengers_held<seats OR EXISTS(SELECT 1 FROM airlinerra_game.section9_passenger_reservation_batches_v1 WHERE occurrence_id=o.id AND (paid_upfront OR recognized_revenue_usd<>0)) THEN RETURN jsonb_build_object('status','reservation_reconciliation_required','cancelled',false,'ledgerPosted',false);END IF;
 v_now:=airlinerra_game.section9_verified_world_instant_v1();IF v_now IS NULL THEN RETURN jsonb_build_object('status','clock_unavailable','cancelled',false,'ledgerPosted',false);END IF;
 held:=c.passengers_held;
 UPDATE airlinerra_game.section9_passenger_reservation_batches_v1 SET reservation_status='cancelled' WHERE occurrence_id=o.id AND reservation_status IN ('reserved','unissued');
 UPDATE airlinerra_game.section9_atomic_itinerary_holds_v1 SET status='cancelled' WHERE physical=ANY(physical_flight_ids) AND status='preflight_only';
 GET DIAGNOSTICS n=ROW_COUNT;
 UPDATE airlinerra_game.section9_occurrence_capacity_inventory_v1 SET passengers_held=0 WHERE physical_flight_id=physical;
 UPDATE airlinerra_game.section9_dated_flight_occurrences_v1 SET booking_status='cancelled',booked_seats=0 WHERE id=o.id;
 INSERT INTO airlinerra_game.section9_flight_cancellation_receipts_v1 VALUES(o.id,physical,o.airline_id,v_now,p_reason,seats,held,n,gross);
 RETURN jsonb_build_object('status','flight_cancelled','cancelled',true,'replayed',false,'cancelledSeats',seats,'releasedHeldSeats',held,'cancelledHolds',n,'foregoneTicketQuoteUsd',gross,'refundUsd',0,'ledgerPosted',false,'weeklyScheduleRetained',true);
END $function$
;
CREATE OR REPLACE FUNCTION airlinerra_game.section9_guard_schedule_activation_update_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
DECLARE proof record; release_record record; clock_record record;
BEGIN
 -- Prevent direct INSERT of an active/verified schedule: every schedule
 -- must enter as a draft and only the guarded transition may activate it.
 IF TG_OP='INSERT' THEN
  IF NEW.status='draft' AND NEW.operationally_verified=false
  THEN RETURN NEW;END IF;
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_ACTIVE_SCHEDULE_INSERT_NOT_AUTHORIZED';
 END IF;
 IF OLD.status='cancelled' THEN
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_CANCELLED_CERTIFIED_DRAFT_IMMUTABLE';
 END IF;
 IF OLD.status='active' AND OLD.operationally_verified=true
 AND NEW.status='cancelled' AND NEW.operationally_verified=false
 AND current_user='postgres' AND current_setting('airlinerra.player_route_close',true)=OLD.id::text
 AND EXISTS(SELECT 1 FROM airlinerra_game.route_closure_requests_v1 c WHERE c.schedule_id=OLD.id AND c.closed_at IS NOT NULL)
 AND (to_jsonb(NEW)-'status'-'operationally_verified'-'updated_at')=(to_jsonb(OLD)-'status'-'operationally_verified'-'updated_at')
 THEN RETURN NEW;END IF;
 IF OLD.status='active' THEN
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_ACTIVE_SCHEDULE_IMMUTABLE';
 END IF;
 -- Audit preserving cancellation is a one-way, privileged state change.
 -- The original certification events retain their RESTRICT foreign key.
 IF OLD.status='draft' AND OLD.operationally_verified=false
  AND NEW.status='cancelled' AND NEW.operationally_verified=false
  AND current_user='postgres'
  AND current_setting('airlinerra.signed_draft_cancel',true) IS NOT DISTINCT FROM OLD.id::text
  AND (to_jsonb(NEW)-'status'-'updated_at')
      IS NOT DISTINCT FROM (to_jsonb(OLD)-'status'-'updated_at')
 THEN RETURN NEW;END IF;
 IF NEW.status IS NOT DISTINCT FROM OLD.status
    AND NEW.operationally_verified IS NOT DISTINCT FROM OLD.operationally_verified
 THEN RETURN NEW; END IF;
 IF OLD.status IS DISTINCT FROM 'draft'
    OR OLD.operationally_verified IS DISTINCT FROM false
    OR NEW.status IS DISTINCT FROM 'active'
    OR NEW.operationally_verified IS DISTINCT FROM true
    OR (to_jsonb(NEW)-'status'-'operationally_verified'-'updated_at')
       IS DISTINCT FROM
       (to_jsonb(OLD)-'status'-'operationally_verified'-'updated_at')
 THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_UNAUTHORIZED_SCHEDULE_STATE_CHANGE';
 END IF;
 SELECT * INTO proof
 FROM airlinerra_game.section9_schedule_activation_preparations_v1
 WHERE schedule_id=OLD.id AND schedule_version=OLD.version
    AND airline_id=OLD.airline_id AND aircraft_inventory_id=OLD.aircraft_inventory_id
 FOR SHARE;
 SELECT * INTO release_record
 FROM airlinerra_game.section9_activation_release_policy_v1
 WHERE world_id=1 FOR SHARE;
 SELECT confirmed_game_date,clock_source,last_verified_at
 INTO clock_record FROM airlinerra_game.holding_world_clock_v1
 WHERE world_id=1 FOR SHARE;
 IF (airlinerra_game.section9_aoc_flight_release_readiness_v1(
      OLD.airline_id,clock_record.confirmed_game_date)->>'authorized') IS DISTINCT FROM 'true'
 THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_AOC_NOT_VERIFIED_FOR_SCHEDULE_ACTIVATION';
 END IF;
 IF proof.fingerprint_md5 IS DISTINCT FROM
     airlinerra_game.section9_activation_evidence_fingerprint_v1(OLD.id)
 OR proof.verified_game_date IS DISTINCT FROM clock_record.confirmed_game_date
 OR proof.release_reference IS DISTINCT FROM release_record.release_reference
 OR release_record.release_state IS DISTINCT FROM 'enabled'
 OR release_record.enabled_at IS NULL OR release_record.reviewed_at IS NULL
 OR clock_record.clock_source IS DISTINCT FROM 'authoritative_game_engine'
 OR clock_record.last_verified_at IS NULL
 OR NOT EXISTS(
   SELECT 1 FROM airlinerra_game.section9_verified_game_tick_receipts_v1 r
   WHERE r.world_id=1 AND r.game_date=proof.verified_game_date
 )
 THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_SCHEDULE_ACTIVATION_NOT_PREPARED_OR_RELEASED';
 END IF;
 RETURN NEW;
END $function$
;
CREATE OR REPLACE FUNCTION airlinerra_game.section9_verified_saleable_departure_window_v1(p_schedule uuid, p_local_date date, p_weekly_entry integer, p_hour_utc timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
DECLARE
 flight record;
 weekly_item jsonb;
 expected_local timestamp;
 expected_utc timestamptz;
 valid_time boolean:=false;
BEGIN
 IF p_schedule IS NULL OR p_local_date IS NULL
 OR p_weekly_entry IS NULL OR p_weekly_entry NOT BETWEEN 1 AND 7
 OR p_hour_utc IS NULL
 THEN RETURN jsonb_build_object('withinWindow',false,'readOnly',true);END IF;
 SELECT s.weekly_schedule,s.reference_departure_utc,
  s.reference_arrival_utc,s.status,s.operationally_verified,
  tz.timezone_iana
 INTO flight
 FROM airlinerra_game.airline_flight_schedule_drafts_v1 s
 JOIN airlinerra_game.airport_reference_profiles tz
 ON tz.world_id=1 AND tz.airport_key=s.origin_airport_key
 JOIN pg_catalog.pg_timezone_names n ON n.name=tz.timezone_iana
 WHERE s.id=p_schedule AND s.world_id=1;
 IF NOT FOUND OR flight.status<>'active' OR
  flight.operationally_verified IS DISTINCT FROM true
 OR jsonb_typeof(flight.weekly_schedule) IS DISTINCT FROM 'array'
 OR jsonb_array_length(flight.weekly_schedule)<p_weekly_entry
 OR flight.reference_arrival_utc<=flight.reference_departure_utc
 OR flight.reference_arrival_utc>flight.reference_departure_utc+interval '72 hours'
 THEN RETURN jsonb_build_object('withinWindow',false,'readOnly',true);END IF;
 weekly_item:=flight.weekly_schedule->(p_weekly_entry-1);
 IF jsonb_typeof(weekly_item)<>'object'
 OR coalesce(weekly_item->>'day','') !~ '^[0-6]\ir review-air-001-lease-return-clearance.sql
\ir review-air-001-private-lease-expiration.sql
\ir review-air-001-lease-settlement-preflight.sql
\ir review-air-001-lease-return-state.sql
\ir review-air-001-lease-return-transaction.sql
DO $test$
DECLARE a record; o record; offer uuid:=gen_random_uuid(); r jsonb; oid uuid; plane uuid; result jsonb; initial_cash numeric; n bigint; sid uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid(); physical text;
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
 INSERT INTO airlinerra_game.airline_flight_schedule_drafts_v1(id,aircraft_inventory_id,airline_id,world_id,version,status,operationally_verified,weekly_schedule,reference_departure_utc,reference_arrival_utc,origin_airport_key,destination_airport_key,updated_at)
 VALUES(sid,plane,a.id,1,1,'active',true,'[{"day":2,"time":"16:00"}]','2027-03-31 16:00+00','2027-03-31 17:00+00','A','B',now());
 INSERT INTO airlinerra_game.section6_airport_slot_capacity_v1 VALUES(1,'A'),(1,'B');
 INSERT INTO airlinerra_game.section6_weekly_airport_slot_reservations_v1 VALUES(sid,'A','departure'),(sid,'B','arrival');
 physical:=sid::text||':2027-03-31:1';
 INSERT INTO airlinerra_game.section9_dated_flight_occurrences_v1 VALUES(occ,sid,a.id,1,'2027-03-31',1,'2027-03-31 16:00+00','open',10,0,'game_verified_saleable_schedule_v1');
 INSERT INTO airlinerra_game.section9_occurrence_capacity_inventory_v1 VALUES(physical,a.id,sid,1,'2027-03-31 16:00+00',10,0);
 INSERT INTO airlinerra_game.section9_passenger_reservation_batches_v1 VALUES(occ,10,79,'reserved',false,0);
 result:=airlinerra_game.review_factory_lease_return_clearance_v1(a.id,oid);
 IF result->>'status' IS DISTINCT FROM 'schedule_clearance_required' THEN RAISE EXCEPTION 'Active route not blocked %',result; END IF;
 result:=airlinerra_game.review_run_factory_lease_closeout_v1(10)->'results'->0;
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.airline_flight_schedule_drafts_v1 WHERE id=sid AND status='cancelled') OR EXISTS(SELECT 1 FROM airlinerra_game.section6_weekly_airport_slot_reservations_v1 WHERE schedule_id=sid) OR NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_passenger_reservation_batches_v1 WHERE occurrence_id=occ AND reservation_status='cancelled') THEN RAISE EXCEPTION 'Route cancellation failed %',result; END IF;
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

 OR coalesce(weekly_item->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]\ir review-air-001-lease-return-clearance.sql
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

 OR (weekly_item->>'day')::integer<>extract(isodow from p_local_date)::integer-1
 THEN RETURN jsonb_build_object('withinWindow',false,'readOnly',true);END IF;
 expected_local:=p_local_date::timestamp+(weekly_item->>'time')::time;
 expected_utc:=expected_local AT TIME ZONE flight.timezone_iana;
 valid_time:=(expected_utc AT TIME ZONE flight.timezone_iana)=expected_local
  AND NOT EXISTS(
   SELECT 1 FROM generate_series(-12,12) alt(i)
   WHERE alt.i<>0 AND ((expected_utc+make_interval(mins=>alt.i*15))
    AT TIME ZONE flight.timezone_iana)=expected_local
  );
 RETURN jsonb_build_object(
  'withinWindow',coalesce(valid_time,false)
   AND NOT EXISTS(SELECT 1 FROM airlinerra_game.route_closure_requests_v1 c WHERE c.schedule_id=p_schedule AND expected_utc>=c.effective_utc)
   AND expected_utc>p_hour_utc
   AND expected_utc<=p_hour_utc+interval '7 days',
  'departureUtc',expected_utc,
  'readOnly',true,
  'scheduleProof',true,
  'gameClockReferenceUtc',p_hour_utc);
END $function$
;
CREATE OR REPLACE FUNCTION airlinerra_game.section9_cancelled_capacity_guard_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
BEGIN
 IF (NEW.passengers_held>OLD.passengers_held OR NEW.cargo_held_tonnes>OLD.cargo_held_tonnes) AND (EXISTS(SELECT 1 FROM airlinerra_game.section9_flight_cancellation_receipts_v1 WHERE physical_flight_id=OLD.physical_flight_id)
 OR EXISTS(SELECT 1 FROM airlinerra_game.route_closure_requests_v1 c WHERE c.schedule_id=OLD.schedule_id AND OLD.departure_utc>=c.effective_utc)) THEN RAISE EXCEPTION 'SECTION9_CANCELLED_OCCURRENCE_CAPACITY_CLOSED';END IF;
 RETURN NEW;
END $function$
;

CREATE FUNCTION airlinerra_game.finalize_player_route_closure_v1(p_schedule uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE c record;s record;n int;t timestamptz;prev text;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(583729,10041);
 PERFORM pg_advisory_xact_lock(583729,10027);
 SELECT * INTO c FROM airlinerra_game.route_closure_requests_v1 WHERE schedule_id=p_schedule FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_closure_request');END IF;
 IF c.closed_at IS NOT NULL THEN RETURN jsonb_build_object('status','route_closed','slotsReleased',c.slots_released);END IF;
 t:=airlinerra_game.section9_verified_world_instant_v1();
 IF t IS NULL OR t<c.effective_utc THEN RETURN jsonb_build_object('status','closure_scheduled','effectiveUtc',c.effective_utc);END IF;
 SELECT * INTO STRICT s FROM airlinerra_game.airline_flight_schedule_drafts_v1 WHERE id=p_schedule AND airline_id=c.airline_id FOR UPDATE;
 -- Existing settlement requires an active schedule, so preserve it until financial posting is complete.
 IF EXISTS(SELECT 1 FROM airlinerra_game.section9_dated_flight_occurrences_v1 o WHERE o.schedule_id=p_schedule AND o.booking_status IN('open','closed') AND NOT EXISTS(
  SELECT 1 FROM airlinerra_game.section9_route_posted_flight_financials_v1 f WHERE f.physical_flight_id=o.schedule_id::text||':'||o.flight_local_date::text||':'||o.weekly_entry::text))
 OR EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 d WHERE d.schedule_id=p_schedule AND d.phase='departed' AND NOT EXISTS(
  SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 a WHERE a.flight_occurrence_id=d.flight_occurrence_id AND a.phase='arrived'))
 THEN RETURN jsonb_build_object('status','awaiting_final_flights','effectiveUtc',c.effective_utc);END IF;
 PERFORM 1 FROM airlinerra_game.section6_airport_slot_capacity_v1 x WHERE x.world_id=1 AND x.airport_key IN(s.origin_airport_key,s.destination_airport_key) ORDER BY x.airport_key FOR UPDATE;
 UPDATE airlinerra_game.route_closure_requests_v1 SET closed_at=t WHERE schedule_id=p_schedule;
 prev:=current_setting('airlinerra.player_route_close',true);
 PERFORM set_config('airlinerra.player_route_close',p_schedule::text,true);
 UPDATE airlinerra_game.airline_flight_schedule_drafts_v1 SET status='cancelled',operationally_verified=false,updated_at=clock_timestamp() WHERE id=p_schedule AND status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'ROUTE_CLOSE_STATE_CHANGED';END IF;
 PERFORM set_config('airlinerra.player_route_close',coalesce(prev,''),true);
 DELETE FROM airlinerra_game.section6_weekly_airport_slot_reservations_v1 WHERE schedule_id=p_schedule;
 GET DIAGNOSTICS n=ROW_COUNT;
 UPDATE airlinerra_game.route_closure_requests_v1 SET slots_released=n WHERE schedule_id=p_schedule;
 RETURN jsonb_build_object('status','route_closed','slotsReleased',n,'historyPreserved',true);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.finalize_player_route_closure_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION airlinerra_game.owned_route_cancellation_v1(p_player uuid,p_airline uuid,p_schedule uuid,p_mode text,p_occurrence uuid,p_effective timestamptz,p_quote text,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE s record; cancelled_occurrence record; prior record; c record; t timestamptz; cutoff timestamptz;
 flights jsonb; affected jsonb; q text; response jsonb; closure jsonb;n int;seats int;notice_interval interval;short_notice_seats int;foregone numeric;details jsonb;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 IF p_mode IS NULL OR p_mode NOT IN('immediate','notice','notice3','tomorrow','flight','today') THEN RAISE EXCEPTION USING ERRCODE='22023';END IF;
 IF p_request IS NOT NULL THEN
  PERFORM pg_advisory_xact_lock(583729,10041);PERFORM pg_advisory_xact_lock(583729,10027);
 END IF;
 SELECT d.* INTO s FROM airlinerra_game.airline_flight_schedule_drafts_v1 d
 JOIN airlinerra_game.airlines a ON a.id=d.airline_id AND a.owner_player_id=p_player AND a.world_id=1
 JOIN airlinerra_game.world_memberships w ON w.world_id=1 AND w.player_id=p_player AND w.state='active'
 WHERE d.id=p_schedule AND d.airline_id=p_airline AND d.world_id=1;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 IF p_request IS NOT NULL THEN
  SELECT * INTO prior FROM airlinerra_game.route_cancellation_receipts_v1 WHERE request_key=p_request;
  IF FOUND THEN
   IF prior.airline_id<>p_airline OR prior.schedule_id<>p_schedule OR prior.mode<>p_mode OR prior.occurrence_id IS DISTINCT FROM p_occurrence OR prior.quoted_effective_utc IS DISTINCT FROM p_effective THEN RAISE EXCEPTION USING ERRCODE='23505';END IF;
   RETURN prior.result||jsonb_build_object('replayed',true);
  END IF;
  PERFORM 1 FROM airlinerra_game.airline_flight_schedule_drafts_v1 WHERE id=p_schedule FOR UPDATE;
  PERFORM 1 FROM airlinerra_game.section9_occurrence_capacity_inventory_v1 x WHERE x.schedule_id=p_schedule ORDER BY x.physical_flight_id FOR UPDATE;
  PERFORM 1 FROM airlinerra_game.section9_dated_flight_occurrences_v1 x WHERE x.schedule_id=p_schedule ORDER BY x.id FOR UPDATE;
 END IF;
 SELECT * INTO c FROM airlinerra_game.route_closure_requests_v1 WHERE schedule_id=p_schedule;
 IF FOUND THEN RETURN jsonb_build_object('status',CASE WHEN c.closed_at IS NULL THEN 'closure_already_scheduled' ELSE 'route_already_closed' END,'scheduleId',p_schedule,'effectiveUtc',c.effective_utc,'confirmed',false);END IF;
 IF s.status<>'active' OR NOT s.operationally_verified THEN RETURN jsonb_build_object('status','active_route_required','confirmed',false);END IF;
 t:=airlinerra_game.section9_verified_world_instant_v1();
 IF t IS NULL THEN RETURN jsonb_build_object('status','game_clock_unavailable','confirmed',false);END IF;
 notice_interval:=CASE p_mode WHEN 'notice' THEN interval '168 hours' WHEN 'notice3' THEN interval '72 hours' WHEN 'tomorrow' THEN interval '24 hours' ELSE interval '0' END;
 cutoff:=coalesce(p_effective, date_trunc('minute',t)+notice_interval+CASE WHEN notice_interval>interval '0' THEN interval '5 minutes' ELSE interval '0' END);
 IF p_request IS NOT NULL AND (p_effective IS NULL OR p_quote IS NULL OR CASE WHEN notice_interval>interval '0' THEN cutoff<t+notice_interval OR cutoff>t+notice_interval+interval '5 minutes' ELSE cutoff<t-interval '5 minutes' OR cutoff>t END) THEN RETURN jsonb_build_object('status','preview_expired','confirmed',false);END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('occurrenceId',x.id,'departureUtc',x.departure_utc,'bookedSeats',x.booked_seats) ORDER BY x.departure_utc,x.id),'[]'::jsonb) INTO flights
 FROM airlinerra_game.section9_dated_flight_occurrences_v1 x WHERE x.schedule_id=p_schedule AND x.booking_status='open'
 AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 m WHERE m.flight_occurrence_id=x.schedule_id::text||':'||x.flight_local_date::text||':'||x.weekly_entry::text)
 AND (p_mode<>'today' OR x.flight_local_date=(t AT TIME ZONE (SELECT timezone_iana FROM airlinerra_game.airport_reference_profiles WHERE world_id=1 AND airport_key=s.origin_airport_key))::date);
 IF p_mode IN('flight','today') AND p_occurrence IS NULL THEN RETURN jsonb_build_object('status','choose_flight','scheduleId',p_schedule,'flights',flights,'confirmed',false);END IF;
 SELECT coalesce(jsonb_agg(f ORDER BY f->>'departureUtc',f->>'occurrenceId'),'[]'::jsonb),count(*)::int,coalesce(sum((f->>'bookedSeats')::int),0)::int INTO affected,n,seats
 FROM jsonb_array_elements(flights) f WHERE p_mode='immediate' OR p_mode IN('notice','notice3','tomorrow') AND (f->>'departureUtc')::timestamptz>=cutoff OR p_mode IN('flight','today') AND f->>'occurrenceId'=p_occurrence::text;
 IF p_mode IN('flight','today') AND n<>1 THEN RETURN jsonb_build_object('status','flight_not_available','confirmed',false);END IF;
 -- Do not silently drop closed-but-unflown flights, orphan capacity, prepaid tickets or cargo.
 IF p_mode IN('immediate','notice','notice3','tomorrow') AND EXISTS(SELECT 1 FROM airlinerra_game.section9_dated_flight_occurrences_v1 x WHERE x.schedule_id=p_schedule AND x.booking_status='closed' AND (p_mode='immediate' OR x.departure_utc>=cutoff) AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 m WHERE m.flight_occurrence_id=x.schedule_id::text||':'||x.flight_local_date::text||':'||x.weekly_entry::text))
 THEN RETURN jsonb_build_object('status','closed_unflown_flight_requires_recovery','confirmed',false);END IF;
 IF p_mode IN('immediate','notice','notice3','tomorrow') AND EXISTS(SELECT 1 FROM airlinerra_game.section9_occurrence_capacity_inventory_v1 x WHERE x.schedule_id=p_schedule AND (p_mode='immediate' OR x.departure_utc>=cutoff) AND (x.passengers_held>0 OR x.cargo_held_tonnes>0) AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_dated_flight_occurrences_v1 o WHERE o.schedule_id=p_schedule AND o.schedule_id::text||':'||o.flight_local_date::text||':'||o.weekly_entry::text=x.physical_flight_id))
 THEN RETURN jsonb_build_object('status','unmatched_capacity_requires_recovery','confirmed',false);END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.section9_passenger_reservation_batches_v1 b WHERE b.occurrence_id IN(SELECT (x->>'occurrenceId')::uuid FROM jsonb_array_elements(affected) x) AND (b.paid_upfront OR b.recognized_revenue_usd<>0))
 OR EXISTS(SELECT 1 FROM airlinerra_game.section9_occurrence_capacity_inventory_v1 x JOIN airlinerra_game.section9_dated_flight_occurrences_v1 o ON x.physical_flight_id=o.schedule_id::text||':'||o.flight_local_date::text||':'||o.weekly_entry::text WHERE o.id IN(SELECT (a->>'occurrenceId')::uuid FROM jsonb_array_elements(affected) a) AND x.cargo_held_tonnes<>0)
 THEN RETURN jsonb_build_object('status','paid_or_cargo_recovery_required','confirmed',false);END IF;
 SELECT coalesce(jsonb_agg(a||jsonb_build_object('within48Hours',(a->>'departureUtc')::timestamptz<t+interval '48 hours','unpaidTicketValueUsd',x.fare) ORDER BY a->>'departureUtc',a->>'occurrenceId'),'[]'::jsonb),
 coalesce(sum(CASE WHEN (a->>'departureUtc')::timestamptz<t+interval '48 hours' THEN (a->>'bookedSeats')::int ELSE 0 END),0)::int,coalesce(sum(x.fare),0)
 INTO details,short_notice_seats,foregone
 FROM jsonb_array_elements(affected) a CROSS JOIN LATERAL (SELECT coalesce(sum(b.seats_requested*b.quoted_fare_usd),0) AS fare FROM airlinerra_game.section9_passenger_reservation_batches_v1 b WHERE b.occurrence_id=(a->>'occurrenceId')::uuid AND b.reservation_status='reserved' AND NOT b.paid_upfront AND b.recognized_revenue_usd=0) x;
 q:=md5(jsonb_build_array(p_schedule,s.version,p_mode,p_occurrence,extract(epoch from cutoff),affected,foregone,short_notice_seats)::text);
 IF p_request IS NULL THEN RETURN jsonb_build_object('status','cancellation_preview','scheduleId',p_schedule,'mode',p_mode,'effectiveUtc',cutoff,'quote',q,'affectedFlights',n,'affectedSeats',seats,'shortNoticeSeats',short_notice_seats,'foregoneTicketQuoteUsd',foregone,'affectedDepartures',details,'refundUsd',0,'compensationUsd',NULL,'totalCancellationCostUsd',NULL,'historyPreserved',true,'confirmed',false,'flights',flights);END IF;
 IF q IS DISTINCT FROM p_quote THEN RETURN jsonb_build_object('status','preview_changed','confirmed',false);END IF;
 BEGIN
 FOR cancelled_occurrence IN SELECT (x->>'occurrenceId')::uuid AS id FROM jsonb_array_elements(affected) x LOOP
  response:=airlinerra_game.section9_cancel_with_passenger_recovery_v1(cancelled_occurrence.id,CASE WHEN p_mode IN('flight','today') THEN 'player_flight_cancellation' ELSE 'player_route_cancellation' END);
  IF response->>'cancelled' IS DISTINCT FROM 'true' THEN RAISE SQLSTATE 'ZX004';END IF;
 END LOOP;
 IF p_mode IN('immediate','notice','notice3','tomorrow') THEN
  INSERT INTO airlinerra_game.route_closure_requests_v1(schedule_id,airline_id,effective_utc,mode,requested_at) VALUES(p_schedule,p_airline,CASE WHEN p_mode='immediate' THEN t ELSE cutoff END,p_mode,t);
  closure:=airlinerra_game.finalize_player_route_closure_v1(p_schedule);
 ELSE closure:=jsonb_build_object('status','flight_cancelled');END IF;
 EXCEPTION WHEN SQLSTATE 'ZX004' THEN RETURN jsonb_build_object('status','passenger_recovery_blocked','confirmed',false,'detail',response);END;
 response:=closure||jsonb_build_object('confirmed',true,'scheduleId',p_schedule,'mode',p_mode,'effectiveUtc',CASE WHEN p_mode='immediate' THEN t ELSE cutoff END,'cancelledFlights',n,'affectedSeats',seats,'refundUsd',0,'historyPreserved',true);
 INSERT INTO airlinerra_game.route_cancellation_receipts_v1 VALUES(p_request,p_airline,p_schedule,p_mode,p_occurrence,p_effective,response);
 RETURN response;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.owned_route_cancellation_v1(uuid,uuid,uuid,text,uuid,timestamptz,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION airlinerra_game.process_player_route_closures_v1() RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE c record;n int:=0;r jsonb;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 FOR c IN SELECT schedule_id FROM airlinerra_game.route_closure_requests_v1 WHERE closed_at IS NULL AND effective_utc<=airlinerra_game.section9_verified_world_instant_v1() ORDER BY schedule_id LOOP
  r:=airlinerra_game.finalize_player_route_closure_v1(c.schedule_id);
  IF r->>'status'='route_closed' THEN n:=n+1;END IF;
 END LOOP;RETURN n;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.process_player_route_closures_v1() FROM PUBLIC,anon,authenticated,service_role;
-- Local test runner invokes process_player_route_closures_v1(); production cron not installed.

CREATE TRIGGER fixture_schedule_guard BEFORE UPDATE ON airlinerra_game.airline_flight_schedule_drafts_v1 FOR EACH ROW EXECUTE FUNCTION airlinerra_game.section9_guard_schedule_activation_update_v1();
\ir review-air-001-lease-route-closure.sql
\ir review-air-001-lease-closeout-worker.sql
\ir review-air-001-lease-return-clearance.sql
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
