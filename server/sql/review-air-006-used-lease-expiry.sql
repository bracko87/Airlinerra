-- AIR-006 used lease closeout review, based on the verified factory
-- return/settlement/route cancellation functions. No production release.
BEGIN;
-- Local review only. Not a production migration.
DO $$ BEGIN
 IF current_database() NOT IN ('airlinerra_air003_test','airlinerra_world1_local') OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
 RAISE EXCEPTION 'LOCAL_TEST_DATABASE_REQUIRED'; END IF;
END $$;
ALTER TABLE airlinerra_game.aircraft_acquisition_orders_v1
 DROP CONSTRAINT IF EXISTS aircraft_acquisition_orders_v1_order_status_check,
 ADD CONSTRAINT aircraft_acquisition_orders_v1_order_status_check CHECK
 (order_status IN ('awaiting_delivery','delivered_pending_inspection','cancelled_with_refund','lease_completed'));
ALTER TABLE airlinerra_game.airline_aircraft_inventory
 DROP CONSTRAINT IF EXISTS airline_aircraft_inventory_fleet_status_check,
 ADD CONSTRAINT airline_aircraft_inventory_fleet_status_check CHECK
 (fleet_status IN ('in_service','maintenance','stored','retired','returned_to_lessor'));
CREATE OR REPLACE FUNCTION airlinerra_game.guard_completed_factory_lease_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 IF OLD.order_status='lease_completed' THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='COMPLETED_LEASE_IMMUTABLE';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF NEW.order_status='lease_completed' AND (OLD.transaction_type IS DISTINCT FROM 'lease' OR NEW.transaction_type IS DISTINCT FROM 'lease') THEN
  RAISE EXCEPTION 'LEASE_COMPLETION_REQUIRES_LEASE';
 END IF;
 RETURN NEW;
END $fn$;
CREATE OR REPLACE TRIGGER guard_completed_factory_lease BEFORE UPDATE OR DELETE
 ON airlinerra_game.aircraft_acquisition_orders_v1 FOR EACH ROW
 EXECUTE FUNCTION airlinerra_game.guard_completed_factory_lease_v1();
CREATE OR REPLACE FUNCTION airlinerra_game.guard_returned_factory_aircraft_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 IF OLD.fleet_status='returned_to_lessor' THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='RETURNED_AIRCRAFT_IMMUTABLE';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF NEW.fleet_status='returned_to_lessor' AND (OLD.ownership_type IS DISTINCT FROM 'leased' OR NEW.ownership_type IS DISTINCT FROM 'leased') THEN
  RAISE EXCEPTION 'AIRCRAFT_RETURN_REQUIRES_LEASE';
 END IF;
 RETURN NEW;
END $fn$;
CREATE OR REPLACE TRIGGER guard_returned_factory_aircraft BEFORE UPDATE OR DELETE
 ON airlinerra_game.airline_aircraft_inventory FOR EACH ROW
 EXECUTE FUNCTION airlinerra_game.guard_returned_factory_aircraft_v1();
REVOKE ALL ON FUNCTION airlinerra_game.guard_completed_factory_lease_v1() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION airlinerra_game.guard_returned_factory_aircraft_v1() FROM PUBLIC,anon,authenticated,service_role;


CREATE VIEW airlinerra_game.verified_used_lease_contracts_v1 WITH (security_invoker=true) AS
 SELECT o.order_id,o.offer_id,o.airline_id,o.player_id,o.aircraft_inventory_id
 FROM airlinerra_game.aircraft_acquisition_orders_v1 o
 JOIN airlinerra_game.used_aircraft_lease_first_rent_v1 p ON p.order_id=o.order_id AND p.airline_id=o.airline_id
 JOIN airlinerra_game.used_aircraft_auction_bids_v1 b ON b.bid_id=p.bid_id AND b.airline_id=o.airline_id AND b.player_id=o.player_id AND b.request_id=o.request_id
 JOIN airlinerra_game.used_aircraft_auction_lots_v1 l ON l.listing_id=b.listing_id AND l.winning_bid_id=b.bid_id AND l.awarded_inventory_id=o.aircraft_inventory_id AND l.awarded_airline_id=o.airline_id
 JOIN airlinerra_game.aircraft_acquisition_offers_v1 f ON f.offer_id=o.offer_id AND f.world_id=o.world_id AND f.transaction_type='lease' AND f.pricing_basis='USED_AUCTION_SETTLED_GAME_PRICE_V1'
 WHERE o.transaction_type='lease' AND b.hold_status='settled' AND l.status='awarded' AND l.offering_type='lease'
 AND p.first_rent_usd=o.recurring_monthly_usd AND p.upfront_usd=o.paid_upfront_usd;
REVOKE ALL ON airlinerra_game.verified_used_lease_contracts_v1 FROM PUBLIC,anon,authenticated,service_role;

-- Local review candidate: operational clearance only, not a custody transfer.
CREATE OR REPLACE FUNCTION airlinerra_game.review_used_lease_return_clearance_v1(p_airline uuid,p_order uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE o record; p record; now_utc timestamptz; expiry date;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 SELECT a.* INTO o FROM airlinerra_game.aircraft_acquisition_orders_v1 a
 JOIN airlinerra_game.verified_used_lease_contracts_v1 c ON c.order_id=a.order_id AND c.airline_id=a.airline_id AND c.aircraft_inventory_id=a.aircraft_inventory_id AND c.offer_id=a.offer_id AND c.player_id=a.player_id
 WHERE a.order_id=p_order AND a.airline_id=p_airline AND a.world_id=1 AND a.transaction_type='lease' AND a.order_status='delivered_pending_inspection';
 IF NOT FOUND THEN RETURN jsonb_build_object('status','contract_unverified','cleared',false); END IF;
 now_utc:=airlinerra_game.section9_verified_world_instant_v1();
 SELECT airlinerra_game.aircraft_lease_anniversary_v1(d.anchored_game_date,o.contract_months::integer) INTO expiry FROM airlinerra_game.section9_aircraft_delivery_position_v1 d WHERE d.acquisition_order_id=p_order AND d.airline_id=p_airline AND d.aircraft_inventory_id=o.aircraft_inventory_id AND d.world_id=1;
 IF now_utc IS NULL OR NOT isfinite(now_utc) OR expiry IS NULL OR expiry>(now_utc AT TIME ZONE 'Europe/Berlin')::date THEN RETURN jsonb_build_object('status','expiry_unverified','cleared',false); END IF;
 SELECT * INTO p FROM airlinerra_game.section9_aircraft_current_position_v1 WHERE aircraft_inventory_id=o.aircraft_inventory_id AND airline_id=p_airline AND world_id=1;
 IF NOT FOUND OR p.location_status IS DISTINCT FROM 'grounded' OR p.airport_key IS NULL THEN RETURN jsonb_build_object('status','ground_position_unverified','cleared',false); END IF;
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 m WHERE m.engine_event_id=p.last_engine_event_id AND m.aircraft_inventory_id=o.aircraft_inventory_id AND m.airline_id=p_airline AND m.phase='arrived' AND m.destination_airport_key=p.airport_key AND m.actual_event_utc=p.last_event_utc) THEN RETURN jsonb_build_object('status','ground_movement_unverified','cleared',false);END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.airline_flight_schedule_drafts_v1 s WHERE s.aircraft_inventory_id=o.aircraft_inventory_id AND s.airline_id=p_airline AND s.status IS DISTINCT FROM 'cancelled') THEN RETURN jsonb_build_object('status','schedule_clearance_required','cleared',false); END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 d WHERE d.aircraft_inventory_id=o.aircraft_inventory_id AND d.airline_id=p_airline AND d.phase='departed' AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 a WHERE a.aircraft_inventory_id=d.aircraft_inventory_id AND a.airline_id=d.airline_id AND a.flight_occurrence_id=d.flight_occurrence_id AND a.phase='arrived' AND a.actual_event_utc>=d.actual_event_utc)) THEN RETURN jsonb_build_object('status','unresolved_movement','cleared',false); END IF;
 RETURN jsonb_build_object('status','basic_clearance_passed','cleared',false,'basicClearancePassed',true,'settlementVerificationRequired',true,'aircraftReturned',false,'ledgerPosted',false);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.review_used_lease_return_clearance_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;



-- Local review candidate; install after base return clearance.
ALTER FUNCTION airlinerra_game.review_used_lease_return_clearance_v1(uuid,uuid) RENAME TO review_used_lease_basic_clearance_v1;
CREATE FUNCTION airlinerra_game.review_used_lease_return_clearance_v1(p_airline uuid,p_order uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE r jsonb; plane uuid; blocker text;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 r:=airlinerra_game.review_used_lease_basic_clearance_v1(p_airline,p_order);
 IF r->>'basicClearancePassed' IS DISTINCT FROM 'true' THEN RETURN r; END IF;
 SELECT aircraft_inventory_id INTO STRICT plane FROM airlinerra_game.verified_used_lease_contracts_v1 WHERE order_id=p_order AND airline_id=p_airline;
 IF EXISTS(SELECT 1 FROM airlinerra_game.section9_game_maintenance_jobs_v1 WHERE aircraft_inventory_id=plane AND status NOT IN ('completed','cancelled')) THEN blocker:='maintenance_pending';
 ELSIF EXISTS(SELECT 1 FROM airlinerra_game.section9_maintenance_relocation_trips_v1 WHERE aircraft_inventory_id=plane AND status NOT IN ('completed','cancelled')) THEN blocker:='maintenance_relocation_pending';
 ELSIF EXISTS(SELECT 1 FROM airlinerra_game.aircraft_storage_relocation_requests_v1 WHERE aircraft_inventory_id=plane AND status NOT IN ('completed','cancelled')) THEN blocker:='storage_relocation_pending';
 ELSIF EXISTS(SELECT 1 FROM airlinerra_game.aircraft_storage_sessions_v1 WHERE aircraft_inventory_id=plane AND storage_ended_utc IS NULL) THEN blocker:='storage_session_open';
 ELSIF EXISTS(SELECT 1 FROM airlinerra_game.cabin_refit_bookings_v1 b LEFT JOIN airlinerra_game.section9_game_maintenance_jobs_v1 j ON j.job_id=b.job_id AND j.aircraft_inventory_id=b.aircraft_inventory_id WHERE b.aircraft_inventory_id=plane AND (j.job_id IS NULL OR (j.status IS DISTINCT FROM 'cancelled' AND (j.status IS DISTINCT FROM 'completed' OR b.applied_at IS NULL)))) THEN blocker:='cabin_refit_pending';
 END IF;
 IF blocker IS NOT NULL THEN RETURN jsonb_build_object('status',blocker,'cleared',false,'basicClearancePassed',false,'aircraftReturned',false); END IF;
 RETURN r||jsonb_build_object('operationalClearancePassed',true);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.review_used_lease_return_clearance_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;



-- Review candidate only: no custody transfer or financial writes.
-- Approved rule: upfront leasing payment is non-refundable.
CREATE OR REPLACE FUNCTION airlinerra_game.review_used_lease_settlement_v1(p_airline uuid,p_order uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE o record; clearance jsonb; paid_count bigint; anchor date; cash numeric; ledger_total numeric;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 clearance:=airlinerra_game.review_used_lease_return_clearance_v1(p_airline,p_order);
 IF clearance->>'basicClearancePassed' IS DISTINCT FROM 'true' THEN RETURN clearance; END IF;
 SELECT a.* INTO o FROM airlinerra_game.aircraft_acquisition_orders_v1 a
 JOIN airlinerra_game.verified_used_lease_contracts_v1 c ON c.order_id=a.order_id AND c.airline_id=a.airline_id AND c.aircraft_inventory_id=a.aircraft_inventory_id AND c.offer_id=a.offer_id AND c.player_id=a.player_id
 WHERE a.order_id=p_order AND a.airline_id=p_airline AND a.world_id=1 AND a.transaction_type='lease' AND a.order_status='delivered_pending_inspection';
 IF NOT FOUND THEN RETURN jsonb_build_object('status','contract_unverified','settlementReady',false); END IF;
 IF o.contract_months IS NULL OR o.contract_months NOT BETWEEN 1 AND 240 OR o.paid_upfront_usd IS NULL OR o.paid_upfront_usd<0 OR o.recurring_monthly_usd IS NULL OR o.recurring_monthly_usd<=0 THEN
 RETURN jsonb_build_object('status','invalid_contract_terms','settlementReady',false); END IF;
 SELECT count(*) INTO paid_count FROM airlinerra_game.aircraft_lease_monthly_receipts_v1 r
 WHERE r.order_id=p_order AND r.airline_id=p_airline AND r.aircraft_inventory_id=o.aircraft_inventory_id;
 SELECT d.anchored_game_date INTO anchor FROM airlinerra_game.section9_aircraft_delivery_position_v1 d
 WHERE d.acquisition_order_id=p_order AND d.airline_id=p_airline AND d.aircraft_inventory_id=o.aircraft_inventory_id AND d.world_id=1;
 IF anchor IS NULL THEN RETURN jsonb_build_object('status','delivery_not_verified','settlementReady',false); END IF;
 IF paid_count<>o.contract_months OR EXISTS (
 SELECT 1 FROM airlinerra_game.aircraft_lease_monthly_receipts_v1 r
 WHERE r.order_id=p_order AND (
 r.airline_id IS DISTINCT FROM p_airline OR r.aircraft_inventory_id IS DISTINCT FROM o.aircraft_inventory_id
 OR r.month_number NOT BETWEEN 1 AND o.contract_months
 OR r.amount_usd IS DISTINCT FROM o.recurring_monthly_usd
 OR r.due_game_date IS DISTINCT FROM airlinerra_game.aircraft_lease_anniversary_v1(anchor,r.month_number-1)
 OR r.coverage_end_game_date IS DISTINCT FROM airlinerra_game.aircraft_lease_anniversary_v1(anchor,r.month_number)
 OR NOT EXISTS(SELECT 1 FROM airlinerra_game.airline_ledger l WHERE l.id=r.ledger_id AND l.airline_id=p_airline AND l.entry_kind='AIRCRAFT_LEASE' AND l.amount_usd=-r.amount_usd)
 )) THEN RETURN jsonb_build_object('status','monthly_receipts_unreconciled','settlementReady',false,'paidReceiptCount',paid_count,'contractMonths',o.contract_months); END IF;
 SELECT a.cash_usd INTO cash FROM airlinerra_game.airlines a WHERE a.id=p_airline AND a.world_id=1;
 SELECT coalesce(sum(l.amount_usd),0) INTO ledger_total FROM airlinerra_game.airline_ledger l WHERE l.airline_id=p_airline;
 IF cash IS NULL OR cash IS DISTINCT FROM ledger_total THEN RETURN jsonb_build_object('status','cash_ledger_unreconciled','settlementReady',false); END IF;
 RETURN jsonb_build_object('status','monthly_settlement_verified','settlementReady',true,
 'paidReceiptCount',paid_count,'contractMonths',o.contract_months,
 'upfrontRefundUsd',0,'aircraftReturned',false,'ledgerPosted',false);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.review_used_lease_settlement_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;



-- Local review candidate. Not scheduled or released.
-- Terminal status transition only; external custody and operational
-- dependency integration must pass before any production release.
CREATE OR REPLACE FUNCTION airlinerra_game.review_complete_used_lease_v1(p_airline uuid,p_order uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE o record; i record; result jsonb;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' OR current_database() NOT IN ('airlinerra_air003_test','airlinerra_world1_local')
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 IF p_airline IS NULL OR p_order IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(583729,10041);
 PERFORM pg_advisory_xact_lock(583729,10027);
 PERFORM 1 FROM airlinerra_game.airlines WHERE id=p_airline AND world_id=1 FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','airline_unverified','aircraftReturned',false); END IF;
 SELECT a.* INTO o FROM airlinerra_game.aircraft_acquisition_orders_v1 a
 JOIN airlinerra_game.verified_used_lease_contracts_v1 c ON c.order_id=a.order_id AND c.airline_id=a.airline_id AND c.aircraft_inventory_id=a.aircraft_inventory_id AND c.offer_id=a.offer_id AND c.player_id=a.player_id
 WHERE a.order_id=p_order AND a.airline_id=p_airline AND a.world_id=1 AND a.transaction_type='lease' FOR UPDATE OF a;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','contract_unverified','aircraftReturned',false); END IF;
 SELECT * INTO i FROM airlinerra_game.airline_aircraft_inventory WHERE id=o.aircraft_inventory_id AND airline_id=p_airline FOR UPDATE;
 IF NOT FOUND OR i.ownership_type IS DISTINCT FROM 'leased' THEN RETURN jsonb_build_object('status','aircraft_unverified','aircraftReturned',false); END IF;
 IF o.order_status='lease_completed' AND i.fleet_status='returned_to_lessor' THEN
 RETURN jsonb_build_object('status','already_completed','aircraftReturned',true,'replayed',true,'upfrontRefundUsd',0,'ledgerPosted',false); END IF;
 IF o.order_status IS DISTINCT FROM 'delivered_pending_inspection' OR i.fleet_status IS DISTINCT FROM 'in_service' THEN
 RETURN jsonb_build_object('status','aircraft_state_requires_review','aircraftReturned',false); END IF;
 result:=airlinerra_game.review_used_lease_settlement_v1(p_airline,p_order);
 IF result->>'settlementReady' IS DISTINCT FROM 'true' THEN RETURN result; END IF;
 UPDATE airlinerra_game.airline_aircraft_inventory SET fleet_status='returned_to_lessor' WHERE id=i.id AND airline_id=p_airline AND fleet_status='in_service';
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_RETURN_STATE_CHANGED'; END IF;
 UPDATE airlinerra_game.aircraft_acquisition_orders_v1 SET order_status='lease_completed' WHERE order_id=p_order AND airline_id=p_airline AND order_status='delivered_pending_inspection';
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_ORDER_STATE_CHANGED'; END IF;
 RETURN jsonb_build_object('status','lease_completed','aircraftReturned',true,'replayed',false,'upfrontRefundUsd',0,'ledgerPosted',false);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.review_complete_used_lease_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;



-- Review candidate only. Requires existing route cancellation and lease coverage guards.
CREATE OR REPLACE FUNCTION airlinerra_game.review_expired_used_lease_route_closure_v1(p_airline uuid,p_order uuid,p_schedule uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE o record; s record; c record; t timestamptz; expiry date; q jsonb; r jsonb;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(583729,10041);
 PERFORM pg_advisory_xact_lock(583729,10027);
 SELECT a.* INTO o FROM airlinerra_game.aircraft_acquisition_orders_v1 a
 JOIN airlinerra_game.verified_used_lease_contracts_v1 lease_provenance ON lease_provenance.order_id=a.order_id AND lease_provenance.airline_id=a.airline_id AND lease_provenance.aircraft_inventory_id=a.aircraft_inventory_id AND lease_provenance.offer_id=a.offer_id AND lease_provenance.player_id=a.player_id
 WHERE a.order_id=p_order AND a.airline_id=p_airline AND a.world_id=1 AND a.transaction_type='lease' AND a.order_status='delivered_pending_inspection';
 IF NOT FOUND THEN RETURN jsonb_build_object('status','contract_unverified','confirmed',false); END IF;
 t:=airlinerra_game.section9_verified_world_instant_v1();
 SELECT airlinerra_game.aircraft_lease_anniversary_v1(d.anchored_game_date,o.contract_months::integer) INTO expiry FROM airlinerra_game.section9_aircraft_delivery_position_v1 d WHERE d.acquisition_order_id=p_order AND d.airline_id=p_airline AND d.aircraft_inventory_id=o.aircraft_inventory_id AND d.world_id=1;
 IF t IS NULL OR NOT isfinite(t) OR expiry IS NULL OR expiry>(t AT TIME ZONE 'Europe/Berlin')::date THEN RETURN jsonb_build_object('status','expiry_unverified','confirmed',false); END IF;
 SELECT * INTO s FROM airlinerra_game.airline_flight_schedule_drafts_v1 WHERE id=p_schedule AND airline_id=p_airline AND aircraft_inventory_id=o.aircraft_inventory_id AND world_id=1 FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','schedule_unverified','confirmed',false); END IF;
 IF s.status='cancelled' THEN RETURN jsonb_build_object('status','route_already_closed','confirmed',true); END IF;
 IF s.status IS DISTINCT FROM 'active' OR s.operationally_verified IS DISTINCT FROM true THEN RETURN jsonb_build_object('status','draft_clearance_required','confirmed',false); END IF;
 SELECT * INTO c FROM airlinerra_game.route_closure_requests_v1 WHERE schedule_id=p_schedule;
 IF FOUND THEN
  IF c.airline_id IS DISTINCT FROM p_airline THEN RAISE EXCEPTION 'CLOSURE_OWNER_MISMATCH'; END IF;
  RETURN airlinerra_game.finalize_player_route_closure_v1(p_schedule);
 END IF;
 q:=airlinerra_game.owned_route_cancellation_v1(o.player_id,p_airline,p_schedule,'immediate',NULL,t,NULL,NULL);
 IF q->>'status' IS DISTINCT FROM 'cancellation_preview' THEN RETURN q; END IF;
 r:=airlinerra_game.owned_route_cancellation_v1(o.player_id,p_airline,p_schedule,'immediate',NULL,t,q->>'quote',gen_random_uuid());
 RETURN r;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.review_expired_used_lease_route_closure_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;



-- REVIEW ONLY: read-only contract closeout candidates. No refund, fleet
-- mutation, schedule cancellation, or release. Only approved factory orders.

CREATE TABLE IF NOT EXISTS airlinerra_game.used_lease_expiry_retry_v1 (
 order_id uuid PRIMARY KEY REFERENCES airlinerra_game.aircraft_acquisition_orders_v1(order_id) ON DELETE CASCADE,
 last_attempt_at timestamptz NOT NULL
);
ALTER TABLE airlinerra_game.used_lease_expiry_retry_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.used_lease_expiry_retry_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION airlinerra_game.review_expired_used_leases_v1(p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE game_day date; result jsonb;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION USING ERRCODE='22023';END IF;
 game_day:=(airlinerra_game.section9_verified_world_instant_v1() AT TIME ZONE 'Europe/Berlin')::date;
 IF game_day IS NULL THEN RAISE EXCEPTION 'LEASE_CLOCK_UNVERIFIED';END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.last_attempt_at NULLS FIRST,c.expiry,c.order_id),'[]'::jsonb) INTO result
 FROM (
 SELECT o.order_id,o.airline_id,o.aircraft_inventory_id,q.last_attempt_at,
 airlinerra_game.aircraft_lease_anniversary_v1(d.anchored_game_date,o.contract_months::integer) AS expiry,
 i.fleet_status,
 CASE WHEN p.location_status='grounded' THEN 'grounded_review_required'
 WHEN p.location_status IN ('in_flight','airborne') THEN 'await_arrival'
 ELSE 'position_unverified' END AS return_status,
 coalesce(r.paid_months,0) AS paid_months,o.contract_months,
 false AS refund_authorized,false AS return_authorized
 FROM airlinerra_game.aircraft_acquisition_orders_v1 o
 JOIN airlinerra_game.verified_used_lease_contracts_v1 provenance
 ON provenance.order_id=o.order_id AND provenance.offer_id=o.offer_id AND provenance.airline_id=o.airline_id
 AND provenance.player_id=o.player_id AND provenance.aircraft_inventory_id=o.aircraft_inventory_id
 JOIN airlinerra_game.aircraft_acquisition_offers_v1 offer
 ON offer.offer_id=o.offer_id AND offer.world_id=o.world_id
 AND offer.configuration_id=o.configuration_id AND offer.transaction_type=o.transaction_type
 AND (offer.offer_status IN ('published','retired') OR (offer.offer_status='draft' AND EXISTS (
 SELECT 1 FROM airlinerra_game.verified_used_lease_contracts_v1 c
 WHERE c.order_id=o.order_id AND c.offer_id=o.offer_id AND c.airline_id=o.airline_id
 AND c.player_id=o.player_id AND c.aircraft_inventory_id=o.aircraft_inventory_id
 )))
 AND offer.pricing_basis='USED_AUCTION_SETTLED_GAME_PRICE_V1'
 JOIN airlinerra_game.airline_aircraft_inventory i ON i.id=o.aircraft_inventory_id AND i.airline_id=o.airline_id
 JOIN airlinerra_game.section9_aircraft_delivery_position_v1 d ON d.acquisition_order_id=o.order_id AND d.aircraft_inventory_id=i.id AND d.airline_id=o.airline_id AND d.world_id=o.world_id
 LEFT JOIN airlinerra_game.section9_aircraft_current_position_v1 p ON p.aircraft_inventory_id=i.id AND p.airline_id=o.airline_id AND p.world_id=o.world_id
 LEFT JOIN airlinerra_game.used_lease_expiry_retry_v1 q ON q.order_id=o.order_id
 LEFT JOIN LATERAL (SELECT count(*)::integer AS paid_months FROM airlinerra_game.aircraft_lease_monthly_receipts_v1 x WHERE x.order_id=o.order_id AND x.airline_id=o.airline_id AND x.aircraft_inventory_id=i.id) r ON true
 WHERE o.world_id=1 AND o.transaction_type='lease' AND o.order_status='delivered_pending_inspection'
 AND i.ownership_type='leased' AND i.fleet_status IN ('in_service','maintenance')
 AND o.contract_months BETWEEN 1 AND 240 AND d.anchored_game_date IS NOT NULL
 AND airlinerra_game.aircraft_lease_anniversary_v1(d.anchored_game_date,o.contract_months::integer)<=game_day
 ORDER BY q.last_attempt_at NULLS FIRST,expiry,o.order_id LIMIT p_limit
 ) c;
 RETURN jsonb_build_object('status','expired_used_lease_review','gameDate',game_day,'candidates',result,'ledgerPosted',false,'aircraftReturned',false);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.review_expired_used_leases_v1(integer) FROM PUBLIC,anon,authenticated,service_role;




-- Local review only. No cron installation or release.
CREATE TABLE IF NOT EXISTS airlinerra_game.used_lease_route_retry_v1 (
 order_id uuid NOT NULL REFERENCES airlinerra_game.aircraft_acquisition_orders_v1(order_id) ON DELETE CASCADE,
 schedule_id uuid NOT NULL REFERENCES airlinerra_game.airline_flight_schedule_drafts_v1(id) ON DELETE CASCADE,
 last_attempt_at timestamptz NOT NULL,
 PRIMARY KEY(order_id,schedule_id)
);
ALTER TABLE airlinerra_game.used_lease_route_retry_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.used_lease_route_retry_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION airlinerra_game.review_run_used_lease_closeout_v1(p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE candidates jsonb; c jsonb; s record; r jsonb; results jsonb:='[]'::jsonb; a uuid; o uuid; plane uuid;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' OR current_database() NOT IN ('airlinerra_air003_test','airlinerra_world1_local')
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION USING ERRCODE='22023'; END IF;
 IF NOT pg_try_advisory_xact_lock(583729,10042) THEN RETURN jsonb_build_object('status','worker_busy','results',results); END IF;
 candidates:=airlinerra_game.review_expired_used_leases_v1(p_limit);
 FOR c IN SELECT value FROM jsonb_array_elements(candidates->'candidates') LOOP
 a:=(c->>'airline_id')::uuid; o:=(c->>'order_id')::uuid; plane:=(c->>'aircraft_inventory_id')::uuid;
 INSERT INTO airlinerra_game.used_lease_expiry_retry_v1(order_id,last_attempt_at) VALUES(o,clock_timestamp())
 ON CONFLICT(order_id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at;
 IF c->>'return_status' IS DISTINCT FROM 'grounded_review_required' THEN
 results:=results||jsonb_build_array(jsonb_build_object('orderId',o,'status',c->>'return_status')); CONTINUE; END IF;
 BEGIN
 FOR s IN SELECT d.id FROM airlinerra_game.airline_flight_schedule_drafts_v1 d
 LEFT JOIN airlinerra_game.used_lease_route_retry_v1 q ON q.order_id=o AND q.schedule_id=d.id
 WHERE d.airline_id=a AND d.aircraft_inventory_id=plane AND d.world_id=1 AND d.status='active'
 ORDER BY q.last_attempt_at NULLS FIRST,d.id LIMIT 10 LOOP
 INSERT INTO airlinerra_game.used_lease_route_retry_v1(order_id,schedule_id,last_attempt_at)
 VALUES(o,s.id,clock_timestamp()) ON CONFLICT(order_id,schedule_id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at;
 r:=airlinerra_game.review_expired_used_lease_route_closure_v1(a,o,s.id);
 END LOOP;
 r:=airlinerra_game.review_complete_used_lease_v1(a,o);
 results:=results||jsonb_build_array(r||jsonb_build_object('orderId',o));
 EXCEPTION WHEN OTHERS THEN
 results:=results||jsonb_build_array(jsonb_build_object('orderId',o,'status','closeout_failed','sqlstate',SQLSTATE));
 END;
 END LOOP;
 RETURN jsonb_build_object('status','local_closeout_batch_checked','results',results);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.review_run_used_lease_closeout_v1(integer) FROM PUBLIC,anon,authenticated,service_role;


COMMIT;

