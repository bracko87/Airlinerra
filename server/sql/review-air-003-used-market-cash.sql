-- AIR-003: existing market cash auction repair, not a market release.
-- Existing hosted definitions reviewed 2027-01-01. No market-control row changes.
BEGIN;
-- Generated stock receives a real game-catalog origin as initial game state.
-- These are design assignments for fictional inventory, never fabricated historical
-- positions of player-owned aircraft. Existing owned listings remain untouched.
ALTER TABLE airlinerra_game.used_aircraft_auction_lots_v1
 ADD COLUMN IF NOT EXISTS origin_airport_key text;
CREATE OR REPLACE FUNCTION airlinerra_game.generated_used_market_origin_v1(p_seller smallint)
 RETURNS text LANGUAGE sql STABLE
 SET search_path TO 'airlinerra_game','pg_catalog'
 AS $origin$
 SELECT r.airport_key
 FROM (VALUES (1,'FRA'),(2,'CDG'),(3,'DXB'),(4,'LAX'),(5,'MAD'),(6,'SIN')) v(seller,code)
 JOIN airlinerra_game.airport_player_game_roster_v1 r ON r.world_id=1 AND r.game_lookup_code=v.code
 WHERE v.seller=p_seller AND r.dispatch_eligible_by_airport_admission
 AND r.game_runway_length_m>=3800 AND r.game_remote_stands>0
 $origin$;
REVOKE ALL ON FUNCTION airlinerra_game.generated_used_market_origin_v1(smallint) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION airlinerra_game.assign_generated_used_market_origin_v1()
 RETURNS trigger LANGUAGE plpgsql
 SET search_path TO 'airlinerra_game','pg_catalog'
 AS $origin$
 BEGIN
  IF NEW.source_kind='fictional_game_generated_used_airframe' AND NEW.source_inventory_id IS NULL THEN
   IF NEW.origin_airport_key IS NULL THEN
    NEW.origin_airport_key:=airlinerra_game.generated_used_market_origin_v1(NEW.seller_id);
   END IF;
   IF NEW.origin_airport_key IS NULL OR NOT EXISTS(
    SELECT 1 FROM airlinerra_game.airport_player_game_roster_v1 r
    WHERE r.world_id=NEW.world_id AND r.airport_key=NEW.origin_airport_key
     AND r.dispatch_eligible_by_airport_admission AND r.game_runway_length_m>=3800
     AND r.game_remote_stands>0) THEN
    RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='USED_AIRCRAFT_ORIGIN_UNAVAILABLE';
   END IF;
  END IF;
  RETURN NEW;
 END;
 $origin$;
REVOKE ALL ON FUNCTION airlinerra_game.assign_generated_used_market_origin_v1() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS assign_generated_used_market_origin_v1 ON airlinerra_game.used_aircraft_auction_lots_v1;
CREATE TRIGGER assign_generated_used_market_origin_v1 BEFORE INSERT ON airlinerra_game.used_aircraft_auction_lots_v1
 FOR EACH ROW EXECUTE FUNCTION airlinerra_game.assign_generated_used_market_origin_v1();
UPDATE airlinerra_game.used_aircraft_auction_lots_v1
 SET origin_airport_key=airlinerra_game.generated_used_market_origin_v1(seller_id)
 WHERE status='available' AND source_kind='fictional_game_generated_used_airframe'
 AND source_inventory_id IS NULL AND origin_airport_key IS NULL;
DO $check$
 BEGIN
  IF EXISTS(SELECT 1 FROM airlinerra_game.used_aircraft_auction_lots_v1
    WHERE status='available' AND source_kind='fictional_game_generated_used_airframe'
     AND source_inventory_id IS NULL AND origin_airport_key IS NULL) THEN
   RAISE EXCEPTION 'Generated used aircraft origin mapping incomplete';
  END IF;
 END;
 $check$;
-- Durable transfer intent. This does not claim a flight has been scheduled,
-- flown, or paid for. The actual ferry worker is a separate release gate.
CREATE TABLE IF NOT EXISTS airlinerra_game.aircraft_acquisition_delivery_intents_v1(
 order_id uuid PRIMARY KEY REFERENCES airlinerra_game.aircraft_acquisition_orders_v1(order_id),
 world_id smallint NOT NULL,airline_id uuid NOT NULL,aircraft_inventory_id uuid NOT NULL UNIQUE,
 origin_airport_key text NOT NULL,destination_airport_key text NOT NULL,
 status text NOT NULL DEFAULT 'awaiting_transfer_planning' CHECK(status='awaiting_transfer_planning'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE airlinerra_game.aircraft_acquisition_delivery_intents_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.aircraft_acquisition_delivery_intents_v1 FROM PUBLIC, anon, authenticated;

ALTER TABLE airlinerra_game.used_aircraft_auction_bids_v1
 ADD COLUMN IF NOT EXISTS hold_ledger_id bigint UNIQUE REFERENCES airlinerra_game.airline_ledger(id);
-- Used lease awards preserve the initial-payment/first-rent split.
-- First rent is already held in cash escrow; a future verified-delivery
-- billing adapter must consume this credit exactly once, never debit again.
CREATE TABLE IF NOT EXISTS airlinerra_game.used_aircraft_lease_first_rent_v1(
 order_id uuid PRIMARY KEY REFERENCES airlinerra_game.aircraft_acquisition_orders_v1(order_id),
 bid_id uuid NOT NULL UNIQUE REFERENCES airlinerra_game.used_aircraft_auction_bids_v1(bid_id),
 airline_id uuid NOT NULL REFERENCES airlinerra_game.airlines(id),
 upfront_usd numeric(14,2) NOT NULL CHECK(upfront_usd>=0),
 first_rent_usd numeric(14,2) NOT NULL CHECK(first_rent_usd>0),
 held_usd numeric(14,2) NOT NULL CHECK(held_usd=upfront_usd+first_rent_usd),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE airlinerra_game.used_aircraft_lease_first_rent_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.used_aircraft_lease_first_rent_v1 FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION airlinerra_game.place_used_aircraft_bid_v1(p_player_id uuid, p_airline_id uuid, p_listing_id uuid, p_bid_usd numeric, p_registration text, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'airlinerra_game', 'airlinerra', 'pg_catalog'
AS $function$
DECLARE lot record; bid record; prior record; actor record;
 normalized text; required_hold numeric(14,2); required_min_bid numeric(14,2);
 new_deadline timestamptz; market_allowed boolean; hold_ledger bigint;
BEGIN
 IF p_player_id IS NULL OR p_airline_id IS NULL OR p_listing_id IS NULL
  OR p_request_id IS NULL OR p_bid_usd IS NULL
  OR p_bid_usd<100 OR p_bid_usd>1000000000000
  OR p_bid_usd<>round(p_bid_usd,2) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_USED_AIRCRAFT_BID';
 END IF;
 normalized:=upper(btrim(coalesce(p_registration,'')));
 IF normalized !~ '^[A-Z0-9][A-Z0-9-]{2,18}[A-Z0-9]$' THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_AIRCRAFT_REGISTRATION';
 END IF;
 -- Disallow auction money movement before world is officially open.
 SELECT (market.release_state='live' AND world.state='active'
   AND world.opens_at IS NOT NULL AND world.opens_at<=clock_timestamp())
 INTO market_allowed
 FROM airlinerra_game.aircraft_market_control_v1 market
 JOIN public.airlinerra_game_worlds world ON world.id=market.world_id
 WHERE market.world_id=1;
 IF market_allowed IS DISTINCT FROM true THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AIRCRAFT_MARKET_NOT_OPEN';
 END IF;
 -- Verify the owner even before returning an idempotent receipt.
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.airlines a JOIN airlinerra_game.world_memberships w
  ON w.world_id=a.world_id AND w.player_id=a.owner_player_id
  WHERE a.id=p_airline_id AND a.owner_player_id=p_player_id AND a.world_id=1 AND w.state='active') THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='AIRLINE_NOT_OWNED_BY_VERIFIED_PLAYER';
 END IF;
 PERFORM pg_advisory_xact_lock(724019,1);
 SELECT * INTO lot FROM airlinerra_game.used_aircraft_auction_lots_v1
 WHERE listing_id=p_listing_id AND world_id=1 FOR UPDATE;
 IF NOT FOUND THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='USED_AIRCRAFT_OFFER_NOT_AVAILABLE';
 END IF;
 -- Safe client retries return the prior accepted bid without a second hold.
 SELECT * INTO bid FROM airlinerra_game.used_aircraft_auction_bids_v1
 WHERE airline_id=p_airline_id AND request_id=p_request_id;
 IF FOUND THEN
  IF bid.listing_id<>p_listing_id OR bid.bid_usd<>p_bid_usd
   OR bid.registration<>normalized OR bid.player_id<>p_player_id THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AUCTION_IDEMPOTENCY_KEY_REUSED';
  END IF;
  RETURN jsonb_build_object('status','accepted_replay','bidId',bid.bid_id,
   'listingId',lot.listing_id,'bidUsd',bid.bid_usd::text,
   'holdStatus',bid.hold_status,'deadlineUtc',lot.close_after_utc,
   'cashReservedAgain',false);
 END IF;
 IF lot.offering_type IS DISTINCT FROM 'purchase' THEN
  IF lot.offering_type IS DISTINCT FROM 'lease' OR NOT EXISTS(
   SELECT 1 FROM airlinerra_game.aircraft_market_control_v1 WHERE world_id=1 AND lease_enabled)
  THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AIRCRAFT_LEASE_BILLING_NOT_ACTIVE';END IF;
  IF lot.lease_months IS NULL OR lot.lease_months NOT BETWEEN 1 AND 240
   OR lot.fixed_lease_deposit_usd IS NULL OR lot.fixed_lease_deposit_usd<0
  THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='INVALID_USED_LEASE_TERMS';END IF;
 END IF;
 IF lot.source_inventory_id IS NOT NULL OR lot.source_kind IS DISTINCT FROM 'fictional_game_generated_used_airframe'
  OR (lot.cabin_snapshot IS NOT NULL AND (lot.cabin_origin IS DISTINCT FROM 'model_default' OR jsonb_typeof(lot.cabin_snapshot) IS DISTINCT FROM 'object')) OR lot.origin_airport_key IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='USED_AIRCRAFT_OFFER_NOT_AVAILABLE';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM airlinerra.aircraft_catalog_configuration_inventory c
  WHERE c.configuration_id=lot.configuration_id AND c.model_catalog_status='service_verified'
    AND c.civilian_service_status='active' AND c.configuration_review_status='verified')
  OR EXISTS(SELECT 1 FROM airlinerra.aircraft_expansion_group3 g WHERE g.configuration_id=lot.configuration_id) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AIRCRAFT_CONFIGURATION_NOT_RELEASED_FOR_PLAYER_MARKET';
 END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.aircraft_acquisition_orders_v1
   WHERE airline_id=p_airline_id AND request_id=p_request_id) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AUCTION_REQUEST_ID_ALREADY_USED';
 END IF;
 IF lot.status NOT IN ('available','bidding') THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='USED_AIRCRAFT_OFFER_NOT_AVAILABLE';
 END IF;
 IF lot.status='bidding' AND lot.close_after_utc<=clock_timestamp() THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AUCTION_CLOSED_PENDING_SETTLEMENT';
 END IF;
 IF lot.highest_bid_airline_id=p_airline_id THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ALREADY_HIGHEST_BIDDER';
 END IF;
 required_min_bid:=coalesce(lot.highest_bid_usd+lot.min_bid_increment_usd,
  lot.opening_bid_usd);
 IF p_bid_usd<required_min_bid THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AUCTION_BID_BELOW_REQUIRED_AMOUNT';
 END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.airline_aircraft_inventory i
   WHERE upper(i.registration)=normalized) OR EXISTS(
   SELECT 1 FROM airlinerra_game.used_aircraft_auction_lots_v1 x
   WHERE x.listing_id<>p_listing_id AND x.status='bidding'
    AND upper(x.highest_registration)=normalized) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AIRCRAFT_REGISTRATION_ALREADY_TAKEN';
 END IF;
 IF lot.status='bidding' THEN
  SELECT * INTO prior FROM airlinerra_game.used_aircraft_auction_bids_v1
  WHERE bid_id=lot.winning_bid_id AND listing_id=p_listing_id
  AND hold_status='held';
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0001',
   MESSAGE='AUCTION_ESCROW_INCONSISTENT'; END IF;
 END IF;
 -- Lock both affected airlines in deterministic order to avoid deadlocks.
 PERFORM 1 FROM airlinerra_game.airlines a WHERE a.id=p_airline_id
  OR (lot.highest_bid_airline_id IS NOT NULL AND a.id=lot.highest_bid_airline_id)
 ORDER BY a.id FOR UPDATE;
 SELECT a.id,a.owner_player_id,a.world_id,a.cash_usd,w.state
 INTO actor FROM airlinerra_game.airlines a
 JOIN airlinerra_game.world_memberships w
 ON w.world_id=a.world_id AND w.player_id=a.owner_player_id
 WHERE a.id=p_airline_id;
 IF NOT FOUND OR actor.owner_player_id IS DISTINCT FROM p_player_id
   OR actor.world_id<>1 OR actor.state<>'active' THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='AIRLINE_NOT_OWNED_BY_VERIFIED_PLAYER';
 END IF;
 -- Purchase: hold the entire bid. Lease: hold a fixed deposit + first month.
 -- All amounts are spent in this transaction; no late overdrawn winner.
 required_hold:=CASE WHEN lot.offering_type='purchase' THEN p_bid_usd
  ELSE p_bid_usd+lot.fixed_lease_deposit_usd END;
 IF actor.cash_usd < required_hold THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='INSUFFICIENT_AIRLINE_CASH';
 END IF;
 UPDATE airlinerra_game.airlines SET cash_usd=cash_usd-required_hold
  WHERE id=p_airline_id AND cash_usd>=required_hold;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0001',
  MESSAGE='INSUFFICIENT_AIRLINE_CASH'; END IF;
 INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd)
 VALUES(p_airline_id,'AIRCRAFT_AUCTION_HOLD',-required_hold) RETURNING id INTO hold_ledger;
 -- Refund the former leader exactly once, in the SAME transaction.
 IF lot.status='bidding' THEN
  UPDATE airlinerra_game.airlines SET cash_usd=cash_usd+prior.held_usd
   WHERE id=prior.airline_id;
  INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd)
  VALUES(prior.airline_id,'AIRCRAFT_AUCTION_REFUND',prior.held_usd);
  UPDATE airlinerra_game.used_aircraft_auction_bids_v1
  SET hold_status='refunded' WHERE bid_id=prior.bid_id AND hold_status='held';
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0001',
   MESSAGE='AUCTION_ESCROW_INCONSISTENT'; END IF;
 END IF;
 INSERT INTO airlinerra_game.used_aircraft_auction_bids_v1
 (listing_id,airline_id,player_id,request_id,registration,bid_usd,held_usd,hold_ledger_id)
 VALUES(p_listing_id,p_airline_id,p_player_id,p_request_id,
 normalized,p_bid_usd,required_hold,hold_ledger) RETURNING * INTO bid;
 new_deadline:=clock_timestamp()+interval '15 minutes';
 UPDATE airlinerra_game.used_aircraft_auction_lots_v1
 SET status='bidding',highest_bid_usd=p_bid_usd,
 highest_bid_airline_id=p_airline_id,highest_bid_player_id=p_player_id,
 highest_registration=normalized,winning_bid_id=bid.bid_id,
 last_bid_utc=clock_timestamp(),close_after_utc=new_deadline,
 bid_count=bid_count+1
 WHERE listing_id=p_listing_id;
 RETURN jsonb_build_object(
  'status','bid_accepted','listingId',p_listing_id,
  'bidId',bid.bid_id,'bidUsd',p_bid_usd::text,
  'heldUsd',required_hold::text,'deadlineUtc',new_deadline,
  'bidCount',lot.bid_count+1,'cashReservedAgain',true,
  'aircraftAssigned',false);
END;
$function$;

CREATE OR REPLACE FUNCTION airlinerra_game.settle_used_aircraft_auctions_v1(p_limit integer DEFAULT 30)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'airlinerra_game', 'airlinerra', 'pg_catalog'
AS $function$
DECLARE lot record; bid record; company record;
 market_allowed boolean; completed integer:=0;
 fleet_id uuid; offer_id uuid; delivery_order_id uuid;
 paid_upfront numeric(14,2);recurring numeric(14,2);
 now_utc timestamptz:=clock_timestamp();
BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>100 THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_AUCTION_SETTLEMENT_BATCH';
 END IF;
 SELECT (market.release_state='live' AND world.state='active'
  AND world.opens_at IS NOT NULL AND world.opens_at<=clock_timestamp())
 INTO market_allowed
 FROM airlinerra_game.aircraft_market_control_v1 market
 JOIN public.airlinerra_game_worlds world ON world.id=market.world_id
 WHERE market.world_id=1;
 IF market_allowed IS DISTINCT FROM true THEN RETURN 0; END IF;
 PERFORM pg_advisory_xact_lock(724019,1);
 FOR lot IN SELECT * FROM airlinerra_game.used_aircraft_auction_lots_v1
  WHERE world_id=1 AND status='bidding' AND close_after_utc<=now_utc
   AND (offering_type='purchase' OR (offering_type='lease'
    AND EXISTS(SELECT 1 FROM airlinerra_game.aircraft_market_control_v1 WHERE world_id=1 AND lease_enabled)
    AND lease_months BETWEEN 1 AND 240 AND fixed_lease_deposit_usd>=0))
   AND source_inventory_id IS NULL
   AND source_kind='fictional_game_generated_used_airframe' AND (cabin_snapshot IS NULL OR (cabin_origin='model_default' AND jsonb_typeof(cabin_snapshot)='object')) AND origin_airport_key IS NOT NULL
   AND EXISTS(SELECT 1 FROM airlinerra.aircraft_catalog_configuration_inventory c
    WHERE c.configuration_id=used_aircraft_auction_lots_v1.configuration_id
      AND c.model_catalog_status='service_verified' AND c.civilian_service_status='active'
      AND c.configuration_review_status='verified')
   AND NOT EXISTS(SELECT 1 FROM airlinerra.aircraft_expansion_group3 g
    WHERE g.configuration_id=used_aircraft_auction_lots_v1.configuration_id)
  ORDER BY close_after_utc,listing_id LIMIT p_limit FOR UPDATE SKIP LOCKED
 LOOP
  SELECT * INTO bid FROM airlinerra_game.used_aircraft_auction_bids_v1
  WHERE bid_id=lot.winning_bid_id AND listing_id=lot.listing_id
   AND hold_status='held' FOR UPDATE;
  IF NOT FOUND OR bid.airline_id IS DISTINCT FROM lot.highest_bid_airline_id
   OR bid.registration IS DISTINCT FROM lot.highest_registration THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AUCTION_ESCROW_INCONSISTENT';
  END IF;
  SELECT id,home_airport_key,world_id INTO company
  FROM airlinerra_game.airlines WHERE id=bid.airline_id AND world_id=1
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0001',
   MESSAGE='AUCTION_WINNER_AIRLINE_NOT_AVAILABLE';END IF;
  IF EXISTS (SELECT 1 FROM airlinerra_game.airline_aircraft_inventory i
   WHERE upper(i.registration)=bid.registration) THEN
   RAISE EXCEPTION USING ERRCODE='P0001',
    MESSAGE='AIRCRAFT_REGISTRATION_ALREADY_TAKEN';END IF;
  IF bid.held_usd IS DISTINCT FROM (CASE WHEN lot.offering_type='lease'
   THEN bid.bid_usd+lot.fixed_lease_deposit_usd ELSE bid.bid_usd END) THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AUCTION_ESCROW_INCONSISTENT';END IF;
  paid_upfront:=CASE WHEN lot.offering_type='lease' THEN lot.fixed_lease_deposit_usd ELSE bid.held_usd END;
  recurring:=CASE WHEN lot.offering_type='lease' THEN bid.bid_usd ELSE 0 END;
  INSERT INTO airlinerra_game.aircraft_acquisition_offers_v1(
   world_id,configuration_id,transaction_type,upfront_price_usd,
   recurring_monthly_usd,contract_months,delivery_days,
   offer_status,pricing_basis)
  VALUES(1,lot.configuration_id,lot.offering_type,paid_upfront,recurring,
   CASE WHEN lot.offering_type='lease' THEN lot.lease_months ELSE NULL END,
   5,'retired','USED_AUCTION_SETTLED_GAME_PRICE_V1')
  RETURNING aircraft_acquisition_offers_v1.offer_id INTO offer_id;
  INSERT INTO airlinerra_game.airline_aircraft_inventory(
   airline_id,configuration_id,registration,ownership_type,fleet_status)
  VALUES(bid.airline_id,lot.configuration_id,bid.registration,
   CASE WHEN lot.offering_type='purchase' THEN 'owned' ELSE 'leased' END,'stored')
  RETURNING id INTO fleet_id;
  INSERT INTO airlinerra_game.aircraft_maintenance_state_v1(
   aircraft_inventory_id,airline_id,manufacture_year,
   manufacture_year_basis,condition_pct,condition_basis)
  VALUES(fleet_id,bid.airline_id,lot.manufacture_year,
   'game_generated_used_market_airframe',
   lot.condition_pct,'game_generated_used_market_airframe')
  ON CONFLICT(aircraft_inventory_id) DO NOTHING;
  INSERT INTO airlinerra_game.aircraft_acquisition_orders_v1(
   world_id,airline_id,player_id,request_id,offer_id,
   aircraft_inventory_id,registration,configuration_id,transaction_type,
   paid_upfront_usd,recurring_monthly_usd,contract_months,
   delivery_home_airport_key,delivery_due_at)
  VALUES(1,bid.airline_id,bid.player_id,bid.request_id,offer_id,
   fleet_id,bid.registration,lot.configuration_id,lot.offering_type,
   paid_upfront,recurring,
   CASE WHEN lot.offering_type='lease' THEN lot.lease_months ELSE NULL END,
   company.home_airport_key,clock_timestamp()+interval '5 days')
  RETURNING order_id INTO delivery_order_id;
  INSERT INTO airlinerra_game.aircraft_acquisition_delivery_intents_v1
   (order_id,world_id,airline_id,aircraft_inventory_id,origin_airport_key,destination_airport_key)
  VALUES(delivery_order_id,1,bid.airline_id,fleet_id,lot.origin_airport_key,company.home_airport_key);
  IF lot.offering_type='lease' THEN
   INSERT INTO airlinerra_game.used_aircraft_lease_first_rent_v1(order_id,bid_id,airline_id,upfront_usd,first_rent_usd,held_usd)
   VALUES(delivery_order_id,bid.bid_id,bid.airline_id,paid_upfront,recurring,bid.held_usd);
  END IF;
  UPDATE airlinerra_game.used_aircraft_auction_bids_v1
   SET hold_status='settled' WHERE bid_id=bid.bid_id AND hold_status='held';
  UPDATE airlinerra_game.used_aircraft_auction_lots_v1
   SET status='awarded',awarded_at_utc=clock_timestamp(),
    awarded_airline_id=bid.airline_id,awarded_inventory_id=fleet_id
   WHERE listing_id=lot.listing_id AND status='bidding';
  -- Permanent supply by aircraft model and purchase/lease form:
  -- replace a sold fictional stock with a DISTINCT fictional stock listing.
  INSERT INTO airlinerra_game.used_aircraft_auction_lots_v1(
   world_id,configuration_id,offering_type,manufacture_year,
   condition_pct,next_c_check_in_hours,provisional_new_value_usd,
   opening_bid_usd,min_bid_increment_usd,fixed_lease_deposit_usd,
   lease_months,price_basis,source_kind,seller_id,cabin_origin)
  VALUES(1,lot.configuration_id,lot.offering_type,lot.manufacture_year,
   greatest(35,least(98,lot.condition_pct+2)),
   greatest(100,least(5400,lot.next_c_check_in_hours+107)),
   lot.provisional_new_value_usd,lot.opening_bid_usd,
   lot.min_bid_increment_usd,lot.fixed_lease_deposit_usd,
   lot.lease_months,lot.price_basis,lot.source_kind,lot.seller_id,lot.cabin_origin);
  completed:=completed+1;
 END LOOP;
 RETURN completed;
END;
$function$;
REVOKE ALL ON FUNCTION airlinerra_game.place_used_aircraft_bid_v1(uuid,uuid,uuid,numeric,text,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION airlinerra_game.settle_used_aircraft_auctions_v1(integer) FROM PUBLIC, anon, authenticated;
COMMIT;
