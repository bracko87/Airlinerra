-- Synthetic PA101/PA102 diagnostic fixture. Run only on airlinerra_disposable.
DO $guard$ BEGIN IF current_database()<>'airlinerra_disposable' THEN RAISE EXCEPTION 'disposable database required';END IF;END $guard$;
CREATE SCHEMA IF NOT EXISTS airlinerra;
CREATE SCHEMA IF NOT EXISTS airlinerra_game;
CREATE TABLE airlinerra.aircraft_catalog_configuration_inventory(configuration_id bigint PRIMARY KEY,use_type text);
CREATE TABLE airlinerra_game.section9_dated_flight_occurrences_v1(
 id uuid,schedule_id uuid,airline_id uuid,aircraft_inventory_id uuid,schedule_version int,
 flight_local_date date,weekly_entry int,departure_utc timestamptz,arrival_utc timestamptz,
 booking_status text,booked_seats int,verified_passenger_seats int,origin_airport_key text,
 destination_airport_key text,world_id int,source_kind text);
CREATE TABLE airlinerra_game.airline_flight_schedule_drafts_v1(
 id uuid,airline_id uuid,world_id int,version int,status text,operationally_verified boolean,configuration_id bigint);
CREATE TABLE airlinerra_game.airline_aircraft_inventory(id uuid,airline_id uuid,fleet_status text,configuration_id bigint,ownership_type text);
CREATE TABLE airlinerra_game.airlines(id uuid,world_id int,owner_player_id uuid,home_airport_key text);
CREATE TABLE airlinerra_game.airport_reference_profiles(world_id int,airport_key text,country_iso text);
CREATE TABLE airlinerra_game.section9_occurrence_capacity_inventory_v1(
 physical_flight_id text,airline_id uuid,passenger_capacity int,passengers_held int,cargo_held_tonnes numeric,
 schedule_version int,commercial_version int,departure_utc timestamptz,arrival_utc timestamptz);
CREATE TABLE airlinerra_game.section9_route_commercial_plans_v1(schedule_id uuid,airline_id uuid,version int);
CREATE TABLE airlinerra_game.section9_game_fuel_model_snapshot_v1(configuration_id bigint,fuel_game_family text,game_calculation_ready boolean,tank_capacity_kg numeric);
CREATE TABLE airlinerra_game.section9_aircraft_game_fuel_custody_v1(
 aircraft_inventory_id uuid,airline_id uuid,at_airport_key text,fuel_game_family text,onboard_kg numeric,
 revision int,source_event_kind text,source_event_id text,game_hour_utc timestamptz,evidence_reference text);
CREATE TABLE airlinerra_game.section9_aircraft_current_position_v1(
 aircraft_inventory_id uuid,airline_id uuid,location_status text,airport_key text);
CREATE TABLE airlinerra_game.airport_facilities(world_id int,airport_key text,fuel_available boolean);
CREATE TABLE airlinerra_game.section6_weekly_airport_slot_reservations_v1(schedule_id uuid,airport_key text,direction text);
CREATE TABLE airlinerra_game.section9_schedule_operational_certifications_v1(
 schedule_id uuid,airline_id uuid,schedule_version int,review_status text,valid_from_game_date date,valid_to_game_date date);
CREATE TABLE airlinerra_game.section9_schedule_activation_preparations_v1(
 schedule_id uuid,schedule_version int,airline_id uuid,aircraft_inventory_id uuid,verified_game_date date,
 certified_horizon_days int,fingerprint_md5 text,release_reference text);
CREATE TABLE airlinerra_game.section9_operator_licence_evidence_v1(
 world_id int,airline_id uuid,issued_application_id uuid,jurisdiction_iso2 text,evidence_status text,
 valid_from date,valid_until date,evidence_reference text);
CREATE TABLE airlinerra_game.section9_game_permission_applications_v1(
 id uuid,airline_id uuid,status text,permission_code text,ledger_entry_id text,issued_game_date date,valid_until_game_date date);
CREATE TABLE airlinerra_game.section9_route_operating_permission_evidence_v1(
 world_id int,airline_id uuid,issued_application_id uuid,origin_airport_key text,destination_airport_key text,
 service_type text,evidence_status text,valid_from date,valid_until date,evidence_reference text);
CREATE TABLE airlinerra_game.section9_operated_flight_movements_v1(flight_occurrence_id text,phase text);
CREATE TABLE airlinerra_game.section9_game_approved_fuel_load_receipts_v1(
 source_event_id text,source_status text,airline_id uuid,aircraft_inventory_id uuid,at_airport_key text,
 fuel_family text,fuel_after_load_kg numeric,game_hour_utc timestamptz,game_supplier_reference text);
CREATE TABLE airlinerra_game.section9_game_flight_fuel_arrival_receipts_v1(
 arrival_engine_event_id text,airline_id uuid,aircraft_inventory_id uuid,location_airport_key text,onboard_after_arrival_kg numeric);
CREATE FUNCTION airlinerra_game.section9_required_game_traffic_permission_v1(text,text,text,text,date)
RETURNS text LANGUAGE sql STABLE AS $$SELECT 'PASSENGER_ROUTE_RIGHT'::text$$;
CREATE FUNCTION airlinerra_game.section9_verified_berlin_game_hour_v1()
RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT '{"status":"verified_berlin_realtime_hour","authoritativeGameHourAvailable":true,"gameHourUtc":"2026-12-02T18:00:00Z","readOnly":true}'::jsonb$$;
CREATE FUNCTION airlinerra_game.section9_delayed_turnaround_clear_v1(uuid,uuid,timestamptz)
RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE FUNCTION airlinerra_game.section9_verified_game_maintenance_dispatch_window_v1(uuid,uuid,uuid,timestamptz,timestamptz)
RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT '{"status":"clear","gameMaintenanceClear":true,"readOnly":true}'::jsonb$$;
CREATE FUNCTION airlinerra_game.section9_check_delayed_crew_binding_v1(uuid,uuid,timestamptz)
RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT '{"status":"synthetic_ready","readOnly":true}'::jsonb$$;
CREATE FUNCTION airlinerra_game.section9_downstream_crew_reconciliation_v1(uuid,uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$BEGIN RETURN '{"status":"not_run"}'::jsonb; END$$;
CREATE FUNCTION airlinerra_game.section9_game_reserve_aware_fuel_quote_v1(bigint,numeric,int,int,int,int,int)
RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT '{"status":"game_reserve_aware_fuel_estimate_only","plannedTripBurnKg":1700,"minimumPlannedFuelOnBoardKg":2100,"fuelPlanningReserveIncluded":true,"withinGameTankIncludingReserve":true,"accountingApproved":false,"dispatchApproved":false}'::jsonb$$;
INSERT INTO airlinerra.aircraft_catalog_configuration_inventory VALUES(17,'passenger');
INSERT INTO airlinerra_game.airline_aircraft_inventory VALUES
 ('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222','in_service',17,'owned');
INSERT INTO airlinerra_game.airlines VALUES
 ('22222222-2222-4222-8222-222222222222',1,'44444444-4444-4444-8444-444444444444','AAA');
INSERT INTO airlinerra_game.airport_reference_profiles VALUES(1,'AAA','DE'),(1,'BBB','DE');
INSERT INTO airlinerra_game.section9_game_fuel_model_snapshot_v1 VALUES(17,'TURBINE_KEROSENE_ASSUMED',true,8000);
INSERT INTO airlinerra_game.airport_facilities VALUES(1,'AAA',true),(1,'BBB',true);
INSERT INTO airlinerra_game.section9_aircraft_current_position_v1 VALUES
 ('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222','grounded','AAA');
INSERT INTO airlinerra_game.section9_aircraft_game_fuel_custody_v1 VALUES
 ('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222','AAA','TURBINE_KEROSENE_ASSUMED',1131.180,4,'signed_arrival_burn','arrival-event-pa100',now()-interval '7 days','prior verified arrival');
INSERT INTO airlinerra_game.section9_game_flight_fuel_arrival_receipts_v1 VALUES
 ('arrival-event-pa100','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','AAA',1131.180);
INSERT INTO airlinerra_game.section9_dated_flight_occurrences_v1 VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333',3,current_date,1,now()-interval '5 minutes',now()+interval '55 minutes','cancelled',42,125,'AAA','BBB',1,'game_verified_saleable_schedule_v1'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','11111111-1111-4111-8111-111111111112','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333',3,current_date,1,now()-interval '4 minutes',now()+interval '56 minutes','cancelled',42,125,'BBB','AAA',1,'game_verified_saleable_schedule_v1');
INSERT INTO airlinerra_game.airline_flight_schedule_drafts_v1 VALUES
 ('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222',1,3,'active',true,17),
 ('11111111-1111-4111-8111-111111111112','22222222-2222-4222-8222-222222222222',1,3,'active',true,17);
INSERT INTO airlinerra_game.section9_route_commercial_plans_v1 VALUES
 ('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222',3),
 ('11111111-1111-4111-8111-111111111112','22222222-2222-4222-8222-222222222222',3);
INSERT INTO airlinerra_game.section9_occurrence_capacity_inventory_v1
 SELECT schedule_id::text||':'||flight_local_date||':'||weekly_entry,airline_id,125,42,0,3,3,departure_utc,arrival_utc
 FROM airlinerra_game.section9_dated_flight_occurrences_v1;
INSERT INTO airlinerra_game.section6_weekly_airport_slot_reservations_v1
 SELECT schedule_id,origin_airport_key,'departure' FROM airlinerra_game.section9_dated_flight_occurrences_v1
 UNION ALL SELECT schedule_id,destination_airport_key,'arrival' FROM airlinerra_game.section9_dated_flight_occurrences_v1;
INSERT INTO airlinerra_game.section9_schedule_operational_certifications_v1
 SELECT schedule_id,airline_id,3,'certified',current_date-7,current_date+7
 FROM airlinerra_game.section9_dated_flight_occurrences_v1 CROSS JOIN generate_series(1,5);
INSERT INTO airlinerra_game.section9_schedule_activation_preparations_v1
 SELECT schedule_id,3,airline_id,aircraft_inventory_id,current_date-1,7,repeat('a',32),'synthetic-review-reference'
 FROM airlinerra_game.section9_dated_flight_occurrences_v1;
INSERT INTO airlinerra_game.section9_operator_licence_evidence_v1
 SELECT 1,'22222222-2222-4222-8222-222222222222','55555555-5555-4555-8555-555555555555','DE','verified',current_date-10,current_date+10,
 'game-permission-issued-v1-55555555-5555-4555-8555-555555555555';
INSERT INTO airlinerra_game.section9_game_permission_applications_v1 VALUES
 ('55555555-5555-4555-8555-555555555555','22222222-2222-4222-8222-222222222222','issued','AIR_OPERATOR_CERTIFICATE','synthetic-ledger',current_date-10,current_date+10),
 ('66666666-6666-4666-8666-666666666666','22222222-2222-4222-8222-222222222222','issued','PASSENGER_ROUTE_RIGHT','synthetic-route-ledger',current_date-10,current_date+10);
INSERT INTO airlinerra_game.section9_route_operating_permission_evidence_v1 VALUES
 (1,'22222222-2222-4222-8222-222222222222','66666666-6666-4666-8666-666666666666','AAA','BBB','passenger','verified',current_date-10,current_date+10,
 'game-permission-issued-v1-66666666-6666-4666-8666-666666666666'),
 (1,'22222222-2222-4222-8222-222222222222','66666666-6666-4666-8666-666666666666','BBB','AAA','passenger','verified',current_date-10,current_date+10,
 'game-permission-issued-v1-66666666-6666-4666-8666-666666666666');
