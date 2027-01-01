-- Review only. Uses real game airport coordinates and the AIR-004 quote.
-- A routing estimate is not a departure reservation or arrival certificate.
BEGIN;
CREATE OR REPLACE FUNCTION airlinerra_game.acquisition_route_distance_km_v1(
 a_lat double precision,a_lon double precision,b_lat double precision,b_lon double precision)
 RETURNS double precision LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $fn$
 SELECT 6371.0088*acos(least(1.0,greatest(-1.0,sin(radians(a_lat))*sin(radians(b_lat))
 +cos(radians(a_lat))*cos(radians(b_lat))*cos(radians(b_lon-a_lon)))))
$fn$;
REVOKE ALL ON FUNCTION airlinerra_game.acquisition_route_distance_km_v1(double precision,double precision,double precision,double precision) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION airlinerra_game.quote_acquisition_transfer_route_v1(
 p_configuration bigint,p_world smallint,p_origin text,p_destination text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $route$
DECLARE direct jsonb;leg jsonb;legs jsonb:='[]'; aircraft record; current_pos record; dest record; candidate record;
 current_key text:=p_origin; visited text[]:=ARRAY[p_origin];remaining double precision; chosen boolean; total numeric:=0; minutes integer:=0;
 fuel_cost numeric:=0; airport_fees numeric:=0;
BEGIN
 direct:=airlinerra_game.quote_acquisition_transfer_v1(p_configuration,p_world,p_origin,p_destination);
 IF direct->>'status' IS DISTINCT FROM 'intermediate_stop_required' THEN RETURN direct;END IF;
 SELECT range_km,takeoff_runway_m,landing_runway_m INTO aircraft FROM airlinerra.aircraft_catalog_configuration_inventory WHERE configuration_id=p_configuration;
 SELECT latitude_deg,longitude_deg INTO dest FROM airlinerra_game.airport_reference_profiles WHERE world_id=p_world AND airport_key=p_destination;
 IF dest.latitude_deg IS NULL OR dest.longitude_deg IS NULL THEN RETURN jsonb_build_object('status','coordinates_unavailable');END IF;
 -- Bounded progressive routing. At each hop try the best 24 suitable
 -- candidates that make positive progress; actual reserve-aware leg quote
 -- must pass. If this heuristic cannot find a route, keep the plan blocked.
 FOR hop IN 1..8 LOOP
  direct:=airlinerra_game.quote_acquisition_transfer_v1(p_configuration,p_world,current_key,p_destination);
  IF direct->>'status'='direct_transfer_quote' THEN
   legs:=legs||jsonb_build_array(direct);total:=total+(direct->>'directOperatingCostUsd')::numeric;
   minutes:=minutes+(direct->'phases'->>'totalMinutes')::integer;
   fuel_cost:=fuel_cost+(direct->>'fuelCostUsd')::numeric;airport_fees:=airport_fees+(direct->>'airportFeesUsd')::numeric;
   RETURN jsonb_build_object('status','multileg_transfer_quote','origin',p_origin,'destination',p_destination,
    'legs',legs,'legCount',jsonb_array_length(legs),'flightMinutes',minutes,
    'directOperatingCostUsd',total,'fuelCostUsd',fuel_cost,'airportFeesUsd',airport_fees,
    'dispatchAuthorized',false,'ledgerPosted',false,'excludesCrew',true,'excludesStopTurnaround',true);
  END IF;
  IF direct->>'status' IS DISTINCT FROM 'intermediate_stop_required' OR hop=8 THEN EXIT;END IF;
  SELECT latitude_deg,longitude_deg INTO current_pos FROM airlinerra_game.airport_reference_profiles WHERE world_id=p_world AND airport_key=current_key;
  IF current_pos.latitude_deg IS NULL OR current_pos.longitude_deg IS NULL THEN EXIT;END IF;
  remaining:=airlinerra_game.acquisition_route_distance_km_v1(current_pos.latitude_deg::float8,current_pos.longitude_deg::float8,dest.latitude_deg::float8,dest.longitude_deg::float8);
  chosen:=false;
  FOR candidate IN
   SELECT r.airport_key,dist.to_dest
   FROM airlinerra_game.airport_player_game_roster_v1 r
   JOIN airlinerra_game.airport_reference_profiles a ON a.world_id=r.world_id AND a.airport_key=r.airport_key
   CROSS JOIN LATERAL (SELECT
    airlinerra_game.acquisition_route_distance_km_v1(current_pos.latitude_deg::float8,current_pos.longitude_deg::float8,a.latitude_deg::float8,a.longitude_deg::float8) AS from_here,
    airlinerra_game.acquisition_route_distance_km_v1(a.latitude_deg::float8,a.longitude_deg::float8,dest.latitude_deg::float8,dest.longitude_deg::float8) AS to_dest) dist
   WHERE r.world_id=p_world AND r.dispatch_eligible_by_airport_admission AND r.game_remote_stands>0
   AND r.game_runway_length_m>=greatest(aircraft.takeoff_runway_m,aircraft.landing_runway_m)
   AND r.airport_key<>p_destination AND NOT(r.airport_key=ANY(visited))
   AND dist.from_here>0 AND dist.from_here<=aircraft.range_km AND dist.to_dest<remaining
   ORDER BY dist.to_dest,r.airport_key LIMIT 24
  LOOP
   leg:=airlinerra_game.quote_acquisition_transfer_v1(p_configuration,p_world,current_key,candidate.airport_key);
   IF leg->>'status' IS DISTINCT FROM 'direct_transfer_quote' THEN CONTINUE;END IF;
   legs:=legs||jsonb_build_array(leg);total:=total+(leg->>'directOperatingCostUsd')::numeric;
   minutes:=minutes+(leg->'phases'->>'totalMinutes')::integer;
   fuel_cost:=fuel_cost+(leg->>'fuelCostUsd')::numeric;airport_fees:=airport_fees+(leg->>'airportFeesUsd')::numeric;
   current_key:=candidate.airport_key;visited:=array_append(visited,current_key);chosen:=true;EXIT;
  END LOOP;
  IF NOT chosen THEN EXIT;END IF;
 END LOOP;
 RETURN jsonb_build_object('status','no_verified_transfer_route','origin',p_origin,'destination',p_destination,
  'dispatchAuthorized',false,'ledgerPosted',false);
END $route$;
REVOKE ALL ON FUNCTION airlinerra_game.quote_acquisition_transfer_route_v1(bigint,smallint,text,text) FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE src text;
BEGIN
 src:=pg_get_functiondef('airlinerra_game.plan_acquisition_transfers_v1(integer)'::regprocedure);
 IF position('quote_acquisition_transfer_route_v1' IN src)>0 THEN RETURN;END IF;
 IF position('quote_acquisition_transfer_v1(x.configuration_id' IN src)=0 THEN RAISE EXCEPTION 'Transfer planner definition drift';END IF;
 EXECUTE replace(replace(src,'quote_acquisition_transfer_v1(x.configuration_id','quote_acquisition_transfer_route_v1(x.configuration_id'),
  '(''direct_transfer_quote'',''already_at_destination'')','(''direct_transfer_quote'',''multileg_transfer_quote'',''already_at_destination'')');
END $patch$;
COMMIT;
