-- Review candidate only: no custody transfer or financial writes.
-- Approved rule: upfront leasing payment is non-refundable.
CREATE OR REPLACE FUNCTION airlinerra_game.review_factory_lease_settlement_v1(p_airline uuid,p_order uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE o record; clearance jsonb; paid_count bigint; paid_distinct bigint;
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 clearance:=airlinerra_game.review_factory_lease_return_clearance_v1(p_airline,p_order);
 IF clearance->>'basicClearancePassed' IS DISTINCT FROM 'true' THEN RETURN clearance; END IF;
 SELECT a.* INTO o FROM airlinerra_game.aircraft_acquisition_orders_v1 a
 JOIN airlinerra_game.private_factory_lease_contracts_v1 c ON c.order_id=a.order_id AND c.airline_id=a.airline_id AND c.aircraft_inventory_id=a.aircraft_inventory_id AND c.offer_id=a.offer_id AND c.player_id=a.player_id
 WHERE a.order_id=p_order AND a.airline_id=p_airline AND a.world_id=1 AND a.transaction_type='lease' AND a.order_status='delivered_pending_inspection';
 IF NOT FOUND THEN RETURN jsonb_build_object('status','contract_unverified','settlementReady',false); END IF;
 IF o.contract_months IS NULL OR o.contract_months NOT BETWEEN 1 AND 240 OR o.paid_upfront_usd IS NULL OR o.paid_upfront_usd<=0 THEN
 RETURN jsonb_build_object('status','invalid_contract_terms','settlementReady',false); END IF;
 SELECT count(*) INTO paid_count FROM airlinerra_game.aircraft_lease_monthly_receipts_v1 r
 WHERE r.order_id=p_order AND r.airline_id=p_airline AND r.aircraft_inventory_id=o.aircraft_inventory_id;
 -- Receipt count is informational, not sufficient to authorize return.
 RETURN jsonb_build_object('status',CASE WHEN paid_count=o.contract_months THEN 'receipt_reconciliation_required' ELSE 'monthly_receipt_count_mismatch' END,
 'settlementReady',false,'paidReceiptCount',paid_count,'contractMonths',o.contract_months,
 'upfrontRefundUsd',0,'aircraftReturned',false,'ledgerPosted',false);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.review_factory_lease_settlement_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
