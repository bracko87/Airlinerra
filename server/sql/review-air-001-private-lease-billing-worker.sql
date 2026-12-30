-- Review only. Run after verified delivery-position synchronization has
-- committed. Never create inspection evidence or activate aircraft here.
-- Requires the reviewed monthly billing functions.
CREATE TABLE IF NOT EXISTS airlinerra_game.private_factory_lease_billing_retry_v1 (
 order_id uuid PRIMARY KEY REFERENCES airlinerra_game.aircraft_acquisition_orders_v1(order_id) ON DELETE CASCADE,
 last_attempt_at timestamptz NOT NULL
);
ALTER TABLE airlinerra_game.private_factory_lease_billing_retry_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.private_factory_lease_billing_retry_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION airlinerra_game.run_private_factory_lease_billing_v1(p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
DECLARE candidate record; outcome jsonb; results jsonb:='[]'::jsonb; game_day date;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501'; END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION USING ERRCODE='22023'; END IF;
 IF NOT pg_try_advisory_xact_lock(583729,10044) THEN RETURN jsonb_build_object('status','private_billing_busy','results',results); END IF;
 game_day:=(airlinerra_game.section9_verified_world_instant_v1() AT TIME ZONE 'Europe/Berlin')::date;
 IF game_day IS NULL THEN RAISE EXCEPTION 'UNVERIFIED_GAME_CLOCK'; END IF;
 FOR candidate IN
 SELECT o.order_id,o.airline_id,paid.n+1 AS next_month
 FROM airlinerra_game.private_factory_lease_contracts_v1 c
 JOIN airlinerra_game.aircraft_acquisition_orders_v1 o ON o.order_id=c.order_id AND o.airline_id=c.airline_id AND o.offer_id=c.offer_id AND o.player_id=c.player_id AND o.aircraft_inventory_id=c.aircraft_inventory_id
 JOIN airlinerra_game.airline_aircraft_inventory i ON i.id=o.aircraft_inventory_id AND i.airline_id=o.airline_id
 JOIN airlinerra_game.section9_aircraft_delivery_position_v1 d ON d.acquisition_order_id=o.order_id AND d.aircraft_inventory_id=i.id AND d.airline_id=o.airline_id AND d.world_id=o.world_id
 LEFT JOIN airlinerra_game.private_factory_lease_billing_retry_v1 q ON q.order_id=o.order_id
 CROSS JOIN LATERAL (SELECT count(*)::integer AS n FROM airlinerra_game.aircraft_lease_monthly_receipts_v1 x WHERE x.order_id=o.order_id) paid
 WHERE o.world_id=1 AND o.transaction_type='lease' AND o.order_status='delivered_pending_inspection'
 AND i.ownership_type='leased' AND i.fleet_status IN ('in_service','maintenance')
 AND o.contract_months BETWEEN 1 AND 240 AND paid.n<o.contract_months
 AND airlinerra_game.aircraft_lease_anniversary_v1(d.anchored_game_date,paid.n)<=game_day
 ORDER BY q.last_attempt_at NULLS FIRST,airlinerra_game.aircraft_lease_anniversary_v1(d.anchored_game_date,paid.n),o.order_id LIMIT p_limit
 LOOP
 INSERT INTO airlinerra_game.private_factory_lease_billing_retry_v1(order_id,last_attempt_at)
 VALUES(candidate.order_id,clock_timestamp()) ON CONFLICT(order_id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at;
 BEGIN
  outcome:=airlinerra_game.post_aircraft_lease_month_v1(candidate.airline_id,candidate.order_id,candidate.next_month);
 EXCEPTION WHEN OTHERS THEN
  outcome:=jsonb_build_object('status','private_billing_failed','sqlstate',SQLSTATE,'ledgerPosted',false);
 END;
 results:=results||jsonb_build_array(outcome||jsonb_build_object('orderId',candidate.order_id));
 END LOOP;
 RETURN jsonb_build_object('status','private_lease_batch_checked','gameDate',game_day,'results',results);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.run_private_factory_lease_billing_v1(integer) FROM PUBLIC,anon,authenticated,service_role;
