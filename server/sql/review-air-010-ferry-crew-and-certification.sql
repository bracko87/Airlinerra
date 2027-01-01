-- Local World 1 only. Use the existing game flight-deck crew policy and supplier
-- rates, with no passenger cabin crew or revenue on a ferry flight.
\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'airlinerra_world1_local' OR current_user<>'postgres'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
  RAISE EXCEPTION 'AIR010 requires the dedicated local World 1 database';
 END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE status='pending' AND quote->>'excludesCrew' IS DISTINCT FROM 'false') THEN
  RAISE EXCEPTION 'Complete or review existing pre-AIR010 pending ferry reservations before upgrading';
 END IF;
END $guard$;
-- EASA TCDSN A.084 issue 22, 22 June 2026: B1403 and B1404.
-- Match the current catalogue reference (not an individual used-aircraft
-- registration). Older engine, mass and modification variants are not inferred.
UPDATE airlinerra_game.section5_icao_aircraft_certification_v2 c
SET official_icao_chapter=14,noise_certificate_status='CERTIFICATE_CONFIGURATION_MATCHED',
 certification_match_basis='EASA_TCDSN_GAME_MODEL_ENGINE_MASS_REFERENCE_NOT_TAIL',
 certifying_body='EASA',certificate_reference='TCDSN A.084 Issue 22, '||v.record_no,
 certified_engine_or_variant=v.certified_type||' / PW127XT-M / 568F-1 / no additional modification',
 certified_mtow_kg=v.mtow,cumulative_margin_to_ch3_epndb=NULL,
 evidence_url='https://www.easa.europa.eu/da/downloads/8249/en',evidence_checked_on=DATE '2027-01-01',
 airframe_registration_specific=false,
 candidate_note='Current game factory reference only; actual tail, older engines and other modifications not certified by this match.'
FROM (VALUES (27::bigint,'ATR 42-600','ATR 42-500','B1403',18600,18300),
             (28::bigint,'ATR 72-600','ATR 72-212A','B1404',23000,22350)) v(id,model,certified_type,record_no,mtow,mlw)
JOIN airlinerra.aircraft_catalog_configuration_inventory a ON a.configuration_id=v.id
WHERE c.configuration_id=v.id AND c.model_name=v.model
 AND c.noise_certificate_status='MANUFACTURER_MODEL_REPORTED'
 AND c.engine_option_in_catalog LIKE 'Pratt & Whitney Canada PW127XT-M (2026 ATR manufacturer reference;%'
 AND a.engine_option=c.engine_option_in_catalog AND a.mtow_kg=v.mtow AND a.mlw_kg=v.mlw;

-- The separately catalogued older PW127M reference has its own record. Do not
-- apply it to a different engine or the factory freighter modification.
UPDATE airlinerra_game.section5_icao_aircraft_certification_v2 c
SET official_icao_chapter=14,noise_certificate_status='CERTIFICATE_CONFIGURATION_MATCHED',
 certification_match_basis='EASA_TCDSN_GAME_MODEL_ENGINE_MASS_REFERENCE_NOT_TAIL',
 certifying_body='EASA',certificate_reference='TCDSN A.084 Issue 22, B1214',
 certified_engine_or_variant='ATR 72-212A / PW127M / 568F-1 / no additional modification',
 certified_mtow_kg=23000,cumulative_margin_to_ch3_epndb=NULL,
 evidence_url='https://www.easa.europa.eu/da/downloads/8249/en',evidence_checked_on=DATE '2027-01-01',
 airframe_registration_specific=false,
 candidate_note='Game reference PW127M only, EASA record B1214 note 3; not an individual airframe certificate.'
FROM airlinerra.aircraft_catalog_configuration_inventory a
WHERE c.configuration_id=203 AND a.configuration_id=c.configuration_id AND c.model_name='ATR 72-600'
 AND c.noise_certificate_status='CERTIFICATE_NOT_VERIFIED' AND c.engine_option_in_catalog='PW127M'
 AND a.engine_option=c.engine_option_in_catalog AND a.mtow_kg=23000 AND a.mlw_kg=22350;

CREATE OR REPLACE FUNCTION airlinerra_game.quote_acquisition_ferry_crew_v1(p_configuration bigint,p_minutes integer)
 RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $fn$
DECLARE req jsonb; seats integer; cap numeric; fo numeric; ncap integer; nfo integer; cost numeric;
BEGIN
 SELECT reference_seats INTO seats FROM airlinerra_game.section9_flight_crew_model_policy_v1 WHERE configuration_id=p_configuration;
 req:=airlinerra_game.section9_flight_crew_requirements_v1(p_configuration,seats,p_minutes);
 SELECT hourly_usd INTO cap FROM airlinerra_game.section9_external_crew_rate_v1 WHERE role='captain';
 SELECT hourly_usd INTO fo FROM airlinerra_game.section9_external_crew_rate_v1 WHERE role='first_officer';
 IF req->>'status' IS DISTINCT FROM 'game_flight_crew_requirements' OR cap IS NULL OR fo IS NULL OR cap<=0 OR fo<=0
 THEN RETURN jsonb_build_object('status','ferry_crew_quote_missing'); END IF;
 ncap:=(req->>'captains')::integer; nfo:=(req->>'firstOfficers')::integer;
 IF ncap IS NULL OR nfo IS NULL OR ncap NOT BETWEEN 1 AND 2 OR nfo NOT BETWEEN 1 AND 2
 THEN RETURN jsonb_build_object('status','ferry_crew_quote_missing'); END IF;
 cost:=airlinerra_game.section9_external_crew_cost_v1(ncap,nfo,0,cap,fo,0,p_minutes);
 RETURN jsonb_build_object('status','ferry_crew_quote','basis','supplier_flight_deck_game_rate',
 'qualificationGroup',req->>'qualificationGroup','captains',ncap,'firstOfficers',nfo,'cabinCrew',0,
 'captainHourlyUsd',cap,'firstOfficerHourlyUsd',fo,'billableMinutes',p_minutes,'crewCostUsd',cost);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.quote_acquisition_ferry_crew_v1(bigint,integer) FROM PUBLIC,anon,authenticated,service_role;
DO $patch$
DECLARE src text; updated text;
BEGIN
 src:=pg_get_functiondef('airlinerra_game.quote_acquisition_transfer_v1(bigint,smallint,text,text)'::regprocedure);
 IF position('quote_acquisition_ferry_crew_v1' IN src)=0 THEN
  updated:=replace(src,'fees numeric;lines jsonb;','fees numeric;lines jsonb;crew jsonb;');
  updated:=replace(updated,'''already_at_destination'',''directOperatingCostUsd'',0,','''already_at_destination'',''directOperatingCostUsd'',0,''crewCostUsd'',0,''excludesCrew'',false,');
  updated:=replace(updated,'RETURN jsonb_build_object(''status'',''direct_transfer_quote''',
   'crew:=airlinerra_game.quote_acquisition_ferry_crew_v1(p_configuration,(phases->>''totalMinutes'')::integer);
 IF crew->>''status'' IS DISTINCT FROM ''ferry_crew_quote'' THEN RETURN crew; END IF;
 RETURN jsonb_build_object(''status'',''direct_transfer_quote''');
  updated:=replace(updated,'''directOperatingCostUsd'',fees+fuel_cost,','''directOperatingCostUsd'',fees+fuel_cost+(crew->>''crewCostUsd'')::numeric,''crewCostUsd'',(crew->>''crewCostUsd'')::numeric,''crew'',crew,');
  updated:=replace(updated,'''excludesCrew'',true','''excludesCrew'',false');
  IF updated=src OR position('crew jsonb;' IN updated)=0 OR position('fees+fuel_cost+(crew' IN updated)=0 OR position('quote_acquisition_ferry_crew_v1' IN updated)=0
  THEN RAISE EXCEPTION 'Direct quote definition drift';END IF;
  EXECUTE updated;
 END IF;
 src:=pg_get_functiondef('airlinerra_game.quote_acquisition_transfer_route_v1(bigint,smallint,text,text)'::regprocedure);
 IF position('crew_cost numeric' IN src)=0 THEN
  updated:=replace(src,'fuel_cost numeric:=0; airport_fees numeric:=0;','fuel_cost numeric:=0; airport_fees numeric:=0; crew_cost numeric:=0;');
  updated:=replace(updated,'airport_fees:=airport_fees+(direct->>''airportFeesUsd'')::numeric;','airport_fees:=airport_fees+(direct->>''airportFeesUsd'')::numeric;crew_cost:=crew_cost+(direct->>''crewCostUsd'')::numeric;');
  updated:=replace(updated,'airport_fees:=airport_fees+(leg->>''airportFeesUsd'')::numeric;','airport_fees:=airport_fees+(leg->>''airportFeesUsd'')::numeric;crew_cost:=crew_cost+(leg->>''crewCostUsd'')::numeric;');
  updated:=replace(updated,'''airportFeesUsd'',airport_fees,','''airportFeesUsd'',airport_fees,''crewCostUsd'',crew_cost,');
  updated:=replace(updated,'''excludesCrew'',true','''excludesCrew'',false');
  IF updated=src OR position('crew_cost numeric' IN updated)=0 OR position('crew_cost:=crew_cost+(leg' IN updated)=0 OR position('crew_cost:=crew_cost+(direct' IN updated)=0
  THEN RAISE EXCEPTION 'Route quote definition drift';END IF;
  EXECUTE updated;
 END IF;
 src:=pg_get_functiondef('airlinerra_game.advance_acquisition_ferry_leg_v1(uuid)'::regprocedure);
 IF position('ferry_crew_quote_missing' IN src)=0 THEN
  updated:=replace(src,'  IF NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_activation_release_policy_v1 a',
   '  IF l.quote->>''excludesCrew'' IS DISTINCT FROM ''false''
   OR l.quote->''crew''->>''status'' IS DISTINCT FROM ''ferry_crew_quote''
   OR (l.quote->>''crewCostUsd'')::numeric IS NULL OR (l.quote->>''crewCostUsd'')::numeric<=0
   OR l.cost_usd IS DISTINCT FROM ((l.quote->>''crewCostUsd'')::numeric+(l.quote->>''fuelCostUsd'')::numeric+(l.quote->>''airportFeesUsd'')::numeric)
   THEN RETURN jsonb_build_object(''status'',''ferry_crew_quote_missing'');END IF;
  IF NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_activation_release_policy_v1 a');
  IF updated=src THEN RAISE EXCEPTION 'Ferry departure definition drift';END IF;
  EXECUTE updated;
 END IF;
END $patch$;
-- Refresh old quote-only intents. No reservations, ledger or movement records are changed.
UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1
 SET status='awaiting_transfer_planning',quote=NULL,last_planned_at=NULL
 WHERE status='quoted' AND quote->>'excludesCrew' IS DISTINCT FROM 'false';
COMMIT;
