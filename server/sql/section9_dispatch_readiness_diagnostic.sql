-- Read-only dispatch readiness inspection. Set the custom GUC to a comma
-- separated list of physical flight ids before running this file:
--   SET airlinerra.dispatch_flight_ids = 'schedule-uuid:YYYY-MM-DD:1,...';
-- Run in a read-only transaction. This script never calls the dispatcher,
-- fuel supplier, movement writers, cancellation, or any SECURITY DEFINER API.
BEGIN READ ONLY;

WITH requested AS (
 SELECT unnest(string_to_array(
   coalesce(nullif(current_setting('airlinerra.dispatch_flight_ids',true),''),''),
   ',')) AS physical_id
), parsed AS (
 SELECT physical_id,
   split_part(physical_id,':',1)::uuid schedule_id,
   split_part(physical_id,':',2)::date flight_local_date,
   split_part(physical_id,':',3)::integer weekly_entry
 FROM requested WHERE physical_id<>''
), base AS (
 SELECT p.physical_id,o.id occurrence_id,o.world_id,o.airline_id,
   o.schedule_id,o.aircraft_inventory_id,o.schedule_version,
   o.flight_local_date,o.weekly_entry,o.departure_utc,o.arrival_utc,
   o.booking_status,o.source_kind,o.booked_seats,o.verified_passenger_seats,
   o.origin_airport_key,o.destination_airport_key,
   s.version active_schedule_version,s.status schedule_status,
   s.operationally_verified,s.configuration_id,
   fleet.fleet_status,fleet.configuration_id fleet_configuration_id,
   fleet.ownership_type,conf.use_type,airline.owner_player_id,
   a_home.country_iso home_country,a_origin.country_iso origin_country,
   a_dest.country_iso destination_country,
   cap.passenger_capacity,cap.passengers_held,cap.cargo_held_tonnes,
   cap.schedule_version capacity_schedule_version,
   cap.commercial_version capacity_commercial_version,
   cap.departure_utc capacity_departure_utc,cap.arrival_utc capacity_arrival_utc,
   plan.version commercial_plan_version,
   conf.configuration_id configured_aircraft,
   fuel_model.fuel_game_family,fuel_model.game_calculation_ready,
   fuel_model.tank_capacity_kg,
   custody.at_airport_key custody_airport_key,custody.fuel_game_family custody_fuel_family,
   custody.onboard_kg,custody.revision custody_revision,
   custody.source_event_kind,custody.source_event_id,
   custody.game_hour_utc,custody.evidence_reference,
   CASE WHEN custody.source_event_kind='approved_game_fuel_load' THEN EXISTS(
     SELECT 1 FROM airlinerra_game.section9_game_approved_fuel_load_receipts_v1 r
      WHERE r.source_event_id=custody.source_event_id AND r.source_status='game_authority_approved'
       AND r.airline_id=o.airline_id AND r.aircraft_inventory_id=o.aircraft_inventory_id
       AND r.at_airport_key=custody.at_airport_key AND r.fuel_family=custody.fuel_game_family
       AND r.fuel_after_load_kg=custody.onboard_kg AND r.game_hour_utc=custody.game_hour_utc
       AND r.game_supplier_reference=custody.evidence_reference)
    WHEN custody.source_event_kind='signed_arrival_burn' THEN EXISTS(
     SELECT 1 FROM airlinerra_game.section9_game_flight_fuel_arrival_receipts_v1 r
      WHERE r.arrival_engine_event_id=custody.source_event_id AND r.airline_id=o.airline_id
       AND r.aircraft_inventory_id=o.aircraft_inventory_id
       AND r.location_airport_key=custody.at_airport_key
       AND r.onboard_after_arrival_kg=custody.onboard_kg)
    ELSE false END fuel_custody_source_valid,
   pos.location_status aircraft_location_status,pos.airport_key aircraft_airport_key,
   coalesce(fac.fuel_available,false) airport_fuel_service_listed,
   coalesce(slots.origin_slot,false) origin_slot_reserved,
   coalesce(slots.destination_slot,false) destination_slot_reserved,
   coalesce(cert.certification_count,0) certification_count,
   coalesce(prep.preparation_valid,false) activation_preparation_valid,
   coalesce(aoc.aoc_valid,false) issued_operator_licence_valid,
   airlinerra_game.section9_required_game_traffic_permission_v1(
     a_home.country_iso,a_origin.country_iso,a_dest.country_iso,'passenger',o.flight_local_date
   ) required_traffic_permission,
   coalesce(mv.has_departure,false) has_verified_departure,
   coalesce(mv.has_arrival,false) has_verified_arrival
 FROM parsed p
 LEFT JOIN airlinerra_game.section9_dated_flight_occurrences_v1 o
   ON o.schedule_id=p.schedule_id AND o.flight_local_date=p.flight_local_date
   AND o.weekly_entry=p.weekly_entry AND o.world_id=1
 LEFT JOIN airlinerra_game.airline_flight_schedule_drafts_v1 s
   ON s.id=o.schedule_id AND s.airline_id=o.airline_id AND s.world_id=1
 LEFT JOIN airlinerra_game.airline_aircraft_inventory fleet
   ON fleet.id=o.aircraft_inventory_id AND fleet.airline_id=o.airline_id
 LEFT JOIN airlinerra_game.airlines airline ON airline.id=o.airline_id AND airline.world_id=1
 LEFT JOIN airlinerra_game.airport_reference_profiles a_home
   ON a_home.world_id=1 AND a_home.airport_key=airline.home_airport_key
 LEFT JOIN airlinerra_game.airport_reference_profiles a_origin
   ON a_origin.world_id=1 AND a_origin.airport_key=o.origin_airport_key
 LEFT JOIN airlinerra_game.airport_reference_profiles a_dest
   ON a_dest.world_id=1 AND a_dest.airport_key=o.destination_airport_key
 LEFT JOIN airlinerra.aircraft_catalog_configuration_inventory conf
   ON conf.configuration_id=s.configuration_id
 LEFT JOIN airlinerra_game.section9_occurrence_capacity_inventory_v1 cap
   ON cap.physical_flight_id=p.physical_id AND cap.airline_id=o.airline_id
 LEFT JOIN airlinerra_game.section9_route_commercial_plans_v1 plan
   ON plan.schedule_id=o.schedule_id AND plan.airline_id=o.airline_id
 LEFT JOIN airlinerra_game.section9_game_fuel_model_snapshot_v1 fuel_model
   ON fuel_model.configuration_id=s.configuration_id
 LEFT JOIN airlinerra_game.section9_aircraft_game_fuel_custody_v1 custody
   ON custody.aircraft_inventory_id=o.aircraft_inventory_id
   AND custody.airline_id=o.airline_id
 LEFT JOIN airlinerra_game.airport_facilities fac
   ON fac.world_id=1 AND fac.airport_key=o.origin_airport_key
 LEFT JOIN airlinerra_game.section9_aircraft_current_position_v1 pos
   ON pos.aircraft_inventory_id=o.aircraft_inventory_id AND pos.airline_id=o.airline_id
 LEFT JOIN LATERAL (
   SELECT bool_or(x.airport_key=o.origin_airport_key AND x.direction='departure') origin_slot,
          bool_or(x.airport_key=o.destination_airport_key AND x.direction='arrival') destination_slot
   FROM airlinerra_game.section6_weekly_airport_slot_reservations_v1 x
   WHERE x.schedule_id=o.schedule_id
 ) slots ON true
 LEFT JOIN LATERAL (
   SELECT count(*) certification_count FROM airlinerra_game.section9_schedule_operational_certifications_v1 c
   WHERE c.schedule_id=o.schedule_id AND c.airline_id=o.airline_id
    AND c.schedule_version=o.schedule_version AND c.review_status IN ('verified','certified')
    AND c.valid_from_game_date<=o.flight_local_date AND c.valid_to_game_date>=o.flight_local_date
 ) cert ON true
 LEFT JOIN LATERAL (
   SELECT EXISTS(SELECT 1 FROM airlinerra_game.section9_schedule_activation_preparations_v1 x
    WHERE x.schedule_id=o.schedule_id AND x.schedule_version=o.schedule_version
     AND x.airline_id=o.airline_id AND x.aircraft_inventory_id=o.aircraft_inventory_id
     AND x.verified_game_date<=o.flight_local_date
     AND x.verified_game_date+x.certified_horizon_days>=o.flight_local_date
     AND x.fingerprint_md5~'^[a-f0-9]{32}$' AND length(x.release_reference)>=12) preparation_valid
 ) prep ON true
 LEFT JOIN LATERAL (
   SELECT EXISTS(SELECT 1 FROM airlinerra_game.section9_operator_licence_evidence_v1 lic
    JOIN airlinerra_game.section9_game_permission_applications_v1 a
     ON a.id=lic.issued_application_id AND a.airline_id=lic.airline_id
     AND a.status='issued' AND a.permission_code='AIR_OPERATOR_CERTIFICATE'
     AND a.ledger_entry_id IS NOT NULL AND a.issued_game_date=lic.valid_from
     AND a.valid_until_game_date=lic.valid_until
    WHERE lic.world_id=1 AND lic.airline_id=o.airline_id
     AND lic.jurisdiction_iso2=a_home.country_iso AND lic.evidence_status='verified'
     AND lic.valid_from<=o.flight_local_date AND lic.valid_until>=o.flight_local_date
     AND lic.evidence_reference='game-permission-issued-v1-'||a.id::text) aoc_valid
 ) aoc ON true
 LEFT JOIN LATERAL (
   SELECT bool_or(m.phase='departed') has_departure,
          bool_or(m.phase='arrived') has_arrival
   FROM airlinerra_game.section9_operated_flight_movements_v1 m
   WHERE m.flight_occurrence_id=p.physical_id
 ) mv ON true
), quote_input AS (
 SELECT b.*,
   ceil(extract(epoch FROM (arrival_utc-departure_utc))/60)::integer total_minutes,
   CASE WHEN verified_passenger_seats>0
     THEN round(booked_seats::numeric/verified_passenger_seats*100,2) END load_percent
 FROM base b
), phase AS (
 SELECT q.*,
   CASE WHEN has_verified_departure AND NOT has_verified_arrival THEN 'arrived'
        WHEN NOT has_verified_departure THEN 'departed'
        ELSE 'complete' END expected_phase,
   CASE WHEN total_minutes BETWEEN 30 AND 1800 THEN
     least(9,greatest(3,floor(total_minutes*0.16)::integer)) END taxi_out_min,
   CASE WHEN total_minutes BETWEEN 30 AND 1800 THEN
     least(6,greatest(3,floor(total_minutes*0.10)::integer)) END taxi_in_min,
   CASE WHEN total_minutes BETWEEN 30 AND 1800 THEN
     least(15,greatest(10,floor(total_minutes*0.22)::integer)) END climb_min,
   CASE WHEN total_minutes BETWEEN 30 AND 1800 THEN
     least(15,greatest(10,floor(total_minutes*0.22)::integer)) END descent_min
 FROM quote_input q
), assessed AS (
 SELECT p.*,
   airlinerra_game.section9_verified_berlin_game_hour_v1() authoritative_clock_proof,
   CASE WHEN expected_phase='departed' THEN
     airlinerra_game.section9_delayed_turnaround_clear_v1(
       aircraft_inventory_id,occurrence_id,departure_utc) END turnaround_clear,
   CASE WHEN expected_phase='departed' AND current_user='postgres' THEN
     airlinerra_game.section9_verified_game_maintenance_dispatch_window_v1(
       owner_player_id,airline_id,aircraft_inventory_id,departure_utc,arrival_utc)
    ELSE jsonb_build_object('status','not_evaluated_requires_trusted_postgres_role',
      'gameMaintenanceClear',NULL,'readOnly',true) END maintenance_proof
 FROM phase p
), quotes AS (
 SELECT p.*,
   CASE WHEN expected_phase='departed' AND total_minutes BETWEEN 30 AND 1800 THEN
     airlinerra_game.section9_game_reserve_aware_fuel_quote_v1(
       configuration_id,load_percent,taxi_out_min,climb_min,
       total_minutes-taxi_out_min-taxi_in_min-climb_min-descent_min,
       descent_min,taxi_in_min) END fuel_quote
 FROM assessed p
), blockers AS (
 SELECT q.*,
   array_remove(ARRAY[
    CASE WHEN occurrence_id IS NULL THEN 'candidate_occurrence_missing' END,
    CASE WHEN schedule_id IS NOT NULL AND active_schedule_version IS NULL THEN 'candidate_schedule_join_excluded' END,
    CASE WHEN schedule_status IS DISTINCT FROM 'active' THEN 'schedule_not_active' END,
    CASE WHEN operationally_verified IS DISTINCT FROM true THEN 'schedule_not_operationally_verified' END,
    CASE WHEN active_schedule_version IS DISTINCT FROM schedule_version THEN 'schedule_version_mismatch' END,
    CASE WHEN fleet_status IS DISTINCT FROM 'in_service' THEN 'aircraft_not_in_service' END,
    CASE WHEN fleet_configuration_id IS DISTINCT FROM configuration_id THEN 'aircraft_configuration_mismatch' END,
    CASE WHEN source_kind IS DISTINCT FROM 'game_verified_saleable_schedule_v1' THEN 'schedule_source_not_saleable' END,
    CASE WHEN booking_status NOT IN ('open','closed') OR booking_status IS NULL THEN 'booking_status_not_dispatchable' END,
    CASE WHEN verified_passenger_seats IS NULL OR verified_passenger_seats<=0 OR booked_seats>verified_passenger_seats THEN 'seat_capacity_invalid' END,
    CASE WHEN passenger_capacity IS DISTINCT FROM verified_passenger_seats OR passengers_held<booked_seats OR cargo_held_tonnes IS DISTINCT FROM 0 THEN 'capacity_inventory_mismatch' END,
    CASE WHEN capacity_schedule_version IS DISTINCT FROM schedule_version OR capacity_departure_utc IS DISTINCT FROM departure_utc OR capacity_arrival_utc IS DISTINCT FROM arrival_utc THEN 'capacity_version_or_timing_mismatch' END,
    CASE WHEN commercial_plan_version IS NULL THEN 'commercial_plan_missing' END,
    CASE WHEN owner_player_id IS NULL THEN 'airline_owner_missing' END,
    CASE WHEN use_type IS DISTINCT FROM 'passenger' THEN 'aircraft_not_passenger_use' END,
    CASE WHEN certification_count<5 THEN 'operational_certification_count_below_five' END,
    CASE WHEN NOT activation_preparation_valid THEN 'activation_preparation_missing_or_expired' END,
    CASE WHEN NOT origin_slot_reserved OR NOT destination_slot_reserved THEN 'airport_slot_missing' END,
    CASE WHEN NOT issued_operator_licence_valid THEN 'issued_operator_licence_missing' END,
    CASE WHEN required_traffic_permission IS NULL THEN 'traffic_permission_classification_missing' END,
    CASE WHEN required_traffic_permission IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM airlinerra_game.section9_route_operating_permission_evidence_v1 r
      JOIN airlinerra_game.section9_game_permission_applications_v1 a
       ON a.id=r.issued_application_id AND a.airline_id=r.airline_id
       AND a.status='issued' AND a.ledger_entry_id IS NOT NULL
       AND a.permission_code=q.required_traffic_permission
       AND a.issued_game_date=r.valid_from AND a.valid_until_game_date=r.valid_until
      WHERE r.world_id=1 AND r.airline_id=q.airline_id
    ) THEN 'issued_route_right_missing' END,
    CASE WHEN authoritative_clock_proof->>'authoritativeGameHourAvailable' IS DISTINCT FROM 'true'
      THEN 'authoritative_game_clock_unavailable' END,
    CASE WHEN expected_phase='departed' AND turnaround_clear IS DISTINCT FROM true
      THEN 'aircraft_turnaround_not_cleared' END,
    CASE WHEN expected_phase='departed'
      AND maintenance_proof->>'status'<>'not_evaluated_requires_trusted_postgres_role'
      AND maintenance_proof->>'gameMaintenanceClear' IS DISTINCT FROM 'true'
      THEN 'maintenance_not_cleared_or_not_evaluated' END,
    CASE WHEN aircraft_location_status IS NOT NULL AND
      (aircraft_location_status IS DISTINCT FROM 'grounded' OR aircraft_airport_key IS DISTINCT FROM origin_airport_key)
      THEN 'aircraft_operational_location_mismatch' END,
    CASE WHEN expected_phase='departed' AND has_verified_departure THEN 'departure_already_recorded' END,
    CASE WHEN expected_phase='arrived' AND NOT has_verified_departure THEN 'arrival_without_departure' END,
    CASE WHEN expected_phase='departed' AND total_minutes NOT BETWEEN 30 AND 1800 THEN 'fuel_flight_duration_out_of_range' END,
    CASE WHEN expected_phase='departed' AND game_calculation_ready IS DISTINCT FROM true THEN 'fuel_model_not_ready' END,
    CASE WHEN expected_phase='departed' AND custody_airport_key IS DISTINCT FROM origin_airport_key THEN 'aircraft_fuel_custody_not_at_origin' END,
    CASE WHEN expected_phase='departed' AND custody_fuel_family IS DISTINCT FROM fuel_game_family THEN 'aircraft_fuel_family_mismatch' END,
    CASE WHEN expected_phase='departed' AND source_event_kind='approved_game_fuel_load'
      AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_game_approved_fuel_load_receipts_v1 r
       WHERE r.source_event_id=q.source_event_id AND r.source_status='game_authority_approved'
        AND r.airline_id=q.airline_id AND r.aircraft_inventory_id=q.aircraft_inventory_id
        AND r.at_airport_key=q.custody_airport_key AND r.fuel_family=q.custody_fuel_family
        AND r.fuel_after_load_kg=q.onboard_kg AND r.game_hour_utc=q.game_hour_utc
        AND r.game_supplier_reference=q.evidence_reference)
      THEN 'fuel_custody_load_receipt_unverified' END,
    CASE WHEN expected_phase='departed' AND source_event_kind='signed_arrival_burn'
      AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_game_flight_fuel_arrival_receipts_v1 r
       WHERE r.arrival_engine_event_id=q.source_event_id AND r.airline_id=q.airline_id
        AND r.aircraft_inventory_id=q.aircraft_inventory_id
        AND r.location_airport_key=q.custody_airport_key
        AND r.onboard_after_arrival_kg=q.onboard_kg)
      THEN 'fuel_custody_arrival_receipt_unverified' END,
    CASE WHEN expected_phase='departed' AND (fuel_quote->>'minimumPlannedFuelOnBoardKg') IS NOT NULL
      AND onboard_kg < (fuel_quote->>'minimumPlannedFuelOnBoardKg')::numeric THEN 'insufficient_fuel_including_reserve' END,
    CASE WHEN expected_phase='departed' AND onboard_kg IS NULL AND NOT airport_fuel_service_listed THEN 'no_custody_or_eligible_airport_fuel_service' END
   ],NULL) blocker_codes
 FROM quotes q
)
SELECT physical_id,occurrence_id,expected_phase,departure_utc,arrival_utc,
 origin_airport_key,destination_airport_key,booking_status,
 schedule_version,active_schedule_version,commercial_plan_version,
 onboard_kg,(fuel_quote->>'minimumPlannedFuelOnBoardKg')::numeric minimum_planned_fuel_onboard_kg,
 (fuel_quote->>'plannedTripBurnKg')::numeric planned_trip_burn_kg,
 fuel_game_family,custody_fuel_family,custody_airport_key,
 aircraft_location_status,aircraft_airport_key,
 airport_fuel_service_listed,source_event_kind AS fuel_custody_source_kind,
 fuel_custody_source_valid,
 CASE WHEN source_event_id IS NULL THEN NULL ELSE 'present' END AS fuel_custody_source_present,
 CASE
  WHEN expected_phase<>'departed' THEN NULL
  WHEN NOT airport_fuel_service_listed OR game_calculation_ready IS DISTINCT FROM true
    OR tank_capacity_kg < coalesce((fuel_quote->>'minimumPlannedFuelOnBoardKg')::numeric,0) THEN false
  WHEN custody_airport_key IS NULL OR aircraft_airport_key IS NULL THEN NULL
  WHEN custody_airport_key IS DISTINCT FROM origin_airport_key OR fuel_custody_source_valid IS DISTINCT FROM true
    OR aircraft_location_status IS DISTINCT FROM 'grounded'
    OR aircraft_airport_key IS DISTINCT FROM origin_airport_key THEN false
  ELSE true
 END AS visible_auto_refuel_prerequisites_pass,
 (departure_utc BETWEEN transaction_timestamp()-interval '10 minutes' AND transaction_timestamp())
   AS departure_in_database_wall_clock_window,
 transaction_timestamp() AS diagnostic_database_utc,
 authoritative_clock_proof->>'status' AS authoritative_game_clock_status,
 turnaround_clear AS turnaround_clear_read_only,
 maintenance_proof AS maintenance_read_only_result,
 (SELECT p.provolatile FROM pg_proc p WHERE p.oid=to_regprocedure(
   'airlinerra_game.section9_check_delayed_crew_binding_v1(uuid,uuid,timestamptz)'))
   AS crew_binding_helper_volatility,
 (SELECT p.provolatile FROM pg_proc p WHERE p.oid=to_regprocedure(
   'airlinerra_game.section9_downstream_crew_reconciliation_v1(uuid,uuid)'))
   AS downstream_reconciliation_helper_volatility,
 'crew and downstream reconciliation helpers are catalog-inspected only; not invoked'::text AS crew_downstream_note,
 blocker_codes,
 jsonb_build_object('readOnly',true,'movementWritten',false,
   'supplierCalled',false,'ledgerWritten',false,'secretFieldsReturned',false) safety
FROM blockers
ORDER BY physical_id;

ROLLBACK;
