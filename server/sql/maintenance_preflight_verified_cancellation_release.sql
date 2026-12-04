-- Exclude only verified, unflown cancellations from maintenance conflicts.
-- All actual movements and unverified cancellations remain blocking.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
CREATE OR REPLACE FUNCTION airlinerra_game.section9_owned_hourly_maintenance_slot_preflight_v1(p_player uuid, p_airline uuid, p_aircraft uuid, p_start_utc timestamp with time zone, p_end_utc timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'airlinerra_game', 'airlinerra', 'pg_catalog'
AS $function$
DECLARE
 clock_proof jsonb;
 schedule_row record;
 weekly_item jsonb;
 day_value date;
 local_departure timestamp;
 departure_utc timestamptz;
 arrival_utc timestamptz;
 turnaround_min integer;
 policy_role text;
 n_active integer:=0;
 checked_occurrences integer:=0;
 n_conflicts integer:=0;
 invalid_count integer:=0;
 total_buffer_min integer;
 first_conflict jsonb:=NULL;
 starting_day date;
 ending_day date;
 evidence record;
BEGIN
 IF p_player IS NULL OR p_airline IS NULL OR p_aircraft IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='22023',
   MESSAGE='SECTION9_MAINTENANCE_AIRCRAFT_OWNER_REQUIRED';END IF;
 IF NOT EXISTS(
  SELECT 1 FROM airlinerra_game.airlines a
  JOIN airlinerra_game.world_memberships m
   ON m.world_id=a.world_id AND m.player_id=p_player AND m.state='active'
  JOIN airlinerra_game.airline_aircraft_inventory f
   ON f.airline_id=a.id AND f.id=p_aircraft
   AND f.ownership_type IN('owned','leased') AND f.fleet_status='in_service'
  WHERE a.id=p_airline AND a.world_id=1 AND a.owner_player_id=p_player
 ) THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_MAINTENANCE_AIRCRAFT_NOT_OWNED';END IF;
 IF p_start_utc IS NULL OR p_end_utc IS NULL
 OR p_end_utc<=p_start_utc OR p_end_utc>p_start_utc+interval '630 hours'
 THEN RETURN jsonb_build_object('status','blocked_invalid_maintenance_interval',
   'slotClear',false,'readOnly',true,'chargesPosted',false);END IF;
 clock_proof:=airlinerra_game.section9_verified_berlin_game_hour_v1();
 IF clock_proof->>'authoritativeGameHourAvailable' IS DISTINCT FROM 'true'
 OR p_start_utc<(clock_proof->>'gameHourUtc')::timestamptz
 OR p_start_utc>(clock_proof->>'gameHourUtc')::timestamptz+interval '42 days'
 THEN RETURN jsonb_build_object('status','blocked_unverified_maintenance_game_clock',
   'slotClear',false,'readOnly',true,'chargesPosted',false);END IF;

 SELECT count(*) INTO n_active FROM airlinerra_game.airline_flight_schedule_drafts_v1 s
 WHERE s.world_id=1 AND s.airline_id=p_airline
  AND s.aircraft_inventory_id=p_aircraft AND s.status='active';
 IF n_active>250 THEN RETURN jsonb_build_object(
  'status','blocked_too_many_active_aircraft_schedules','slotClear',false,
  'readOnly',true,'chargesPosted',false);END IF;

 FOR schedule_row IN
  SELECT s.*,cap.schedule_version as capacity_version,
   cap.passenger_seats,cap.cargo_capacity_tonnes,
   aircraft.use_type,
   tz.timezone_iana as origin_tz,
   fleet.configuration_id AS active_configuration,
   fleet.fleet_status
  FROM airlinerra_game.airline_flight_schedule_drafts_v1 s
  LEFT JOIN airlinerra_game.section9_verified_schedule_capacity_v1 cap
    ON cap.schedule_id=s.id AND cap.airline_id=s.airline_id
  LEFT JOIN airlinerra.aircraft_configurations aircraft
    ON aircraft.id=s.configuration_id
  LEFT JOIN airlinerra_game.airport_reference_profiles tz
    ON tz.world_id=1 AND tz.airport_key=s.origin_airport_key
  LEFT JOIN airlinerra_game.airline_aircraft_inventory fleet
    ON fleet.id=s.aircraft_inventory_id AND fleet.airline_id=s.airline_id
  WHERE s.world_id=1 AND s.airline_id=p_airline
   AND s.aircraft_inventory_id=p_aircraft AND s.status='active'
  ORDER BY s.id
 LOOP
  IF schedule_row.operationally_verified IS DISTINCT FROM true
    OR schedule_row.fleet_status IS DISTINCT FROM 'in_service'
    OR schedule_row.active_configuration IS DISTINCT FROM schedule_row.configuration_id
    OR schedule_row.capacity_version IS DISTINCT FROM schedule_row.version
    OR schedule_row.use_type NOT IN ('passenger','cargo','combi')
    OR schedule_row.origin_tz IS NULL
    OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_timezone_names
        WHERE name=schedule_row.origin_tz)
    OR schedule_row.reference_arrival_utc IS NULL
    OR schedule_row.reference_departure_utc IS NULL
    OR schedule_row.reference_arrival_utc<=schedule_row.reference_departure_utc
    OR schedule_row.reference_arrival_utc>schedule_row.reference_departure_utc+
       interval '72 hours'
    OR jsonb_typeof(schedule_row.weekly_schedule) IS DISTINCT FROM 'array'
    OR jsonb_array_length(schedule_row.weekly_schedule) NOT BETWEEN 1 AND 7
  THEN RETURN jsonb_build_object('status','blocked_invalid_activated_aircraft_schedule',
    'slotClear',false,'readOnly',true,'scheduleId',schedule_row.id,
    'chargesPosted',false);END IF;
  policy_role:=CASE WHEN schedule_row.use_type='cargo' THEN 'cargo'
   ELSE 'passenger' END;
  SELECT min_ground_minutes INTO turnaround_min
  FROM airlinerra_game.section9_game_turnaround_policy_v1
  WHERE role=policy_role
    AND max_seats>=coalesce(schedule_row.passenger_seats,0)
  ORDER BY max_seats LIMIT 1;
  IF turnaround_min IS NULL OR turnaround_min NOT BETWEEN 15 AND 360
  THEN RETURN jsonb_build_object('status','blocked_missing_turnaround_policy',
    'slotClear',false,'readOnly',true,'scheduleId',schedule_row.id,
    'chargesPosted',false);END IF;
  total_buffer_min:=greatest(45,turnaround_min);
  starting_day:=((p_start_utc-interval '4 days') AT TIME ZONE
     schedule_row.origin_tz)::date;
  ending_day:=((p_end_utc+interval '1 day') AT TIME ZONE
     schedule_row.origin_tz)::date;
  FOR weekly_item IN
     SELECT value FROM jsonb_array_elements(schedule_row.weekly_schedule)
  LOOP
   IF jsonb_typeof(weekly_item) IS DISTINCT FROM 'object'
   OR coalesce(weekly_item->>'day','') !~ '^[0-6]$'
   OR coalesce(weekly_item->>'time','') !~
    '^([01][0-9]|2[0-3]):[0-5][0-9]$'
   THEN RETURN jsonb_build_object('status','blocked_invalid_weekly_departure',
     'slotClear',false,'readOnly',true,'scheduleId',schedule_row.id,
     'chargesPosted',false);END IF;
   FOR day_value IN
    SELECT v::date FROM generate_series(starting_day::timestamp,
            ending_day::timestamp,interval '1 day') AS v
    WHERE extract(isodow FROM v)::int-1=(weekly_item->>'day')::int
   LOOP
    local_departure:=day_value::timestamp+(weekly_item->>'time')::time;
    departure_utc:=local_departure AT TIME ZONE schedule_row.origin_tz;
    arrival_utc:=departure_utc+
      (schedule_row.reference_arrival_utc-schedule_row.reference_departure_utc);
    IF departure_utc AT TIME ZONE schedule_row.origin_tz
      IS DISTINCT FROM local_departure
      OR EXISTS(
       SELECT 1 FROM generate_series(-12,12) AS alt(i)
       WHERE alt.i<>0 AND
       (departure_utc+make_interval(mins=>alt.i*15)) AT TIME ZONE
         schedule_row.origin_tz=local_departure)
    THEN RETURN jsonb_build_object('status','blocked_ambiguous_or_nonexistent_flight_time',
      'slotClear',false,'readOnly',true,'scheduleId',schedule_row.id,
      'localDeparture',local_departure,'chargesPosted',false);END IF;
    checked_occurrences:=checked_occurrences+1;
    -- Exact overlap, including safe on-ground time around each leg.
    -- e.g., a check may finish 45 minutes before the next departure.
    IF departure_utc<p_end_utc+make_interval(mins=>total_buffer_min)
     AND arrival_utc>p_start_utc-make_interval(mins=>total_buffer_min)
    THEN
     n_conflicts:=n_conflicts+1;
     IF first_conflict IS NULL THEN
      first_conflict:=jsonb_build_object(
        'scheduleId',schedule_row.id,'flightNumber',schedule_row.flight_number,
        'flightDay',day_value,'flightDepartureUtc',departure_utc,
        'flightArrivalUtc',arrival_utc,'groundBufferMinutes',total_buffer_min);
     END IF;
    END IF;
   END LOOP;
  END LOOP;
 END LOOP;
 -- A dated flight remains blocking even if its recurring schedule
 -- later changed, until its dated booking is explicitly cancelled.
 SELECT count(*) INTO invalid_count
 FROM airlinerra_game.section9_dated_flight_occurrences_v1 o
 WHERE o.airline_id=p_airline AND o.aircraft_inventory_id=p_aircraft
  AND o.arrival_utc>p_start_utc-interval '45 minutes'
  AND o.departure_utc<p_end_utc+interval '45 minutes'
  AND NOT (o.booking_status='cancelled' AND EXISTS(
   SELECT 1 FROM airlinerra_game.section9_flight_cancellation_receipts_v1 receipt
   WHERE receipt.occurrence_id=o.id AND receipt.airline_id=o.airline_id
   AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 m
    WHERE m.airline_id=o.airline_id AND m.flight_occurrence_id=receipt.physical_flight_id
      AND m.phase IN('departed','arrived'))
  ));
 RETURN jsonb_build_object(
  'status',CASE WHEN n_conflicts=0 AND invalid_count=0
    THEN 'hourly_maintenance_slot_clear'
    ELSE 'maintenance_conflicts_with_flight_time' END,
  'slotClear',n_conflicts=0 AND invalid_count=0,
  'airlineId',p_airline,'aircraftInventoryId',p_aircraft,
  'worldId',1,'maintenanceStartUtc',p_start_utc,
  'maintenanceEndUtc',p_end_utc,
  'activeSchedulesInspected',n_active,
  'weeklyOccurrencesChecked',checked_occurrences,
  'overlappingRecurringFlights',n_conflicts,
  'overlappingDatedFlights',invalid_count,
  'firstConflict',first_conflict,
  'readOnly',true,'bookingCreated',false,
  'ledgerPosted',false,'chargesPosted',false);
END $function$
;
COMMIT;
