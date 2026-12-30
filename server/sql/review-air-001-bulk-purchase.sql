-- AIR-001 bulk private purchase review; install only after local tests.
BEGIN;
CREATE TABLE IF NOT EXISTS airlinerra_game.private_factory_bulk_requests_v1 (
 airline_id uuid NOT NULL, request_id uuid NOT NULL, player_id uuid NOT NULL,
 offer_id uuid NOT NULL, quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 10),
 receipt jsonb, PRIMARY KEY(airline_id,request_id)
);
ALTER TABLE airlinerra_game.private_factory_bulk_requests_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.private_factory_bulk_requests_v1 FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION airlinerra_game.order_new_factory_aircraft_bulk_v1(
 p_player_id uuid,p_airline_id uuid,p_offer_id uuid,p_request_id uuid,p_quantity integer
) RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog,airlinerra_game AS $fn$
DECLARE prior record; item jsonb; items jsonb:='[]'::jsonb; total numeric:=0; idx integer; result jsonb;
BEGIN
 IF p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 10 OR p_request_id IS NULL OR p_offer_id IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_FACTORY_BULK_ORDER';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM airlinerra_game.airlines a
 JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id AND w.player_id=a.owner_player_id
 JOIN airlinerra_game.private_factory_purchase_v1 t ON t.airline_id=a.id AND t.player_id=a.owner_player_id
 WHERE a.id=p_airline_id AND a.owner_player_id=p_player_id AND a.world_id=1
 AND w.state='active' AND t.expires_at>clock_timestamp()
 AND a.id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1'::uuid) THEN
 RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_PURCHASE_NOT_AUTHORIZED';
 END IF;
 PERFORM pg_advisory_xact_lock(724019,1);
 SELECT * INTO prior FROM airlinerra_game.private_factory_bulk_requests_v1
 WHERE airline_id=p_airline_id AND request_id=p_request_id;
 IF FOUND THEN
  IF prior.player_id IS DISTINCT FROM p_player_id OR prior.offer_id IS DISTINCT FROM p_offer_id OR prior.quantity IS DISTINCT FROM p_quantity OR prior.receipt IS NULL THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ACQUISITION_IDEMPOTENCY_KEY_REUSED';
  END IF;
  RETURN prior.receipt||jsonb_build_object('replayed',true);
 END IF;
 INSERT INTO airlinerra_game.private_factory_bulk_requests_v1(airline_id,request_id,player_id,offer_id,quantity)
 VALUES(p_airline_id,p_request_id,p_player_id,p_offer_id,p_quantity);
 FOR idx IN 1..p_quantity LOOP
  item:=airlinerra_game.order_new_factory_aircraft_auto_v3(p_player_id,p_airline_id,p_offer_id,gen_random_uuid());
  IF item->>'aircraftInventoryId' IS NULL OR item->>'registration' IS NULL OR item->>'paidUpfrontUsd' IS NULL OR coalesce((item->>'replayed')::boolean,false) THEN
   RAISE EXCEPTION 'Invalid bulk acquisition receipt';
  END IF;
  total:=total+(item->>'paidUpfrontUsd')::numeric;
  items:=items||jsonb_build_array(item);
 END LOOP;
 result:=jsonb_build_object('quantity',p_quantity,'aircraft',items,'paidUpfrontUsd',total,'replayed',false);
 UPDATE airlinerra_game.private_factory_bulk_requests_v1 SET receipt=result WHERE airline_id=p_airline_id AND request_id=p_request_id;
 RETURN result;
END;
$fn$;
REVOKE ALL ON FUNCTION airlinerra_game.order_new_factory_aircraft_bulk_v1(uuid,uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated;
COMMIT;
