-- Review only. Extend the existing approval/position readers with verified
-- acquisition ferry outcomes. Does not approve inspections or enable flight.
BEGIN;
CREATE FUNCTION airlinerra_game.acquisition_ferry_delivery_verified_v1(p_order uuid)
 RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 SELECT EXISTS(
 SELECT 1 FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 i
 JOIN airlinerra_game.aircraft_acquisition_orders_v1 o USING(order_id)
 WHERE i.order_id=p_order AND i.status='ferry_arrived' AND o.order_status='delivered_pending_inspection'
 AND i.airline_id=o.airline_id AND i.aircraft_inventory_id=o.aircraft_inventory_id AND i.world_id=o.world_id
 AND i.destination_airport_key=o.delivery_home_airport_key
 AND (
  (i.origin_airport_key=i.destination_airport_key AND i.quote->>'status'='already_at_destination'
   AND NOT EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_legs_v1 l WHERE l.order_id=i.order_id))
  OR (EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_legs_v1 l
       JOIN airlinerra_game.section9_operated_flight_movements_v1 m ON m.acquisition_ferry_leg_id=l.id
       AND m.aircraft_inventory_id=o.aircraft_inventory_id AND m.airline_id=o.airline_id AND m.phase='arrived'
       AND m.destination_airport_key=i.destination_airport_key AND m.actual_event_utc=l.arrival_utc
       JOIN airlinerra_game.airline_ledger e ON e.id=l.expense_ledger_id AND e.airline_id=o.airline_id AND e.entry_kind='EXPENSE' AND e.amount_usd=-l.cost_usd
       WHERE l.order_id=i.order_id AND l.status='arrived' AND l.destination_airport_key=i.destination_airport_key
       AND l.leg_number=(SELECT max(x.leg_number) FROM airlinerra_game.acquisition_ferry_legs_v1 x WHERE x.order_id=i.order_id))
   AND NOT EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_legs_v1 l WHERE l.order_id=i.order_id AND l.status<>'arrived'))
 ))
$fn$;
REVOKE ALL ON FUNCTION airlinerra_game.acquisition_ferry_delivery_verified_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE src text;sig text;marker constant text:='AND approved_offer.offer_status IN (''published'',''retired'')';
 basis constant text:='AND approved_offer.pricing_basis LIKE ''AIRLINERRA_GAME_BALANCE_V1:%''';
 replacement constant text:=$r$AND (
 (approved_offer.offer_status IN ('published','retired') AND approved_offer.pricing_basis LIKE 'AIRLINERRA_GAME_BALANCE_V1:%')
 OR (approved_offer.offer_status IN ('published','retired','draft')
 AND approved_offer.pricing_basis IN ('AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2','USED_AUCTION_SETTLED_GAME_PRICE_V1')
 AND airlinerra_game.acquisition_ferry_delivery_verified_v1(o.order_id))
 )$r$;
BEGIN
 FOREACH sig IN ARRAY ARRAY['airlinerra_game.section9_capture_approved_delivery_position_v1(uuid,uuid)',
 'airlinerra_game.section9_sync_approved_delivery_positions_v1(integer)',
 'airlinerra_game.section9_owned_aircraft_delivery_position_preview_v1(uuid,uuid,uuid,date,integer)'] LOOP
  src:=pg_get_functiondef(sig::regprocedure);
  IF length(src)-length(replace(src,marker,''))<>length(marker) OR length(src)-length(replace(src,basis,''))<>length(basis)
   THEN RAISE EXCEPTION 'Delivery anchor definition drift: %',sig;END IF;
  EXECUTE replace(replace(src,basis,''),marker,replacement);
 END LOOP;
END $patch$;
COMMIT;
