-- Review only: preserve legacy delivery eligibility and admit only recorded
-- private factory lease contracts. Never publish draft offers.
\if :{?air001_delivery_fixture}
\else
BEGIN;
\endif
DO $patch$
DECLARE sig text; preview_sig text; fn regprocedure; src text; marker constant text:='AND approved_offer.offer_status IN (''published'',''retired'')';
 predicate constant text:=$p$AND (
 (approved_offer.offer_status IN ('published','retired') AND approved_offer.pricing_basis LIKE 'AIRLINERRA_GAME_BALANCE_V1:%')
 OR (approved_offer.offer_status IN ('published','retired') AND approved_offer.pricing_basis='AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2' AND o.transaction_type='purchase')
 OR (approved_offer.offer_status='draft' AND approved_offer.pricing_basis='AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2' AND o.transaction_type='lease'
 AND EXISTS(SELECT 1 FROM airlinerra_game.private_factory_lease_contracts_v1 lease_provenance
 WHERE lease_provenance.order_id=o.order_id AND lease_provenance.offer_id=o.offer_id AND lease_provenance.airline_id=o.airline_id
 AND lease_provenance.player_id=o.player_id AND lease_provenance.aircraft_inventory_id=o.aircraft_inventory_id))
)$p$;
 old_basis constant text:='AND approved_offer.pricing_basis LIKE ''AIRLINERRA_GAME_BALANCE_V1:%''';
BEGIN
 IF current_database() NOT IN ('airlinerra_air001_test','airlinerra_disposable','airlinerra_world1_local') OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Local review only'; END IF;
 SELECT CASE WHEN count(*)=1 THEN min(p.oid::regprocedure::text) END INTO preview_sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='airlinerra_game' AND p.proname='section9_owned_aircraft_delivery_position_preview_v1';
 IF preview_sig IS NULL THEN RAISE EXCEPTION 'Missing or ambiguous delivery preview'; END IF;
 FOREACH sig IN ARRAY ARRAY['airlinerra_game.section9_capture_approved_delivery_position_v1(uuid,uuid)','airlinerra_game.section9_sync_approved_delivery_positions_v1(integer)',preview_sig] LOOP
 fn:=to_regprocedure(sig);
 IF fn IS NULL THEN RAISE EXCEPTION 'Missing delivery function %',sig; END IF;
 src:=pg_get_functiondef(fn);
 IF length(src)-length(replace(src,marker,''))<>length(marker) OR length(src)-length(replace(src,old_basis,''))<>length(old_basis) THEN RAISE EXCEPTION 'Delivery predicate drift %',sig; END IF;
 EXECUTE replace(replace(src,old_basis,''),marker,predicate);
 END LOOP;
END $patch$;
\if :{?air001_delivery_fixture}
\ir test-air-001-private-lease-delivery-assertions.sql
\endif
ROLLBACK;

