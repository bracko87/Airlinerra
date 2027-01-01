-- Local review. Install after AIR-003 and the existing lease billing body.
-- No activation, scheduler or arrival evidence is created here.
BEGIN;
CREATE TABLE IF NOT EXISTS airlinerra_game.used_aircraft_lease_first_rent_postings_v1(
 order_id uuid PRIMARY KEY REFERENCES airlinerra_game.used_aircraft_lease_first_rent_v1(order_id),
 credit_ledger_id bigint NOT NULL UNIQUE REFERENCES airlinerra_game.airline_ledger(id),
 rent_ledger_id bigint NOT NULL UNIQUE REFERENCES airlinerra_game.airline_ledger(id),
 posted_at timestamptz NOT NULL
);
ALTER TABLE airlinerra_game.used_aircraft_lease_first_rent_postings_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.used_aircraft_lease_first_rent_postings_v1 FROM PUBLIC,anon,authenticated,service_role;

-- Integrate within the existing monthly transaction AFTER all delivery,
-- date, history and cash reconciliation checks. Reclassify the reserved
-- first rent from auction escrow to rent, net zero cash / net zero ledger.
-- For factory contracts the existing payment path is unchanged.
DO $patch$
DECLARE src text; marker constant text:=$old$ IF company.cash_usd<terms.recurring_monthly_usd THEN
  RETURN jsonb_build_object('status','insufficient_cash','amountDueUsd',terms.recurring_monthly_usd,'ledgerPosted',false);END IF;
 UPDATE airlinerra_game.airlines SET cash_usd=cash_usd-terms.recurring_monthly_usd WHERE id=p_airline;
 INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd)
 VALUES(p_airline,'AIRCRAFT_LEASE',-terms.recurring_monthly_usd) RETURNING id INTO lid;$old$;
 replacement constant text:=$new$
 IF p_month=1 AND EXISTS(SELECT 1 FROM airlinerra_game.aircraft_acquisition_offers_v1 o
   WHERE o.offer_id=terms.offer_id AND o.pricing_basis='USED_AUCTION_SETTLED_GAME_PRICE_V1') THEN
  -- The company row is already locked by the shared writer.
  IF NOT EXISTS(SELECT 1 FROM airlinerra_game.used_aircraft_lease_first_rent_v1 p
   JOIN airlinerra_game.used_aircraft_auction_bids_v1 b ON b.bid_id=p.bid_id
   JOIN airlinerra_game.used_aircraft_auction_lots_v1 l ON l.listing_id=b.listing_id
   JOIN airlinerra_game.airline_ledger hold ON hold.id=b.hold_ledger_id
   WHERE p.order_id=p_order AND p.airline_id=p_airline AND p.first_rent_usd=terms.recurring_monthly_usd
   AND p.upfront_usd=terms.paid_upfront_usd AND p.held_usd=b.held_usd
   AND b.bid_usd=p.first_rent_usd AND b.airline_id=p_airline AND b.player_id=terms.player_id
   AND b.request_id=terms.request_id AND b.registration=terms.registration AND b.hold_status='settled'
   AND l.winning_bid_id=b.bid_id AND l.status='awarded' AND l.offering_type='lease'
   AND l.awarded_inventory_id=terms.aircraft_inventory_id AND l.awarded_airline_id=p_airline
   AND hold.airline_id=p_airline AND hold.entry_kind='AIRCRAFT_AUCTION_HOLD' AND hold.amount_usd=-p.held_usd)
  THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='USED_LEASE_PREPAID_PROVENANCE_MISSING';END IF;
  IF EXISTS(SELECT 1 FROM airlinerra_game.used_aircraft_lease_first_rent_postings_v1 WHERE order_id=p_order)
  THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='USED_LEASE_PREPAID_ALREADY_POSTED';END IF;
  INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd)
  VALUES(p_airline,'AIRCRAFT_AUCTION_REFUND',terms.recurring_monthly_usd) RETURNING id INTO escrow_credit;
  INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd)
  VALUES(p_airline,'AIRCRAFT_LEASE',-terms.recurring_monthly_usd) RETURNING id INTO lid;
  INSERT INTO airlinerra_game.used_aircraft_lease_first_rent_postings_v1(order_id,credit_ledger_id,rent_ledger_id,posted_at)
  VALUES(p_order,escrow_credit,lid,game_now);
 ELSE
  IF company.cash_usd<terms.recurring_monthly_usd THEN
   RETURN jsonb_build_object('status','insufficient_cash','amountDueUsd',terms.recurring_monthly_usd,'ledgerPosted',false);END IF;
  UPDATE airlinerra_game.airlines SET cash_usd=cash_usd-terms.recurring_monthly_usd WHERE id=p_airline;
  INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd)
  VALUES(p_airline,'AIRCRAFT_LEASE',-terms.recurring_monthly_usd) RETURNING id INTO lid;
 END IF;$new$;
BEGIN
 src:=pg_get_functiondef('airlinerra_game.post_aircraft_lease_month_v1(uuid,uuid,integer)'::regprocedure);
 IF position('USED_LEASE_PREPAID_PROVENANCE_MISSING' IN src)>0 THEN RETURN;END IF;
 IF length(src)-length(replace(src,marker,''))<>length(marker)
 OR position('ledger_total numeric; lid bigint;' IN src)=0 THEN
  RAISE EXCEPTION 'Lease writer definition drift';END IF;
 EXECUTE replace(replace(src,'ledger_total numeric; lid bigint;','ledger_total numeric; lid bigint; escrow_credit bigint;'),marker,replacement);
END $patch$;
-- Bounded, separately callable used-lease worker. Existing factory worker
-- stays unchanged. Blocked accounts are retried after other due contracts.
CREATE TABLE IF NOT EXISTS airlinerra_game.used_aircraft_lease_billing_retry_v1(
 order_id uuid PRIMARY KEY REFERENCES airlinerra_game.used_aircraft_lease_first_rent_v1(order_id),
 last_attempt_at timestamptz NOT NULL
);
ALTER TABLE airlinerra_game.used_aircraft_lease_billing_retry_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.used_aircraft_lease_billing_retry_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION airlinerra_game.run_used_aircraft_lease_billing_v1(p_limit integer)
 RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE day_now date;x record;res jsonb;results jsonb:='[]';
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'INVALID_LEASE_BATCH_LIMIT';END IF;
 IF NOT pg_try_advisory_xact_lock(583729,10055) THEN RETURN jsonb_build_object('status','used_lease_billing_busy','results',results);END IF;
 day_now:=(airlinerra_game.section9_verified_world_instant_v1() AT TIME ZONE 'Europe/Berlin')::date;
 IF day_now IS NULL THEN RAISE EXCEPTION 'LEASE_CLOCK_UNVERIFIED';END IF;
 FOR x IN SELECT o.order_id,o.airline_id,p.n+1 AS month_number
 FROM airlinerra_game.used_aircraft_lease_first_rent_v1 prepaid
 JOIN airlinerra_game.aircraft_acquisition_orders_v1 o ON o.order_id=prepaid.order_id AND o.airline_id=prepaid.airline_id
 JOIN airlinerra_game.airline_aircraft_inventory i ON i.id=o.aircraft_inventory_id AND i.airline_id=o.airline_id
 JOIN airlinerra_game.section9_aircraft_delivery_position_v1 d ON d.acquisition_order_id=o.order_id AND d.aircraft_inventory_id=i.id AND d.airline_id=i.airline_id AND d.world_id=o.world_id
 LEFT JOIN airlinerra_game.used_aircraft_lease_billing_retry_v1 retry ON retry.order_id=o.order_id
 CROSS JOIN LATERAL (SELECT count(*)::integer AS n FROM airlinerra_game.aircraft_lease_monthly_receipts_v1 r WHERE r.order_id=o.order_id) p
 WHERE o.world_id=1 AND o.transaction_type='lease' AND o.order_status='delivered_pending_inspection'
 AND i.ownership_type='leased' AND i.fleet_status IN ('in_service','maintenance')
 AND o.contract_months BETWEEN 1 AND 240 AND p.n<o.contract_months
 AND airlinerra_game.aircraft_lease_anniversary_v1(d.anchored_game_date,p.n)<=day_now
 ORDER BY retry.last_attempt_at NULLS FIRST,airlinerra_game.aircraft_lease_anniversary_v1(d.anchored_game_date,p.n),o.order_id LIMIT p_limit
 LOOP
  INSERT INTO airlinerra_game.used_aircraft_lease_billing_retry_v1 VALUES(x.order_id,clock_timestamp())
   ON CONFLICT(order_id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at;
  BEGIN
   res:=airlinerra_game.post_aircraft_lease_month_v1(x.airline_id,x.order_id,x.month_number);
  EXCEPTION WHEN OTHERS THEN
   res:=jsonb_build_object('status','used_lease_billing_failed','sqlstate',SQLSTATE,'ledgerPosted',false);
  END;
  results:=results||jsonb_build_array(res||jsonb_build_object('orderId',x.order_id));
 END LOOP;
 RETURN jsonb_build_object('status','used_lease_batch_checked','gameDate',day_now,'results',results);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.run_used_aircraft_lease_billing_v1(integer) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
