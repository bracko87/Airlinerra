-- Review candidate only: no custody transfer or financial writes.
-- Approved rule: upfront leasing payment is non-refundable.
CREATE OR REPLACE FUNCTION airlinerra_game.review_factory_lease_settlement_v1(p_airline uuid,p_order uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE o record; clearance jsonb; paid_count bigint; anchor date; cash numeric; ledger_total numeric;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 clearance:=airlinerra_game.review_factory_lease_return_clearance_v1(p_airline,p_order);
 IF clearance->>'basicClearancePassed' IS DISTINCT FROM 'true' THEN RETURN clearance; END IF;
 SELECT a.* INTO o FROM airlinerra_game.aircraft_acquisition_orders_v1 a
 JOIN airlinerra_game.private_factory_lease_contracts_v1 c ON c.order_id=a.order_id AND c.airline_id=a.airline_id AND c.aircraft_inventory_id=a.aircraft_inventory_id AND c.offer_id=a.offer_id AND c.player_id=a.player_id
 WHERE a.order_id=p_order AND a.airline_id=p_airline AND a.world_id=1 AND a.transaction_type='lease' AND a.order_status='delivered_pending_inspection';
 IF NOT FOUND THEN RETURN jsonb_build_object('status','contract_unverified','settlementReady',false); END IF;
 IF o.contract_months IS NULL OR o.contract_months NOT BETWEEN 1 AND 240 OR o.paid_upfront_usd IS NULL OR o.paid_upfront_usd<=0 OR o.recurring_monthly_usd IS NULL OR o.recurring_monthly_usd<=0 THEN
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
REVOKE ALL ON FUNCTION airlinerra_game.review_factory_lease_settlement_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
