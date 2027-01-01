-- AIR-007: local full-schema acquisition generalization. Never run on hosted Supabase.
BEGIN;
DO $guard$ BEGIN
 IF current_database()<>'airlinerra_world1_local' OR current_user<>'postgres'
  OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
  RAISE EXCEPTION 'AIR007 requires the dedicated local World 1 database';
 END IF;
END $guard$;

-- National marks are game reference data, not a guessed ISO prefix. Serbia is
-- the currently approved mark and the only current World 1 airline country.
CREATE TABLE airlinerra_game.world1_aircraft_registration_prefixes_v1(
 country_iso text PRIMARY KEY CHECK(country_iso ~ '^[A-Z]{2}$'),
 registration_prefix text NOT NULL CHECK(registration_prefix ~ '^[A-Z0-9]{1,5}-$')
);
ALTER TABLE airlinerra_game.world1_aircraft_registration_prefixes_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.world1_aircraft_registration_prefixes_v1 FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO airlinerra_game.world1_aircraft_registration_prefixes_v1 VALUES('RS','YU-');

CREATE FUNCTION airlinerra_game.assert_world1_acquisition_owner_v1(p_player uuid,p_airline uuid)
 RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 IF p_player IS NULL OR p_airline IS NULL OR NOT EXISTS(
  SELECT 1 FROM airlinerra_game.airlines a
  JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id AND w.player_id=a.owner_player_id
  JOIN public.airlinerra_game_worlds g ON g.id=a.world_id
  WHERE a.id=p_airline AND a.owner_player_id=p_player AND a.world_id=1
   AND w.state='active' AND g.state='active') THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='AIRLINE_NOT_OWNED_BY_VERIFIED_PLAYER';
 END IF;
END $fn$;
CREATE FUNCTION airlinerra_game.assert_world1_acquisition_market_v1(p_lease boolean)
 RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.aircraft_market_control_v1 m
 JOIN public.airlinerra_game_worlds w ON w.id=m.world_id
 WHERE m.world_id=1 AND m.release_state='live' AND w.state='active'
 AND w.opens_at<=clock_timestamp() AND (NOT p_lease OR m.lease_enabled)) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AIRCRAFT_MARKET_NOT_OPEN';
 END IF;
END $fn$;
CREATE FUNCTION airlinerra_game.allocate_world1_registration_v1(p_player uuid,p_airline uuid)
 RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE mark text; assigned text;
BEGIN
 PERFORM airlinerra_game.assert_world1_acquisition_owner_v1(p_player,p_airline);
 PERFORM pg_advisory_xact_lock(724019,1);
 SELECT DISTINCT r.registration_prefix INTO STRICT mark
 FROM airlinerra_game.airlines a
 JOIN airlinerra.airport_game_world1_registration_source s ON s.world_id=a.world_id AND s.airport_key=a.home_airport_key
 JOIN airlinerra_game.world1_aircraft_registration_prefixes_v1 r ON r.country_iso=s.country_iso
 WHERE a.id=p_airline AND a.owner_player_id=p_player;
 SELECT candidate INTO assigned FROM (
 SELECT n,mark||chr(65+n/676)||chr(65+(n/26)%26)||chr(65+n%26) AS candidate
 FROM generate_series(0,17575) n) candidates
 WHERE NOT EXISTS(SELECT 1 FROM airlinerra_game.airline_aircraft_inventory i WHERE upper(i.registration)=candidate)
 AND NOT EXISTS(SELECT 1 FROM airlinerra_game.used_aircraft_auction_lots_v1 l WHERE l.status='bidding' AND upper(l.highest_registration)=candidate)
 ORDER BY n LIMIT 1;
 IF assigned IS NULL THEN RAISE EXCEPTION 'AIRCRAFT_REGISTRATION_EXHAUSTED'; END IF;
 RETURN assigned;
EXCEPTION WHEN no_data_found OR too_many_rows THEN
 RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='AIRCRAFT_REGISTRATION_COUNTRY_NOT_CONFIGURED';
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.assert_world1_acquisition_owner_v1(uuid,uuid),airlinerra_game.assert_world1_acquisition_market_v1(boolean),airlinerra_game.allocate_world1_registration_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve existing entry points for current services and loan payoff checks.
CREATE OR REPLACE FUNCTION airlinerra_game.assert_private_factory_lease_owner_v1(p_player_id uuid,p_airline_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
BEGIN
 PERFORM airlinerra_game.assert_world1_acquisition_owner_v1(p_player_id,p_airline_id);
END $fn$;
CREATE OR REPLACE FUNCTION airlinerra_game.assert_private_factory_credit_owner_v1(p_player_id uuid,p_airline_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
BEGIN
 PERFORM airlinerra_game.assert_world1_acquisition_owner_v1(p_player_id,p_airline_id);
END $fn$;
-- Abort the entire transaction on definition drift rather than weakening a
-- different function. Normalize CRLF only; all unrelated SQL remains unchanged.
CREATE FUNCTION pg_temp.air007_replace_once(p_function regprocedure,p_old text,p_new text)
 RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE src text;
BEGIN
 src:=pg_get_functiondef(p_function);
 -- Windows checkout/restore may use CRLF whereas PostgreSQL's saved body
 -- uses LF (or vice versa). Ignore only the CRLF encoding difference.
 src:=replace(src,chr(13)||chr(10),chr(10));
 p_old:=replace(p_old,chr(13)||chr(10),chr(10));
 p_new:=replace(p_new,chr(13)||chr(10),chr(10));
 IF length(src)-length(replace(src,p_old,''))<>length(p_old) THEN
  RAISE EXCEPTION 'AIR007 function definition drift: %',p_function;
 END IF;
 EXECUTE replace(src,p_old,p_new);
END $fn$;
SELECT pg_temp.air007_replace_once('airlinerra_game.order_new_factory_aircraft_auto_v3(uuid,uuid,uuid,uuid)'::regprocedure,
$old$ IF NOT EXISTS (
 SELECT 1 FROM airlinerra_game.airlines a
 JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id AND w.player_id=a.owner_player_id
 JOIN airlinerra_game.private_factory_purchase_v1 t ON t.airline_id=a.id AND t.player_id=a.owner_player_id
 WHERE a.id=p_airline_id AND a.owner_player_id=p_player_id AND a.world_id=1
 AND w.state='active' AND t.expires_at>clock_timestamp()
 AND a.id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1'::uuid
 ) THEN
 RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_PURCHASE_NOT_AUTHORIZED';
 END IF;$old$,
$new$ PERFORM airlinerra_game.assert_world1_acquisition_owner_v1(p_player_id,p_airline_id);
 PERFORM airlinerra_game.assert_world1_acquisition_market_v1(false);$new$);

SELECT pg_temp.air007_replace_once('airlinerra_game.order_new_factory_aircraft_bulk_v1(uuid,uuid,uuid,uuid,integer)'::regprocedure,
$old$ IF NOT EXISTS (SELECT 1 FROM airlinerra_game.airlines a
 JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id AND w.player_id=a.owner_player_id
 JOIN airlinerra_game.private_factory_purchase_v1 t ON t.airline_id=a.id AND t.player_id=a.owner_player_id
 WHERE a.id=p_airline_id AND a.owner_player_id=p_player_id AND a.world_id=1
 AND w.state='active' AND t.expires_at>clock_timestamp()
 AND a.id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1'::uuid) THEN
 RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_PURCHASE_NOT_AUTHORIZED';
 END IF;$old$,
$new$ PERFORM airlinerra_game.assert_world1_acquisition_owner_v1(p_player_id,p_airline_id);
 PERFORM airlinerra_game.assert_world1_acquisition_market_v1(false);$new$);

SELECT pg_temp.air007_replace_once('airlinerra_game.order_new_factory_aircraft_auto_v3(uuid,uuid,uuid,uuid)'::regprocedure,
$old$ SELECT candidate INTO p_registration FROM (
 SELECT n, 'YU-'||chr(65+n/676)||chr(65+(n/26)%26)||chr(65+n%26) AS candidate
 FROM generate_series(0,17575) n
 ) candidates
 WHERE NOT EXISTS (SELECT 1 FROM airlinerra_game.airline_aircraft_inventory i WHERE upper(i.registration)=candidate)
 AND NOT EXISTS (SELECT 1 FROM airlinerra_game.used_aircraft_auction_lots_v1 l WHERE l.status='bidding' AND upper(l.highest_registration)=candidate)
 ORDER BY n LIMIT 1;
$old$,
$new$ p_registration:=airlinerra_game.allocate_world1_registration_v1(p_player_id,p_airline_id);
$new$);

SELECT pg_temp.air007_replace_once('airlinerra_game.order_private_factory_lease_v1(uuid,uuid,uuid,uuid)'::regprocedure,
$old$ SELECT candidate INTO p_registration FROM (
 SELECT n, 'YU-'||chr(65+n/676)||chr(65+(n/26)%26)||chr(65+n%26) AS candidate
 FROM generate_series(0,17575) n
 ) candidates
 WHERE NOT EXISTS (SELECT 1 FROM airlinerra_game.airline_aircraft_inventory i WHERE upper(i.registration)=candidate)
 AND NOT EXISTS (SELECT 1 FROM airlinerra_game.used_aircraft_auction_lots_v1 l WHERE l.status='bidding' AND upper(l.highest_registration)=candidate)
 ORDER BY n LIMIT 1;
$old$,
$new$ p_registration:=airlinerra_game.allocate_world1_registration_v1(p_player_id,p_airline_id);
$new$);

SELECT pg_temp.air007_replace_once('airlinerra_game.order_private_factory_credit_v1(uuid,uuid,uuid,uuid,integer,bigint)'::regprocedure,
$old$ SELECT candidate INTO p_registration FROM (
 SELECT n, 'YU-'||chr(65+n/676)||chr(65+(n/26)%26)||chr(65+n%26) AS candidate
 FROM generate_series(0,17575) n
 ) candidates
 WHERE NOT EXISTS (SELECT 1 FROM airlinerra_game.airline_aircraft_inventory i WHERE upper(i.registration)=candidate)
 AND NOT EXISTS (SELECT 1 FROM airlinerra_game.used_aircraft_auction_lots_v1 l WHERE l.status='bidding' AND upper(l.highest_registration)=candidate)
 ORDER BY n LIMIT 1;
$old$,
$new$ p_registration:=airlinerra_game.allocate_world1_registration_v1(p_player_id,p_airline_id);
$new$);

SELECT pg_temp.air007_replace_once('airlinerra_game.order_private_factory_lease_v1(uuid,uuid,uuid,uuid)'::regprocedure,
$old$ IF (SELECT count(*) FROM airlinerra_game.private_factory_lease_contracts_v1 c WHERE c.airline_id=p_airline_id)>=2 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_LEASE_TEST_LIMIT_REACHED'; END IF;$old$,
$new$ -- No temporary per-airline contract cap. Funds and offer validity are checked below.$new$);

SELECT pg_temp.air007_replace_once('airlinerra_game.order_private_factory_lease_v1(uuid,uuid,uuid,uuid)'::regprocedure,
$old$ PERFORM airlinerra_game.assert_private_factory_lease_owner_v1(p_player_id,p_airline_id);$old$,
$new$ PERFORM airlinerra_game.assert_private_factory_lease_owner_v1(p_player_id,p_airline_id);
 PERFORM airlinerra_game.assert_world1_acquisition_market_v1(true);$new$);

SELECT pg_temp.air007_replace_once('airlinerra_game.order_private_factory_credit_v1(uuid,uuid,uuid,uuid,integer,bigint)'::regprocedure,
$old$ IF EXISTS(SELECT 1 FROM airlinerra_game.private_factory_credit_contracts_v1 c WHERE c.airline_id=p_airline_id) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_CREDIT_TEST_LIMIT_REACHED'; END IF;$old$,
$new$ -- No temporary per-airline contract cap. Funds and offer validity are checked below.$new$);

SELECT pg_temp.air007_replace_once('airlinerra_game.order_private_factory_credit_v1(uuid,uuid,uuid,uuid,integer,bigint)'::regprocedure,
$old$ PERFORM airlinerra_game.assert_private_factory_credit_owner_v1(p_player_id,p_airline_id);
 IF p_request_id IS NULL OR p_offer_id IS NULL OR p_months IS NULL OR p_months NOT IN(12,24,36,60,120) OR p_expected_price_cents IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_FACTORY_CREDIT_REQUEST'; END IF;$old$,
$new$ PERFORM airlinerra_game.assert_private_factory_credit_owner_v1(p_player_id,p_airline_id);
 PERFORM airlinerra_game.assert_world1_acquisition_market_v1(false);
 IF p_request_id IS NULL OR p_offer_id IS NULL OR p_months IS NULL OR p_months NOT IN(12,24,36,60,120) OR p_expected_price_cents IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_FACTORY_CREDIT_REQUEST'; END IF;$new$);

-- Remove only the lifetime single-airline uniqueness constraint. Keep unique
-- aircraft, order and request provenance intact.
ALTER TABLE airlinerra_game.private_factory_credit_contracts_v1
 DROP CONSTRAINT private_factory_credit_contracts_v1_airline_id_key;
DROP FUNCTION pg_temp.air007_replace_once(regprocedure,text,text);
-- No market activation, delivery hold removal or permission changes here.
COMMIT;

