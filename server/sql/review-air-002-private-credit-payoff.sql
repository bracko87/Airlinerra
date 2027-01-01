-- Private local-only, full early payoff; no prepayment fee, no future interest.
DO $guard$ BEGIN
 IF inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR current_database() NOT IN ('airlinerra_air002_test','airlinerra_world1_local') THEN RAISE EXCEPTION 'AIR002 local test database required'; END IF;
END $guard$;
CREATE TABLE airlinerra_game.private_factory_credit_payoff_receipts_v1(
 order_id uuid PRIMARY KEY REFERENCES airlinerra_game.private_factory_credit_contracts_v1(order_id) ON DELETE RESTRICT,
 airline_id uuid NOT NULL REFERENCES airlinerra_game.airlines(id),
 request_id uuid NOT NULL,
 paid_months integer NOT NULL CHECK(paid_months BETWEEN 0 AND 119),
 principal_cents bigint NOT NULL CHECK(principal_cents>0),
 interest_cents bigint NOT NULL CHECK(interest_cents>=0),
 payment_cents bigint NOT NULL CHECK(payment_cents=principal_cents+interest_cents),
 paid_at timestamptz NOT NULL,
 principal_ledger_id bigint NOT NULL UNIQUE REFERENCES airlinerra_game.airline_ledger(id),
 interest_ledger_id bigint UNIQUE REFERENCES airlinerra_game.airline_ledger(id),
 CHECK((interest_cents=0 AND interest_ledger_id IS NULL) OR (interest_cents>0 AND interest_ledger_id IS NOT NULL AND interest_ledger_id<>principal_ledger_id)),
 UNIQUE(airline_id,request_id)
);
ALTER TABLE airlinerra_game.private_factory_credit_payoff_receipts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.private_factory_credit_payoff_receipts_v1 FROM PUBLIC,anon,authenticated,service_role;

-- Server-side quote. Charge outstanding principal plus only the interest on
-- unpaid installments already due. No future interest and no partial-month charge.
CREATE FUNCTION airlinerra_game.quote_private_factory_credit_payoff_v1(p_player uuid,p_airline uuid,p_order uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
DECLARE loan record; company record; evidence record; game_now timestamptz; interest bigint:=0; ledger_total numeric;
 receipt_count integer; principal_paid bigint; interest_paid bigint;
BEGIN
 SELECT * INTO company FROM airlinerra_game.airlines WHERE id=p_airline AND owner_player_id=p_player AND world_id=1;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_CREDIT_NOT_AUTHORIZED'; END IF;
 SELECT * INTO loan FROM airlinerra_game.private_factory_credit_contracts_v1 WHERE order_id=p_order AND airline_id=p_airline AND player_id=p_player;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_CREDIT_NOT_AUTHORIZED'; END IF;
 IF loan.status IN('paid_off','paid_off_early') THEN RETURN jsonb_build_object('status','already_settled','outstandingCents',0); END IF;
 IF loan.status='awaiting_delivery' THEN RETURN jsonb_build_object('status','delivery_not_verified'); END IF;
 game_now:=airlinerra_game.section9_verified_world_instant_v1();
 IF game_now IS NULL THEN RAISE EXCEPTION 'UNVERIFIED_GAME_CLOCK'; END IF;
 SELECT d.anchored_game_date,d.recorded_at,d.inspection_reviewed_at,o.delivery_due_at INTO evidence
 FROM airlinerra_game.aircraft_acquisition_orders_v1 o
 JOIN airlinerra_game.airline_aircraft_inventory i ON i.id=o.aircraft_inventory_id AND i.airline_id=o.airline_id
 JOIN airlinerra_game.section9_aircraft_delivery_position_v1 d ON d.acquisition_order_id=o.order_id AND d.aircraft_inventory_id=i.id AND d.airline_id=o.airline_id AND d.world_id=o.world_id
 WHERE o.order_id=p_order AND o.airline_id=p_airline AND o.player_id=p_player AND o.offer_id=loan.offer_id AND i.id=loan.aircraft_inventory_id
 AND o.world_id=1 AND o.transaction_type='purchase' AND o.order_status='delivered_pending_inspection' AND i.ownership_type='owned';
 IF NOT FOUND OR evidence.anchored_game_date IS DISTINCT FROM loan.delivery_game_date OR evidence.recorded_at IS NULL OR evidence.recorded_at>game_now
 OR evidence.inspection_reviewed_at IS NULL OR evidence.inspection_reviewed_at>game_now OR evidence.delivery_due_at IS NULL OR evidence.delivery_due_at>game_now
 OR evidence.anchored_game_date>(game_now AT TIME ZONE 'Europe/Berlin')::date THEN RETURN jsonb_build_object('status','delivery_not_verified'); END IF;
 SELECT count(*)::integer,coalesce(sum(x.principal_cents),0),coalesce(sum(x.interest_cents),0)
 INTO receipt_count,principal_paid,interest_paid FROM airlinerra_game.private_factory_credit_payment_receipts_v1 x WHERE x.order_id=p_order;
 IF receipt_count<>loan.paid_months OR principal_paid<>loan.principal_cents-loan.outstanding_cents OR interest_paid<>loan.paid_interest_cents
 OR EXISTS(SELECT 1 FROM airlinerra_game.private_factory_credit_payment_receipts_v1 x WHERE x.order_id=p_order AND (
 x.airline_id<>p_airline OR x.month_number>loan.paid_months OR x.due_at IS DISTINCT FROM airlinerra_game.private_credit_due_at_v1(loan.delivery_game_date,x.month_number)
 OR x.payment_cents IS DISTINCT FROM (loan.schedule->(x.month_number-1)->>'paymentCents')::bigint
 OR x.principal_cents IS DISTINCT FROM (loan.schedule->(x.month_number-1)->>'principalCents')::bigint
 OR x.interest_cents IS DISTINCT FROM (loan.schedule->(x.month_number-1)->>'interestCents')::bigint
 OR x.balance_cents IS DISTINCT FROM (loan.schedule->(x.month_number-1)->>'balanceCents')::bigint
 OR NOT EXISTS(SELECT 1 FROM airlinerra_game.airline_ledger l WHERE l.id=x.principal_ledger_id AND l.airline_id=p_airline AND l.entry_kind='AIRCRAFT_PURCHASE' AND l.amount_usd=-x.principal_cents/100.0)
 OR (x.interest_cents>0 AND NOT EXISTS(SELECT 1 FROM airlinerra_game.airline_ledger l WHERE l.id=x.interest_ledger_id AND l.airline_id=p_airline AND l.entry_kind='EXPENSE' AND l.amount_usd=-x.interest_cents/100.0))
 )) THEN RAISE EXCEPTION 'CREDIT_RECEIPTS_UNRECONCILED'; END IF;
 IF loan.next_due_at IS DISTINCT FROM airlinerra_game.private_credit_due_at_v1(loan.delivery_game_date,loan.paid_months+1) THEN RAISE EXCEPTION 'CREDIT_DUE_DATE_UNRECONCILED'; END IF;
 FOR m IN loan.paid_months+1..loan.months LOOP
  EXIT WHEN airlinerra_game.private_credit_due_at_v1(loan.delivery_game_date,m)>game_now;
  interest:=interest+(loan.schedule->(m-1)->>'interestCents')::bigint;
 END LOOP;
 IF interest IS NULL OR interest<0 OR interest+loan.paid_interest_cents>loan.total_interest_cents THEN RAISE EXCEPTION 'CREDIT_SCHEDULE_UNRECONCILED'; END IF;
 SELECT coalesce(sum(amount_usd),0) INTO ledger_total FROM airlinerra_game.airline_ledger WHERE airline_id=p_airline;
 IF ledger_total IS DISTINCT FROM company.cash_usd THEN RETURN jsonb_build_object('status','cash_ledger_unreconciled'); END IF;
 RETURN jsonb_build_object('status','quoted','orderId',p_order,'paidMonths',loan.paid_months,'principalCents',loan.outstanding_cents,'interestCents',interest,
 'paymentCents',loan.outstanding_cents+interest,'interestSavedCents',loan.total_interest_cents-loan.paid_interest_cents-interest,'affordable',company.cash_usd>=(loan.outstanding_cents+interest)/100.0,'gameNow',game_now);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.quote_private_factory_credit_payoff_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION airlinerra_game.settle_private_factory_credit_v1(p_player uuid,p_airline uuid,p_order uuid,p_request uuid,p_expected_cents bigint,p_expected_months integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
DECLARE company record; loan record; prior record; quote jsonb; principal bigint; interest bigint; payment bigint; principal_id bigint; interest_id bigint;
BEGIN
 IF p_request IS NULL OR p_expected_cents IS NULL OR p_expected_cents<=0 OR p_expected_months IS NULL OR p_expected_months NOT BETWEEN 0 AND 119 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_CREDIT_PAYOFF_REQUEST'; END IF;
 SELECT * INTO company FROM airlinerra_game.airlines WHERE id=p_airline AND owner_player_id=p_player AND world_id=1 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_CREDIT_NOT_AUTHORIZED'; END IF;
 SELECT * INTO loan FROM airlinerra_game.private_factory_credit_contracts_v1 WHERE order_id=p_order AND airline_id=p_airline AND player_id=p_player FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_CREDIT_NOT_AUTHORIZED'; END IF;
 SELECT * INTO prior FROM airlinerra_game.private_factory_credit_payoff_receipts_v1 WHERE order_id=p_order;
 IF FOUND THEN
  IF prior.request_id IS DISTINCT FROM p_request OR prior.payment_cents IS DISTINCT FROM p_expected_cents OR prior.paid_months IS DISTINCT FROM p_expected_months THEN RETURN jsonb_build_object('status','already_settled','ledgerPosted',false); END IF;
  RETURN jsonb_build_object('status','settled','replayed',true,'paymentCents',prior.payment_cents,'principalCents',prior.principal_cents,'interestCents',prior.interest_cents,'balanceCents',0,'ledgerPosted',false);
 END IF;
 quote:=airlinerra_game.quote_private_factory_credit_payoff_v1(p_player,p_airline,p_order);
 IF quote->>'status' IS DISTINCT FROM 'quoted' THEN RETURN quote||jsonb_build_object('ledgerPosted',false); END IF;
 principal:=(quote->>'principalCents')::bigint;interest:=(quote->>'interestCents')::bigint;payment:=(quote->>'paymentCents')::bigint;
 IF payment IS DISTINCT FROM p_expected_cents OR loan.paid_months IS DISTINCT FROM p_expected_months THEN RETURN jsonb_build_object('status','quote_changed','ledgerPosted',false); END IF;
 IF (quote->>'affordable')::boolean IS DISTINCT FROM true THEN RETURN jsonb_build_object('status','insufficient_cash','ledgerPosted',false); END IF;
 UPDATE airlinerra_game.airlines SET cash_usd=cash_usd-payment/100.0 WHERE id=p_airline AND cash_usd>=payment/100.0;
 IF NOT FOUND THEN RAISE EXCEPTION 'CREDIT_BALANCE_CHANGED'; END IF;
 INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES(p_airline,'AIRCRAFT_PURCHASE',-principal/100.0) RETURNING id INTO principal_id;
 IF interest>0 THEN INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES(p_airline,'EXPENSE',-interest/100.0) RETURNING id INTO interest_id; END IF;
 INSERT INTO airlinerra_game.private_factory_credit_payoff_receipts_v1(order_id,airline_id,request_id,paid_months,principal_cents,interest_cents,payment_cents,paid_at,principal_ledger_id,interest_ledger_id)
 VALUES(p_order,p_airline,p_request,loan.paid_months,principal,interest,payment,(quote->>'gameNow')::timestamptz,principal_id,interest_id);
 UPDATE airlinerra_game.private_factory_credit_contracts_v1 SET status='paid_off_early',outstanding_cents=0,next_due_at=NULL WHERE order_id=p_order;
 RETURN jsonb_build_object('status','settled','replayed',false,'paymentCents',payment,'principalCents',principal,'interestCents',interest,'balanceCents',0,'ledgerPosted',true);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.settle_private_factory_credit_v1(uuid,uuid,uuid,uuid,bigint,integer) FROM PUBLIC,anon,authenticated,service_role;

