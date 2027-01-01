-- Private review only. No job registration and no change to the credit delivery/fleet holds.
DO $guard$ BEGIN
 IF inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR current_database() NOT IN ('airlinerra_air002_test','airlinerra_world1_local') THEN RAISE EXCEPTION 'AIR002 local test database required'; END IF;
END $guard$;

CREATE TABLE airlinerra_game.private_factory_credit_payment_receipts_v1 (
 order_id uuid NOT NULL REFERENCES airlinerra_game.private_factory_credit_contracts_v1(order_id) ON DELETE RESTRICT,
 month_number integer NOT NULL CHECK(month_number BETWEEN 1 AND 120),
 airline_id uuid NOT NULL REFERENCES airlinerra_game.airlines(id) ON DELETE RESTRICT,
 due_at timestamptz NOT NULL,
 paid_at timestamptz NOT NULL CHECK(paid_at>=due_at),
 principal_cents bigint NOT NULL CHECK(principal_cents>0),
 interest_cents bigint NOT NULL CHECK(interest_cents>=0),
 payment_cents bigint NOT NULL CHECK(payment_cents=principal_cents+interest_cents),
 balance_cents bigint NOT NULL CHECK(balance_cents>=0),
 principal_ledger_id bigint NOT NULL UNIQUE REFERENCES airlinerra_game.airline_ledger(id) ON DELETE RESTRICT,
 interest_ledger_id bigint UNIQUE REFERENCES airlinerra_game.airline_ledger(id) ON DELETE RESTRICT,
 CHECK((interest_cents=0 AND interest_ledger_id IS NULL) OR (interest_cents>0 AND interest_ledger_id IS NOT NULL AND interest_ledger_id<>principal_ledger_id)),
 PRIMARY KEY(order_id,month_number)
);
ALTER TABLE airlinerra_game.private_factory_credit_payment_receipts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.private_factory_credit_payment_receipts_v1 FROM PUBLIC,anon,authenticated,service_role;

-- Always compute from the original verified local game date, not the previous
-- payment date. PostgreSQL clamps Jan 31 + 1 month to Feb 28/29, then returns to Mar 31.
CREATE FUNCTION airlinerra_game.private_credit_due_at_v1(p_anchor date,p_month integer)
RETURNS timestamptz LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT ((p_anchor+make_interval(months=>p_month))::date::timestamp AT TIME ZONE 'Europe/Berlin')
$fn$;
REVOKE ALL ON FUNCTION airlinerra_game.private_credit_due_at_v1(date,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION airlinerra_game.post_private_factory_credit_month_v1(p_airline uuid,p_order uuid,p_month integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
DECLARE company record; loan record; evidence record; prior record; game_now timestamptz; game_day date;
 due timestamptz; next_due timestamptz; installment jsonb; principal bigint; interest bigint; payment bigint; remaining bigint;
 principal_id bigint; interest_id bigint; receipt_count integer; principal_paid bigint; interest_paid bigint; ledger_total numeric;
BEGIN
 IF p_airline IS NULL OR p_order IS NULL OR p_month IS NULL OR p_month NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_CREDIT_PAYMENT_REQUEST'; END IF;
 game_now:=airlinerra_game.section9_verified_world_instant_v1();
 IF game_now IS NULL THEN RAISE EXCEPTION 'UNVERIFIED_GAME_CLOCK'; END IF;
 game_day:=(game_now AT TIME ZONE 'Europe/Berlin')::date;
 -- Cash lock first, then contract, consistent with acquisition and other balance writes.
 SELECT a.id,a.owner_player_id,a.world_id,a.cash_usd INTO company FROM airlinerra_game.airlines a WHERE a.id=p_airline FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','contract_not_found','ledgerPosted',false); END IF;
 SELECT * INTO loan FROM airlinerra_game.private_factory_credit_contracts_v1 c WHERE c.order_id=p_order AND c.airline_id=p_airline FOR UPDATE;
 IF NOT FOUND OR company.owner_player_id IS DISTINCT FROM loan.player_id OR company.world_id<>1 THEN RETURN jsonb_build_object('status','contract_not_found','ledgerPosted',false); END IF;
 IF p_month>loan.months THEN RETURN jsonb_build_object('status','contract_term_complete','ledgerPosted',false); END IF;
 -- An early payoff permanently ends new monthly charges. Preserve original
 -- monthly receipt replays (no debit) even after the payoff.
 IF loan.status='paid_off_early' THEN
  SELECT * INTO prior FROM airlinerra_game.private_factory_credit_payment_receipts_v1 x WHERE x.order_id=p_order AND x.month_number=p_month;
  IF FOUND THEN RETURN jsonb_build_object('status','already_paid','month',p_month,'paymentCents',prior.payment_cents,'balanceCents',prior.balance_cents,'principalLedgerId',prior.principal_ledger_id,'interestLedgerId',prior.interest_ledger_id,'ledgerPosted',false); END IF;
  RETURN jsonb_build_object('status','contract_term_complete','ledgerPosted',false);
 END IF;

 -- Verify the entire bounded receipt history before replay or another charge.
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
 SELECT * INTO prior FROM airlinerra_game.private_factory_credit_payment_receipts_v1 x WHERE x.order_id=p_order AND x.month_number=p_month;
 IF FOUND THEN RETURN jsonb_build_object('status','already_paid','month',p_month,'paymentCents',prior.payment_cents,'balanceCents',prior.balance_cents,'principalLedgerId',prior.principal_ledger_id,'interestLedgerId',prior.interest_ledger_id,'ledgerPosted',false); END IF;
 IF loan.status='paid_off' THEN RETURN jsonb_build_object('status','contract_term_complete','ledgerPosted',false); END IF;
 IF p_month<>loan.paid_months+1 THEN RETURN jsonb_build_object('status','requires_next_month','nextMonth',loan.paid_months+1,'ledgerPosted',false); END IF;

 -- Accept only the existing server-verified delivery-position record, with full
 -- order/fleet/owner provenance and completed inspection. Never synthesize evidence.
 SELECT d.anchored_game_date,d.recorded_at,d.inspection_reviewed_at,o.delivery_due_at INTO evidence
 FROM airlinerra_game.aircraft_acquisition_orders_v1 o
 JOIN airlinerra_game.airline_aircraft_inventory i ON i.id=o.aircraft_inventory_id AND i.airline_id=o.airline_id
 JOIN airlinerra_game.section9_aircraft_delivery_position_v1 d ON d.acquisition_order_id=o.order_id AND d.aircraft_inventory_id=i.id AND d.airline_id=o.airline_id AND d.world_id=o.world_id
 WHERE o.order_id=p_order AND o.airline_id=p_airline AND o.player_id=loan.player_id AND o.offer_id=loan.offer_id
 AND o.aircraft_inventory_id=loan.aircraft_inventory_id AND o.world_id=1 AND o.transaction_type='purchase' AND o.order_status='delivered_pending_inspection'
 AND i.ownership_type='owned' AND i.fleet_status IN('stored','in_service','maintenance','retired');
 IF NOT FOUND OR evidence.anchored_game_date IS NULL OR evidence.anchored_game_date>game_day
 OR evidence.recorded_at IS NULL OR evidence.recorded_at>game_now OR evidence.inspection_reviewed_at IS NULL OR evidence.inspection_reviewed_at>game_now
 OR evidence.delivery_due_at IS NULL OR evidence.delivery_due_at>game_now OR evidence.anchored_game_date<(evidence.delivery_due_at AT TIME ZONE 'Europe/Berlin')::date
 THEN RETURN jsonb_build_object('status','delivery_not_verified','ledgerPosted',false); END IF;
 IF loan.delivery_game_date IS NOT NULL AND loan.delivery_game_date IS DISTINCT FROM evidence.anchored_game_date THEN RAISE EXCEPTION 'CREDIT_DELIVERY_ANCHOR_CHANGED'; END IF;

 due:=airlinerra_game.private_credit_due_at_v1(evidence.anchored_game_date,p_month);
 IF loan.status='awaiting_delivery' THEN
  UPDATE airlinerra_game.private_factory_credit_contracts_v1 SET status='active',delivery_game_date=evidence.anchored_game_date,first_due_at=due,next_due_at=due WHERE order_id=p_order;
 ELSIF loan.first_due_at IS DISTINCT FROM airlinerra_game.private_credit_due_at_v1(evidence.anchored_game_date,1) OR loan.next_due_at IS DISTINCT FROM due THEN RAISE EXCEPTION 'CREDIT_DUE_DATE_UNRECONCILED'; END IF;
 IF game_now<due THEN RETURN jsonb_build_object('status','not_due','dueAt',due,'ledgerPosted',false); END IF;

 installment:=loan.schedule->(p_month-1);
 principal:=(installment->>'principalCents')::bigint; interest:=(installment->>'interestCents')::bigint; payment:=(installment->>'paymentCents')::bigint; remaining:=(installment->>'balanceCents')::bigint;
 IF (installment->>'month')::integer IS DISTINCT FROM p_month OR principal IS NULL OR interest IS NULL OR payment IS NULL OR remaining IS NULL OR principal<=0 OR interest<>(loan.outstanding_cents+120)/240 OR principal+interest<>payment OR loan.outstanding_cents-principal<>remaining OR remaining<0 OR (p_month=loan.months) IS DISTINCT FROM (remaining=0) THEN RAISE EXCEPTION 'CREDIT_SCHEDULE_UNRECONCILED'; END IF;
 SELECT coalesce(sum(l.amount_usd),0) INTO ledger_total FROM airlinerra_game.airline_ledger l WHERE l.airline_id=p_airline;
 IF ledger_total IS DISTINCT FROM company.cash_usd THEN RETURN jsonb_build_object('status','cash_ledger_unreconciled','ledgerPosted',false); END IF;
 IF company.cash_usd<payment/100.0 THEN
  UPDATE airlinerra_game.private_factory_credit_contracts_v1 SET status='arrears' WHERE order_id=p_order;
  RETURN jsonb_build_object('status','insufficient_cash','month',p_month,'paymentCents',payment,'dueAt',due,'ledgerPosted',false);
 END IF;

 UPDATE airlinerra_game.airlines SET cash_usd=cash_usd-payment/100.0 WHERE id=p_airline AND cash_usd>=payment/100.0;
 IF NOT FOUND THEN RAISE EXCEPTION 'CREDIT_BALANCE_CHANGED'; END IF;
 -- Principal is acquisition capex; interest is expense. Both are actual cash outflows.
 INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES(p_airline,'AIRCRAFT_PURCHASE',-principal/100.0) RETURNING id INTO principal_id;
 IF interest>0 THEN INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES(p_airline,'EXPENSE',-interest/100.0) RETURNING id INTO interest_id; END IF;
 INSERT INTO airlinerra_game.private_factory_credit_payment_receipts_v1(order_id,month_number,airline_id,due_at,paid_at,principal_cents,interest_cents,payment_cents,balance_cents,principal_ledger_id,interest_ledger_id)
 VALUES(p_order,p_month,p_airline,due,game_now,principal,interest,payment,remaining,principal_id,interest_id);
 next_due:=CASE WHEN remaining=0 THEN NULL ELSE airlinerra_game.private_credit_due_at_v1(evidence.anchored_game_date,p_month+1) END;
 UPDATE airlinerra_game.private_factory_credit_contracts_v1 SET outstanding_cents=remaining,paid_months=p_month,paid_interest_cents=paid_interest_cents+interest,next_due_at=next_due,
 status=CASE WHEN remaining=0 THEN 'paid_off' WHEN next_due<=game_now THEN 'arrears' ELSE 'active' END WHERE order_id=p_order;
 RETURN jsonb_build_object('status','paid','month',p_month,'paymentCents',payment,'principalCents',principal,'interestCents',interest,'balanceCents',remaining,'dueAt',due,'nextDueAt',next_due,'ledgerPosted',true);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.post_private_factory_credit_month_v1(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

-- One next installment per contract per bounded invocation, not an unbounded
-- catch-up loop. Existing private authorizations gate origination, not debt collection.
CREATE FUNCTION airlinerra_game.run_private_factory_credit_billing_v1(p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
DECLARE candidate record; outcome jsonb; results jsonb:='[]'; game_now timestamptz;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION USING ERRCODE='22023'; END IF;
 IF NOT pg_try_advisory_xact_lock(583729,10045) THEN RETURN jsonb_build_object('status','private_credit_billing_busy','results',results); END IF;
 game_now:=airlinerra_game.section9_verified_world_instant_v1();
 IF game_now IS NULL THEN RAISE EXCEPTION 'UNVERIFIED_GAME_CLOCK'; END IF;
 FOR candidate IN SELECT c.order_id,c.airline_id,c.paid_months+1 AS month_number
 FROM airlinerra_game.private_factory_credit_contracts_v1 c
 WHERE (c.status='awaiting_delivery' AND EXISTS(SELECT 1 FROM airlinerra_game.section9_aircraft_delivery_position_v1 d WHERE d.acquisition_order_id=c.order_id AND d.aircraft_inventory_id=c.aircraft_inventory_id AND d.airline_id=c.airline_id AND d.world_id=1))
 OR (c.status IN('active','arrears') AND c.next_due_at<=game_now)
 ORDER BY c.next_due_at NULLS FIRST,c.order_id LIMIT p_limit
 LOOP
 BEGIN
  outcome:=airlinerra_game.post_private_factory_credit_month_v1(candidate.airline_id,candidate.order_id,candidate.month_number);
 EXCEPTION WHEN OTHERS THEN outcome:=jsonb_build_object('status','private_credit_billing_failed','sqlstate',SQLSTATE,'ledgerPosted',false);
 END;
 results:=results||jsonb_build_array(outcome||jsonb_build_object('orderId',candidate.order_id));
 END LOOP;
 RETURN jsonb_build_object('status','private_credit_batch_checked','results',results);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.run_private_factory_credit_billing_v1(integer) FROM PUBLIC,anon,authenticated,service_role;

