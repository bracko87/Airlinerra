-- Game balance: 0.002 percentage points per flown hour + 0.004 per completed commercial flight.
-- Derive wear from existing deduplicated usage receipts; no new flight tick or repeated write.
-- A completed, paid refit resets the measurement epoch. Pre-game wear is not inferred.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
CREATE FUNCTION airlinerra_game.cabin_condition_summary_v1(p_airline uuid,p_aircraft uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 WITH installed AS (
 SELECT c.*,s.standard_economy_seats,
  (SELECT max(b.applied_at) FROM airlinerra_game.cabin_refit_bookings_v1 b WHERE b.aircraft_inventory_id=c.aircraft_inventory_id AND b.airline_id=c.airline_id) AS last_refit
 FROM airlinerra_game.aircraft_installed_cabins_v1 c
 JOIN airlinerra_game.cabin_model_standard_v1 s ON s.configuration_id=c.configuration_id
 WHERE c.airline_id=p_airline AND c.aircraft_inventory_id=p_aircraft
 AND c.installed_economy+c.installed_premium+c.installed_business+c.installed_first>0
 ), usage AS (
 SELECT coalesce(sum(r.elapsed_flight_hours),0) AS hours,coalesce(sum(r.flight_cycles),0) AS cycles
 FROM installed i JOIN airlinerra_game.section9_arrived_aircraft_usage_receipts_v1 r ON r.airline_id=i.airline_id AND r.aircraft_inventory_id=i.aircraft_inventory_id
 JOIN airlinerra_game.section9_operated_flight_movements_v1 m ON m.engine_event_id=r.arrived_engine_event_id AND m.airline_id=r.airline_id AND m.aircraft_inventory_id=r.aircraft_inventory_id AND m.phase='arrived'
 WHERE m.schedule_id IS NOT NULL AND m.relocation_trip_id IS NULL AND m.storage_request_id IS NULL
 AND (i.last_refit IS NULL OR m.actual_event_utc>i.last_refit)
 )
 SELECT jsonb_build_object('conditionPct',round(greatest(0,100-u.hours*0.002-u.cycles*0.004),2),'flownHours',u.hours,'completedFlights',u.cycles,'lastRefitUtc',i.last_refit,
 'configurationLabel',CASE WHEN i.installed_economy=i.standard_economy_seats AND i.installed_premium=0 AND i.installed_business=0 AND i.installed_first=0 AND i.installed_economy_type='eco_standard' AND i.installed_extra_legroom_cm=0 THEN 'Default'
 ELSE coalesce((SELECT d.name FROM airlinerra_game.airline_cabin_model_designs_v1 d WHERE d.airline_id=i.airline_id AND d.configuration_id=i.configuration_id AND
 (d.economy_seats,d.premium_seats,d.business_seats,d.first_seats,d.economy_type,d.premium_type,d.business_type,d.first_type,d.extra_legroom_cm) IS NOT DISTINCT FROM
 (i.installed_economy,i.installed_premium,i.installed_business,i.installed_first,i.installed_economy_type,i.installed_premium_type,i.installed_business_type,i.installed_first_type,i.installed_extra_legroom_cm) ORDER BY d.design_id LIMIT 1),'Custom configuration') END)
 FROM installed i CROSS JOIN usage u;
$fn$;
REVOKE ALL ON FUNCTION airlinerra_game.cabin_condition_summary_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION airlinerra_game.book_owned_cabin_refit_v1(p_player uuid, p_airline uuid, p_aircraft uuid, p_source text, p_layout text, p_airport text, p_provider text, p_start timestamp with time zone, p_expected numeric, p_request uuid, p_confirm_healthy_replacement boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE f record; plan record; existing record; loc record; s record; seat record; j record; old record;
 payload jsonb; snap jsonb; pos jsonb; proof jsonb; t timestamptz; finish timestamptz; k text;
 cnt integer:=0; n integer; used numeric:=0; equipment numeric:=0; cost numeric; balance numeric; reserved numeric; hours numeric; condition numeric; job uuid;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 IF p_source NOT IN('default','model','aircraft') OR p_source IS NULL OR p_layout IS NULL OR p_airport IS NULL OR p_provider IS NULL OR p_start IS NULL OR p_expected IS NULL OR p_expected<=0 OR p_request IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023';END IF;
 SELECT i.id,i.configuration_id,i.fleet_status,i.ownership_type,c.reference_seat_units,c.standard_economy_seats,c.use_type INTO f
 FROM airlinerra_game.airline_aircraft_inventory i JOIN airlinerra_game.airlines a ON a.id=i.airline_id AND a.world_id=1 AND a.owner_player_id=p_player JOIN airlinerra_game.world_memberships w ON w.world_id=1 AND w.player_id=p_player AND w.state='active' JOIN airlinerra_game.cabin_model_standard_v1 c ON c.configuration_id=i.configuration_id WHERE i.id=p_aircraft AND i.airline_id=p_airline FOR UPDATE OF i;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 payload:=jsonb_build_array(p_airline,p_aircraft,p_source,p_layout,p_airport,p_provider,p_start,p_expected,p_confirm_healthy_replacement);
 SELECT b.*,m.status,m.game_start_utc,m.game_end_utc,m.quoted_cost_usd INTO old FROM airlinerra_game.cabin_refit_bookings_v1 b JOIN airlinerra_game.section9_game_maintenance_jobs_v1 m ON m.job_id=b.job_id WHERE b.request_id=p_request;
 IF FOUND THEN
  IF old.request_payload<>payload THEN RAISE EXCEPTION USING ERRCODE='23505';END IF;
  RETURN jsonb_build_object('status','scheduled','created',true,'replayed',true,'jobStatus',old.status,'jobId',old.job_id,'airlineId',p_airline,'aircraftInventoryId',p_aircraft,'startUtc',old.game_start_utc,'endUtc',old.game_end_utc,'quotedCostUsd',old.quoted_cost_usd);
 END IF;
 IF f.fleet_status<>'in_service' OR f.ownership_type<>'owned' OR f.use_type='cargo' OR f.reference_seat_units<=0 THEN RETURN jsonb_build_object('status','aircraft_not_eligible_for_refit','created',false);END IF;
 t:=airlinerra_game.section9_verified_world_instant_v1();
 IF t IS NULL OR p_start<t+interval '1 minute' OR p_start>t+interval '7 days' OR date_trunc('minute',p_start)<>p_start THEN RETURN jsonb_build_object('status','invalid_maintenance_start','created',false);END IF;
 finish:=p_start+interval '48 hours';
 -- Do not invalidate the verified seat capacity of an existing commercial route.
 IF EXISTS(SELECT 1 FROM airlinerra_game.airline_flight_schedule_drafts_v1 x WHERE x.aircraft_inventory_id=p_aircraft AND x.airline_id=p_airline AND x.status='active') THEN RETURN jsonb_build_object('status','active_routes_require_closure','created',false);END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.section9_game_maintenance_jobs_v1 x WHERE x.aircraft_inventory_id=p_aircraft AND x.status IN('scheduled','in_progress','payment_required')) OR EXISTS(SELECT 1 FROM airlinerra_game.section9_maintenance_relocation_trips_v1 x WHERE x.aircraft_inventory_id=p_aircraft AND x.status='reserved') OR EXISTS(SELECT 1 FROM airlinerra_game.aircraft_storage_relocation_requests_v1 x WHERE x.aircraft_inventory_id=p_aircraft AND x.status NOT IN('completed','cancelled')) THEN RETURN jsonb_build_object('status','aircraft_already_booked_for_maintenance','created',false);END IF;
 SELECT l.provider_name,l.game_cost_multiplier INTO loc FROM airlinerra_game.cabin_refit_facility_types_v1 a JOIN airlinerra_game.maintenance_facility_locations_v1 l USING(world_id,airport_key,provider_key) WHERE a.world_id=1 AND a.configuration_id=f.configuration_id AND a.airport_key=p_airport AND a.provider_key=p_provider AND a.planning_status='game_planning_approved';
 IF NOT FOUND OR loc.game_cost_multiplier IS NULL OR loc.game_cost_multiplier NOT BETWEEN .6 AND 1.5 THEN RETURN jsonb_build_object('status','invalid_provider_offer','created',false);END IF;
 pos:=airlinerra_game.section9_owned_aircraft_operational_position_v1(p_player,p_airline,p_aircraft,(t AT TIME ZONE 'Europe/Berlin')::date);
 IF pos->>'verified' IS DISTINCT FROM 'true' OR pos->>'atGroundAirport' IS DISTINCT FROM 'true' OR pos->>'airportKey' IS DISTINCT FROM p_airport THEN RETURN jsonb_build_object('status','maintenance_relocation_required','created',false,'airportKey',pos->>'airportKey','providerAirportKey',p_airport);END IF;
 proof:=airlinerra_game.section9_owned_hourly_maintenance_slot_preflight_v1(p_player,p_airline,p_aircraft,p_start,finish);
 IF proof->>'slotClear' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('status','maintenance_flight_conflict','created',false,'slotEvidence',proof);END IF;
 IF p_source='default' AND p_layout='default' THEN
  SELECT f.standard_economy_seats AS economy_seats,0 AS premium_seats,0 AS business_seats,0 AS first_seats,'eco_standard'::text AS economy_type,'premium_standard'::text AS premium_type,'business_standard'::text AS business_type,'first_standard'::text AS first_type,0::numeric AS extra_legroom_cm INTO plan;
 ELSIF p_source='model' THEN
  SELECT d.economy_seats,d.premium_seats,d.business_seats,d.first_seats,d.economy_type,d.premium_type,d.business_type,d.first_type,d.extra_legroom_cm INTO plan FROM airlinerra_game.airline_cabin_model_designs_v1 d WHERE d.design_id=p_layout::uuid AND d.airline_id=p_airline AND d.configuration_id=f.configuration_id FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','saved_configuration_unavailable','created',false);END IF;
 ELSIF p_source='aircraft' THEN
  SELECT d.economy_seats,d.premium_seats,d.business_seats,d.first_seats,d.economy_type,d.premium_type,d.business_type,d.first_type,d.extra_legroom_cm INTO plan FROM airlinerra_game.aircraft_cabin_drafts_v1 d JOIN airlinerra_game.airline_aircraft_inventory i ON i.id=d.aircraft_inventory_id AND i.airline_id=d.airline_id WHERE d.aircraft_inventory_id=p_layout::uuid AND d.airline_id=p_airline AND i.configuration_id=f.configuration_id AND d.planning_status='draft' FOR SHARE OF d;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','saved_configuration_unavailable','created',false);END IF;
 ELSE RETURN jsonb_build_object('status','saved_configuration_unavailable','created',false);END IF;
 snap:=to_jsonb(plan);
 IF plan.extra_legroom_cm NOT BETWEEN 0 AND 20 THEN RETURN jsonb_build_object('status','invalid_saved_configuration','created',false);END IF;
 FOREACH k IN ARRAY ARRAY['economy','premium','business','first'] LOOP
  n:=(snap->>(k||'_seats'))::int;
  SELECT * INTO seat FROM airlinerra_game.cabin_seat_types_v1 WHERE seat_code=snap->>(k||'_type') AND cabin_class=k;
  IF NOT FOUND OR n IS NULL OR n NOT BETWEEN 0 AND 850 OR seat.seat_pitch_inches<=0 OR seat.equivalent_economy_units<=0 OR seat.indicative_install_usd<0 THEN RETURN jsonb_build_object('status','invalid_saved_configuration','created',false);END IF;
  cnt:=cnt+n;used:=used+n*seat.equivalent_economy_units*(1+plan.extra_legroom_cm/(seat.seat_pitch_inches*2.54));equipment:=equipment+n*seat.indicative_install_usd;
 END LOOP;
 IF cnt NOT BETWEEN 1 AND 850 OR used>f.reference_seat_units+.00000001 THEN RETURN jsonb_build_object('status','invalid_saved_configuration','created',false);END IF;
 SELECT * INTO existing FROM airlinerra_game.aircraft_installed_cabins_v1 WHERE aircraft_inventory_id=p_aircraft AND airline_id=p_airline AND configuration_id=f.configuration_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','installed_configuration_unavailable','created',false);END IF;
 IF (existing.installed_economy,existing.installed_premium,existing.installed_business,existing.installed_first,existing.installed_economy_type,existing.installed_premium_type,existing.installed_business_type,existing.installed_first_type,existing.installed_extra_legroom_cm) IS NOT DISTINCT FROM (plan.economy_seats,plan.premium_seats,plan.business_seats,plan.first_seats,plan.economy_type,plan.premium_type,plan.business_type,plan.first_type,plan.extra_legroom_cm) THEN
 IF (coalesce((airlinerra_game.cabin_condition_summary_v1(p_airline,p_aircraft)->>'conditionPct')::numeric,100)>80) AND p_confirm_healthy_replacement IS DISTINCT FROM true THEN
 RETURN jsonb_build_object('status','healthy_seat_replacement_confirmation_required','created',false);END IF;
 END IF;
 cost:=round(equipment)+round((5000+cnt*150+(existing.installed_economy+existing.installed_premium+existing.installed_business+existing.installed_first)*75)*loc.game_cost_multiplier);
 IF cost<>p_expected THEN RETURN jsonb_build_object('status','price_changed','created',false,'quotedCostUsd',cost);END IF;
 -- No real provider capacity dataset exists: reserve one simultaneous GAME refit per provider.
 PERFORM pg_advisory_xact_lock(583734,hashtext(p_provider));
 IF EXISTS(SELECT 1 FROM airlinerra_game.section9_game_maintenance_jobs_v1 x WHERE x.provider_key=p_provider AND x.airport_key=p_airport AND x.status IN('scheduled','in_progress','payment_required') AND x.game_start_utc<finish AND (x.game_end_utc>p_start OR x.status='payment_required')) THEN RETURN jsonb_build_object('status','provider_capacity_unavailable','created',false);END IF;
 SELECT cash_usd INTO balance FROM airlinerra_game.airlines WHERE id=p_airline FOR UPDATE;
 IF balance IS DISTINCT FROM (SELECT coalesce(sum(amount_usd),0) FROM airlinerra_game.airline_ledger WHERE airline_id=p_airline) THEN RETURN jsonb_build_object('status','game_maintenance_finance_unverified','created',false);END IF;
 SELECT coalesce(sum(quoted_cost_usd),0) INTO reserved FROM airlinerra_game.section9_game_maintenance_jobs_v1 WHERE airline_id=p_airline AND status IN('scheduled','in_progress','payment_required');
 IF balance-reserved<cost THEN RETURN jsonb_build_object('status','game_maintenance_insufficient_funds','created',false);END IF;
 SELECT tracked_flight_hours INTO hours FROM airlinerra_game.aircraft_maintenance_state_v1 WHERE aircraft_inventory_id=p_aircraft AND airline_id=p_airline;
 condition:=(airlinerra_game.section9_game_airframe_condition_v1(p_airline,p_aircraft,t)->>'conditionPct')::numeric;
 IF hours IS NULL OR condition IS NULL THEN RETURN jsonb_build_object('status','missing_game_airframe_baseline','created',false);END IF;
 INSERT INTO airlinerra_game.section9_game_maintenance_jobs_v1(owner_player_id,airline_id,aircraft_inventory_id,check_code,airport_key,game_start_utc,game_end_utc,duration_hours,duration_minutes,condition_before_game_pct,flight_hours_at_book,quoted_cost_usd,provider_key,provider_name)
 VALUES(p_player,p_airline,p_aircraft,'cabin_refit',p_airport,p_start,finish,48,2880,condition,hours,cost,p_provider,loc.provider_name) RETURNING job_id INTO job;
 INSERT INTO airlinerra_game.cabin_refit_bookings_v1(job_id,request_id,airline_id,aircraft_inventory_id,request_payload,cabin_snapshot) VALUES(job,p_request,p_airline,p_aircraft,payload,snap);
 RETURN jsonb_build_object('status','scheduled','created',true,'jobId',job,'airlineId',p_airline,'aircraftInventoryId',p_aircraft,'startUtc',p_start,'endUtc',finish,'quotedCostUsd',cost,'chargedNow',false);
END $function$
;
REVOKE ALL ON FUNCTION airlinerra_game.book_owned_cabin_refit_v1(uuid,uuid,uuid,text,text,text,text,timestamptz,numeric,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
