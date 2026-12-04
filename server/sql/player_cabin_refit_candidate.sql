-- Cabin refit release candidate. Not automatically applied.
-- Reuse the game's maintenance reservation, calendar, dispatch and atomic payment engine.
-- A cabin refit is a nonrecurring service, not an airworthiness check.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
ALTER TABLE airlinerra_game.maintenance_check_policy_v1
 DROP CONSTRAINT maintenance_check_policy_v1_check_code_check,
 ADD CONSTRAINT maintenance_check_policy_v1_check_code_check CHECK(check_code IN('daily','weekly','a','b','c','d','cabin_refit')),
 DROP CONSTRAINT maintenance_check_policy_v1_check,
 ADD CONSTRAINT maintenance_check_policy_v1_check CHECK((check_code='cabin_refit' AND num_nonnulls(calendar_interval_hours,calendar_interval_months,flight_hour_interval)=0) OR (check_code<>'cabin_refit' AND num_nonnulls(calendar_interval_hours,calendar_interval_months,flight_hour_interval)>0));
INSERT INTO airlinerra_game.maintenance_check_policy_v1(check_code,display_name,downtime_hours,airport_scope) VALUES('cabin_refit','Cabin refit',48,'type_approved_mro');
CREATE OR REPLACE FUNCTION airlinerra_game.section9_owned_game_maintenance_due_v1(p_player uuid, p_airline uuid, p_aircraft uuid, p_game_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
DECLARE
 base record;
 state record;
 clock record;
 policy record;
 latest record;
 last_anchor date;
 last_hours numeric;
 has_receipt boolean:=false;
 job_block boolean:=false;
 day_start_utc timestamptz;
 day_end_utc timestamptz;
 due_day date;
 due_hours numeric;
 due boolean;
 due_count integer:=0;
 total integer:=0;
 checks jsonb:='[]'::jsonb;
BEGIN
 IF p_player IS NULL OR p_airline IS NULL OR p_aircraft IS NULL OR p_game_day IS NULL
 THEN RAISE EXCEPTION USING ERRCODE='22023',
 MESSAGE='SECTION9_INVALID_GAME_MAINTENANCE_DUE_REQUEST';END IF;
 IF NOT EXISTS (
  SELECT 1 FROM airlinerra_game.airline_aircraft_inventory f
  JOIN airlinerra_game.airlines a ON a.id=f.airline_id AND a.world_id=1
   AND a.owner_player_id=p_player
  JOIN airlinerra_game.world_memberships w
   ON w.world_id=1 AND w.player_id=p_player AND w.state='active'
  WHERE f.id=p_aircraft AND f.airline_id=p_airline
  AND f.ownership_type IN ('owned','leased')
 ) THEN RAISE EXCEPTION USING ERRCODE='42501',
 MESSAGE='SECTION9_GAME_MAINTENANCE_NOT_OWNED';END IF;
 SELECT c.confirmed_game_date,c.clock_source,c.last_verified_at,
        w.state AS world_state
 INTO clock FROM airlinerra_game.holding_world_clock_v1 c
 JOIN public.airlinerra_game_worlds w ON w.id=c.world_id
 WHERE c.world_id=1;
 IF NOT FOUND OR clock.world_state IS DISTINCT FROM 'active'
 OR clock.clock_source IS DISTINCT FROM 'authoritative_game_engine'
 OR clock.last_verified_at IS NULL OR clock.confirmed_game_date IS NULL
 OR p_game_day<clock.confirmed_game_date OR p_game_day>clock.confirmed_game_date+42
 THEN RETURN jsonb_build_object('status','game_clock_unavailable_or_outside_42_day_window',
  'readOnly',true,'gameMaintenanceGrounded',true,'maintenanceReady',false,
  'dispatchApproved',false,'flightActivated',false,'ledgerPosted',false,
  'reason','AUTHORITATIVE_GAME_DATE_REQUIRED'); END IF;
 SELECT b.* INTO base
 FROM airlinerra_game.section9_starter_game_airframe_baselines_v1 b
 WHERE b.aircraft_inventory_id=p_aircraft AND b.airline_id=p_airline
  AND b.owner_player_id=p_player AND b.world_id=1;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','game_baseline_missing',
  'readOnly',true,'gameMaintenanceGrounded',true,
  'maintenanceReady',false,'dispatchApproved',false,
  'flightActivated',false,'ledgerPosted',false,
  'reason','STARTER_GAME_MAINTENANCE_BASELINE_NOT_ESTABLISHED');END IF;
 IF p_game_day<base.game_baseline_date THEN RETURN jsonb_build_object(
  'status','game_baseline_in_future','readOnly',true,'gameMaintenanceGrounded',true,
  'maintenanceReady',false,'dispatchApproved',false,'flightActivated',false,
  'ledgerPosted',false);END IF;
 SELECT m.* INTO state FROM airlinerra_game.aircraft_maintenance_state_v1 m
 WHERE m.aircraft_inventory_id=p_aircraft AND m.airline_id=p_airline;
 IF NOT FOUND OR state.tracked_flight_hours IS NULL OR
   state.tracked_flight_cycles IS NULL OR
   state.tracked_flight_hours<0 OR state.tracked_flight_cycles<0 OR
   state.verified_tracking_started_utc IS NULL
 THEN RETURN jsonb_build_object('status','game_usage_missing',
  'readOnly',true,'gameMaintenanceGrounded',true,
  'maintenanceReady',false,'dispatchApproved',false,
  'flightActivated',false,'ledgerPosted',false);END IF;
 day_start_utc:=p_game_day::timestamp AT TIME ZONE 'Europe/Berlin';
 day_end_utc:=(p_game_day+1)::timestamp AT TIME ZONE 'Europe/Berlin';
 SELECT EXISTS(SELECT 1
  FROM airlinerra_game.section9_game_maintenance_jobs_v1 j
  WHERE j.world_id=1 AND j.airline_id=p_airline AND j.aircraft_inventory_id=p_aircraft
  AND j.game_start_utc<day_end_utc
  AND ((j.status IN ('scheduled','in_progress') AND j.game_end_utc>day_start_utc)
       OR j.status='payment_required'))
 INTO job_block;
 FOR policy IN SELECT * FROM airlinerra_game.maintenance_check_policy_v1 WHERE check_code<>'cabin_refit'
 ORDER BY CASE check_code WHEN 'daily' THEN 1 WHEN 'weekly' THEN 2
  WHEN 'a' THEN 3 WHEN 'b' THEN 4 WHEN 'c' THEN 5 WHEN 'd' THEN 6
  ELSE 7 END LOOP
  total:=total+1;
  due_day:=NULL; due_hours:=NULL; latest:=NULL;
  SELECT r.* INTO latest FROM airlinerra_game.section9_game_maintenance_service_receipts_v1 r
  WHERE r.world_id=1 AND r.airline_id=p_airline
   AND r.aircraft_inventory_id=p_aircraft AND (r.check_code=policy.check_code OR (policy.check_code='daily' AND r.check_code IN ('weekly','a','b','c','d')) OR (policy.check_code='weekly' AND r.check_code IN ('a','b','c','d')))
   AND r.source_kind='verified_game_service_job_v1'
   AND r.paid_ledger_entry_id IS NOT NULL
   AND r.settled_cost_usd>0
   AND EXISTS (
    SELECT 1 FROM airlinerra_game.airline_ledger ledger
    WHERE ledger.id=r.paid_ledger_entry_id
     AND ledger.airline_id=r.airline_id
     AND ledger.entry_kind='EXPENSE'
     AND ledger.amount_usd=-r.settled_cost_usd
   )
   AND r.game_completed_at_utc<day_end_utc
  ORDER BY r.game_completed_at_utc DESC,r.created_at DESC LIMIT 1;
  has_receipt:=FOUND;
  last_anchor:=CASE WHEN has_receipt THEN
     (latest.game_completed_at_utc AT TIME ZONE 'Europe/Berlin')::date
     ELSE base.game_baseline_date END;
  last_hours:=CASE WHEN has_receipt THEN latest.flight_hours_at_game_completion
     ELSE 0::numeric END;
  IF policy.calendar_interval_hours IS NOT NULL THEN
   -- Conservative date-only gate; a more precise flight check is still required.
   due_day:=last_anchor+ceil(policy.calendar_interval_hours::numeric/24)::integer;
  ELSIF policy.calendar_interval_months IS NOT NULL THEN
   due_day:=(last_anchor+make_interval(months=>policy.calendar_interval_months))::date;
  END IF;
  IF policy.flight_hour_interval IS NOT NULL THEN
   due_hours:=last_hours+policy.flight_hour_interval;
  END IF;
  due:=(due_day IS NOT NULL AND p_game_day>=due_day)
    OR (due_hours IS NOT NULL AND state.tracked_flight_hours>=due_hours);
  IF has_receipt AND policy.check_code IN ('daily','weekly') AND p_game_day=(airlinerra_game.section9_verified_world_instant_v1() AT TIME ZONE 'Europe/Berlin')::date THEN
   due:=airlinerra_game.section9_verified_world_instant_v1()>=latest.game_completed_at_utc+make_interval(hours=>policy.calendar_interval_hours);
  END IF;
  IF due THEN due_count:=due_count+1;END IF;
  checks:=checks||jsonb_build_array(jsonb_build_object(
   'checkCode',policy.check_code,'name',policy.display_name,
   'dueGameDate',due_day,'dueAtSinceAllocationHours',due_hours,
   'currentlyDue',due,'groundOnDue',true,'lastSatisfyingCheckCode',CASE WHEN has_receipt THEN latest.check_code ELSE NULL END,'dueAtUtc',CASE WHEN has_receipt AND policy.check_code IN ('daily','weekly') THEN latest.game_completed_at_utc+make_interval(hours=>policy.calendar_interval_hours) ELSE NULL END,
   'downtimeHours',policy.downtime_hours,
   'airportScope',policy.airport_scope,
   'lastCompletedGameCheck',CASE WHEN has_receipt THEN latest.game_completed_at_utc ELSE NULL END,
   'baselineSource',CASE WHEN has_receipt THEN
       'verified_game_service_job_not_physical_airworthiness'
       ELSE 'game_assumed_current_at_commissioning_NOT_actual_completion' END));
 END LOOP;
 IF total<>6 THEN RETURN jsonb_build_object('status','maintenance_policy_incomplete',
  'readOnly',true,'gameMaintenanceGrounded',true,
  'maintenanceReady',false,'dispatchApproved',false,
  'flightActivated',false,'ledgerPosted',false);END IF;
 RETURN jsonb_build_object(
  'status',CASE WHEN due_count>0 THEN 'game_maintenance_due' WHEN job_block THEN 'game_maintenance_job_reserved' ELSE
   'game_maintenance_preview_not_dispatch_approved' END,
  'readOnly',true,'worldId',1,'aircraftInventoryId',p_aircraft,
  'requestedGameDate',p_game_day,'authoritativeGameDate',clock.confirmed_game_date,
  'gameBaselineDate',base.game_baseline_date,
  'gameAgeYears',base.game_age_years,
  'gameConditionPct',(airlinerra_game.section9_game_airframe_condition_v1(p_airline,p_aircraft,airlinerra_game.section9_verified_world_instant_v1())->>'conditionPct')::numeric,
  'gameBaselineSource',base.source_kind,
  'physicallyInspected',false,'realManufactureYearVerified',false,
  'gameMaintenanceGrounded',(due_count>0 OR job_block),'gameJobBlocksDate',job_block,'dueCheckCount',due_count,
  'checks',checks,'gameDatePrecisionOnly',true,
  'hourlyGroundingEnforced',false,'maintenanceCompletionSchedulingConnected',true,
  'maintenanceReady',false,'dispatchApproved',false,
  'flightActivated',false,'ledgerPosted',false);
END $function$
;
CREATE OR REPLACE FUNCTION airlinerra_game.section9_owned_aircraft_maintenance_readiness_v1(p_player uuid, p_airline uuid, p_aircraft uuid, p_game_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
DECLARE
 fleet_row record;
 state_row record;
 clock_row record;
 approved_assessment record;
 blockers text[]:=ARRAY[]::text[];
 expected_checks integer:=0;
 verified_check_types integer:=0;
 completion_count integer:=0;
 refit_plan_count integer:=0;
 tracking_ready boolean:=false;
 condition_proof boolean:=false;
 manufacture_year_proof boolean:=false;
BEGIN
 IF p_player IS NULL OR p_airline IS NULL OR p_aircraft IS NULL
 OR p_game_day IS NULL OR p_game_day NOT BETWEEN DATE '2000-01-01' AND DATE '2199-12-31'
 THEN RAISE EXCEPTION USING ERRCODE='22023',
 MESSAGE='SECTION9_INVALID_MAINTENANCE_READINESS_REQUEST';END IF;

 SELECT f.id,f.airline_id,f.configuration_id,f.registration,f.fleet_status
 INTO fleet_row
 FROM airlinerra_game.airline_aircraft_inventory f
 JOIN airlinerra_game.airlines a ON a.id=f.airline_id
 JOIN airlinerra_game.world_memberships w
  ON w.world_id=a.world_id AND w.player_id=a.owner_player_id AND w.state='active'
 WHERE f.id=p_aircraft AND f.airline_id=p_airline AND a.owner_player_id=p_player
  AND a.world_id=1 AND f.ownership_type IN ('owned','leased');
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',
 MESSAGE='SECTION9_MAINTENANCE_AIRCRAFT_NOT_OWNED';END IF;

 SELECT c.confirmed_game_date,c.clock_source,c.last_verified_at,
   w.state AS world_state
 INTO clock_row FROM airlinerra_game.holding_world_clock_v1 c
 JOIN public.airlinerra_game_worlds w ON w.id=c.world_id
 WHERE c.world_id=1;
 IF NOT FOUND OR clock_row.world_state IS DISTINCT FROM 'active'
 OR clock_row.clock_source IS DISTINCT FROM 'authoritative_game_engine'
 OR clock_row.confirmed_game_date IS DISTINCT FROM p_game_day
 OR clock_row.last_verified_at IS NULL
 THEN RETURN jsonb_build_object(
  'status','verified_game_clock_missing','maintenanceReady',false,
  'readOnly',true,'flightActivated',false,'ledgerPosted',false,
  'blockers',jsonb_build_array('WORLD_CLOCK_NOT_VERIFIED_FOR_MAINTENANCE'));
 END IF;

 SELECT * INTO state_row FROM airlinerra_game.aircraft_maintenance_state_v1 m
 WHERE m.aircraft_inventory_id=p_aircraft AND m.airline_id=p_airline;
 IF NOT FOUND THEN
  RETURN jsonb_build_object(
   'status','maintenance_state_missing',
   'readOnly',true,'maintenanceReady',false,'dispatchApproved',false,
   'usageTrackingVerified',false,'conditionEvidenceVerified',false,
   'manufactureYearVerified',false,'flightActivated',false,'ledgerPosted',false,
   'blockers',jsonb_build_array('AIRCRAFT_MAINTENANCE_STATE_MISSING'));
 ELSE
  tracking_ready:=state_row.verified_tracking_started_utc IS NOT NULL
   AND state_row.tracked_flight_hours IS NOT NULL
   AND state_row.tracked_flight_hours>=0
   AND state_row.tracked_flight_cycles IS NOT NULL
   AND state_row.tracked_flight_cycles>=0
   AND state_row.tracking_source<>'not_started';
  IF NOT tracking_ready
  THEN blockers:=array_append(blockers,'AIRCRAFT_USAGE_COUNTER_NOT_VERIFIED');
  END IF;
 END IF;

 -- This receipt table starts EMPTY. Only a future authenticated game
 -- inspection workflow may enter verified receipts. Neither original starter
 -- allocation nor recorded zero hours qualifies as an inspection.
 SELECT e.* INTO approved_assessment
 FROM airlinerra_game.section9_aircraft_condition_assessments_v1 e
 WHERE e.airline_id=p_airline AND e.aircraft_inventory_id=p_aircraft
  AND e.world_id=1 AND e.source_review_status='verified'
  AND e.verified_game_date<=p_game_day
 ORDER BY e.verified_game_date DESC,e.reviewed_at DESC,e.assessment_id DESC
 LIMIT 1;

 condition_proof:=FOUND AND state_row.condition_pct IS NOT NULL
  AND state_row.condition_pct=approved_assessment.inspected_condition_pct
  AND state_row.condition_basis='verified_game_inspection'
  AND approved_assessment.inspected_condition_pct>0;
 manufacture_year_proof:=FOUND AND state_row.manufacture_year IS NOT NULL
  AND approved_assessment.inspected_manufacture_year IS NOT NULL
  AND state_row.manufacture_year=approved_assessment.inspected_manufacture_year
  AND state_row.manufacture_year_basis='verified_game_inspection';

 IF NOT condition_proof
 THEN blockers:=array_append(blockers,'AIRCRAFT_CONDITION_INSPECTION_NOT_VERIFIED');
 END IF;
 IF NOT manufacture_year_proof
 THEN blockers:=array_append(blockers,'AIRCRAFT_MANUFACTURE_YEAR_NOT_VERIFIED');
 END IF;
 IF fleet_row.fleet_status<>'in_service'
 THEN blockers:=array_append(blockers,'AIRCRAFT_NOT_IN_SERVICE');
 END IF;

 SELECT count(*)::integer INTO expected_checks
 FROM airlinerra_game.maintenance_check_policy_v1 WHERE check_code<>'cabin_refit';
 SELECT count(*)::integer,count(DISTINCT c.check_code)::integer
 INTO completion_count,verified_check_types
 FROM airlinerra_game.aircraft_maintenance_completions_v1 c
 JOIN airlinerra_game.maintenance_check_policy_v1 policy
  ON policy.check_code=c.check_code AND policy.check_code<>'cabin_refit'
 WHERE c.airline_id=p_airline AND c.aircraft_inventory_id=p_aircraft
   AND c.world_id=1
   AND c.source_kind IN
    ('verified_game_engine','verified_game_maintenance_record');
 IF expected_checks=0 OR verified_check_types<expected_checks
 THEN blockers:=array_append(blockers,'MAINTENANCE_CHECK_HISTORY_INCOMPLETE');
 END IF;
 SELECT count(*)::integer INTO refit_plan_count
 FROM airlinerra_game.aircraft_cabin_refit_plans_v1 r
 WHERE r.airline_id=p_airline AND r.aircraft_inventory_id=p_aircraft
  AND r.world_id=1;

 -- These final two Phase 1 capabilities cannot be inferred from a date-only
 -- verification receipt. Due/grounded status requires the signed game-time
 -- and maintenance-job execution/availability ledgers.
 blockers:=array_append(blockers,'MAINTENANCE_DUE_SCHEDULE_NOT_OPERATIONALLY_CONNECTED');
 blockers:=array_append(blockers,'MAINTENANCE_GROUNDING_AND_AVAILABILITY_NOT_CONNECTED');

 RETURN jsonb_build_object(
  'status','maintenance_verification_incomplete',
  'worldId',1,'gameDate',p_game_day,'aircraftRegistration',fleet_row.registration,
  'readOnly',true,'maintenanceReady',false,'dispatchApproved',false,
  'conditionEvidenceVerified',condition_proof,
  'manufactureYearVerified',manufacture_year_proof,
  'usageTrackingVerified',tracking_ready,
  'sinceAllocationHours',CASE WHEN tracking_ready
    THEN state_row.tracked_flight_hours ELSE NULL END,
  'sinceAllocationCycles',CASE WHEN tracking_ready
    THEN state_row.tracked_flight_cycles ELSE NULL END,
  'checkPolicies',expected_checks,'checkTypesWithVerifiedHistory',verified_check_types,
  'verifiedCheckRecords',completion_count,
  'unappliedRefitPlanCount',refit_plan_count,
  'checkDueEvaluationConnected',false,'groundingEvaluationConnected',false,
  'sourceKind','private_game_maintenance_records_not_player_claims',
  'blockers',to_jsonb(blockers),
  'aircraftConditionChanged',false,'maintenanceCompleted',false,
  'flightActivated',false,'movementRecorded',false,'ledgerPosted',false);
END $function$
;
CREATE OR REPLACE VIEW airlinerra_game.aircraft_maintenance_check_overview_v1 AS
SELECT i.id AS aircraft_inventory_id,
    i.airline_id,
    i.registration,
    c.check_code,
    c.display_name,
    c.downtime_hours,
    c.airport_scope,
    m.group_id,
    g.group_name,
    s.manufacture_year,
    s.manufacture_year_basis,
    s.condition_pct,
    s.condition_basis,
    s.verified_tracking_started_utc,
    s.tracked_flight_hours,
    s.tracked_flight_cycles,
    history.completed_at_utc AS last_completed_utc,
    history.flight_hours_at_completion AS last_completed_at_flight_hours,
        CASE c.check_code
            WHEN 'daily'::text THEN g.daily_usd
            WHEN 'weekly'::text THEN g.weekly_usd
            WHEN 'a'::text THEN g.a_usd
            WHEN 'b'::text THEN g.b_usd
            WHEN 'c'::text THEN g.c_usd
            WHEN 'd'::text THEN g.d_usd
            ELSE NULL::numeric
        END AS base_estimate_usd,
    'provisional_game_tariff_not_vendor_quote'::text AS cost_evidence
   FROM airlinerra_game.airline_aircraft_inventory i
     LEFT JOIN airlinerra_game.aircraft_maintenance_state_v1 s ON s.aircraft_inventory_id = i.id
     JOIN airlinerra_game.maintenance_model_group_v1 m ON m.configuration_id = i.configuration_id
     JOIN airlinerra_game.maintenance_cost_groups_v1 g ON g.group_id = m.group_id
     CROSS JOIN airlinerra_game.maintenance_check_policy_v1 c
     LEFT JOIN LATERAL ( SELECT h.completed_at_utc,
            h.flight_hours_at_completion
           FROM airlinerra_game.aircraft_maintenance_completions_v1 h
          WHERE h.aircraft_inventory_id = i.id AND h.check_code = c.check_code
          ORDER BY h.completed_at_utc DESC, h.completion_id DESC
         LIMIT 1) history ON true WHERE c.check_code<>'cabin_refit';

CREATE TABLE airlinerra_game.cabin_refit_bookings_v1(
 job_id uuid PRIMARY KEY REFERENCES airlinerra_game.section9_game_maintenance_jobs_v1(job_id),
 request_id uuid NOT NULL UNIQUE,
 airline_id uuid NOT NULL REFERENCES airlinerra_game.airlines(id),
 aircraft_inventory_id uuid NOT NULL REFERENCES airlinerra_game.airline_aircraft_inventory(id),
 request_payload jsonb NOT NULL,
 cabin_snapshot jsonb NOT NULL,
 applied_at timestamptz
);
ALTER TABLE airlinerra_game.cabin_refit_bookings_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.cabin_refit_bookings_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION airlinerra_game.book_owned_cabin_refit_v1(p_player uuid,p_airline uuid,p_aircraft uuid,p_source text,p_layout text,p_airport text,p_provider text,p_start timestamptz,p_expected numeric,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE f record; plan record; existing record; loc record; s record; seat record; j record; old record;
 payload jsonb; snap jsonb; pos jsonb; proof jsonb; t timestamptz; finish timestamptz; k text;
 cnt integer:=0; n integer; used numeric:=0; equipment numeric:=0; cost numeric; balance numeric; reserved numeric; hours numeric; condition numeric; job uuid;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 IF p_source NOT IN('default','model','aircraft') OR p_source IS NULL OR p_layout IS NULL OR p_airport IS NULL OR p_provider IS NULL OR p_start IS NULL OR p_expected IS NULL OR p_expected<=0 OR p_request IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023';END IF;
 SELECT i.id,i.configuration_id,i.fleet_status,i.ownership_type,c.reference_seat_units,c.standard_economy_seats,c.use_type INTO f
 FROM airlinerra_game.airline_aircraft_inventory i JOIN airlinerra_game.airlines a ON a.id=i.airline_id AND a.world_id=1 AND a.owner_player_id=p_player JOIN airlinerra_game.world_memberships w ON w.world_id=1 AND w.player_id=p_player AND w.state='active' JOIN airlinerra_game.cabin_model_standard_v1 c ON c.configuration_id=i.configuration_id WHERE i.id=p_aircraft AND i.airline_id=p_airline FOR UPDATE OF i;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 payload:=jsonb_build_array(p_airline,p_aircraft,p_source,p_layout,p_airport,p_provider,p_start,p_expected);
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
 IF (existing.installed_economy,existing.installed_premium,existing.installed_business,existing.installed_first,existing.installed_economy_type,existing.installed_premium_type,existing.installed_business_type,existing.installed_first_type,existing.installed_extra_legroom_cm) IS NOT DISTINCT FROM (plan.economy_seats,plan.premium_seats,plan.business_seats,plan.first_seats,plan.economy_type,plan.premium_type,plan.business_type,plan.first_type,plan.extra_legroom_cm) THEN RETURN jsonb_build_object('status','layout_already_installed','created',false);END IF;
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
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.book_owned_cabin_refit_v1(uuid,uuid,uuid,text,text,text,text,timestamptz,numeric,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Apply the immutable saved layout only after successful maintenance payment.
CREATE FUNCTION airlinerra_game.apply_completed_cabin_refit_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE b record; p jsonb;
BEGIN
 IF NEW.check_code<>'cabin_refit' OR NEW.status<>'completed' OR OLD.status='completed' THEN RETURN NEW;END IF;
 SELECT * INTO STRICT b FROM airlinerra_game.cabin_refit_bookings_v1 WHERE job_id=NEW.job_id AND airline_id=NEW.airline_id AND aircraft_inventory_id=NEW.aircraft_inventory_id FOR UPDATE;
 IF b.applied_at IS NOT NULL OR NEW.paid_ledger_entry_id IS NULL OR NOT EXISTS(SELECT 1 FROM airlinerra_game.airline_ledger WHERE id=NEW.paid_ledger_entry_id AND airline_id=NEW.airline_id AND entry_kind='EXPENSE' AND amount_usd=-NEW.quoted_cost_usd) THEN RAISE EXCEPTION 'REFIT_COMPLETION_PAYMENT_NOT_VERIFIED';END IF;
 p:=b.cabin_snapshot;
 UPDATE airlinerra_game.aircraft_installed_cabins_v1 SET installed_economy=(p->>'economy_seats')::int,installed_premium=(p->>'premium_seats')::int,installed_business=(p->>'business_seats')::int,installed_first=(p->>'first_seats')::int,installed_economy_type=p->>'economy_type',installed_premium_type=p->>'premium_type',installed_business_type=p->>'business_type',installed_first_type=p->>'first_type',installed_extra_legroom_cm=(p->>'extra_legroom_cm')::numeric,installed_source='verified_game_refit',updated_at=clock_timestamp() WHERE aircraft_inventory_id=b.aircraft_inventory_id AND airline_id=b.airline_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFIT_INSTALLED_CABIN_NOT_FOUND';END IF;
 UPDATE airlinerra_game.cabin_refit_bookings_v1 SET applied_at=NEW.engine_completion_observed_at WHERE job_id=NEW.job_id;
 INSERT INTO airlinerra_game.section9_fleet_crew_capacity_cache_v1(airline_id,revision) VALUES(NEW.airline_id,1) ON CONFLICT(airline_id) DO UPDATE SET revision=airlinerra_game.section9_fleet_crew_capacity_cache_v1.revision+1,payload=NULL,computed_at=NULL;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.apply_completed_cabin_refit_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER apply_completed_cabin_refit AFTER UPDATE OF status ON airlinerra_game.section9_game_maintenance_jobs_v1 FOR EACH ROW WHEN(NEW.check_code='cabin_refit' AND NEW.status='completed' AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION airlinerra_game.apply_completed_cabin_refit_v1();
-- Keep route capacity certification from becoming stale while a refit is pending.
CREATE FUNCTION airlinerra_game.guard_route_during_cabin_refit_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 IF NEW.status='active' THEN
  PERFORM 1 FROM airlinerra_game.airline_aircraft_inventory WHERE id=NEW.aircraft_inventory_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM airlinerra_game.section9_game_maintenance_jobs_v1 j WHERE j.aircraft_inventory_id=NEW.aircraft_inventory_id AND j.check_code='cabin_refit' AND j.status IN('scheduled','in_progress','payment_required')) THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='CABIN_REFIT_PENDING_ROUTE_ACTIVATION_BLOCKED';END IF;
 END IF;RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.guard_route_during_cabin_refit_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_route_during_cabin_refit BEFORE INSERT OR UPDATE OF status,aircraft_inventory_id ON airlinerra_game.airline_flight_schedule_drafts_v1 FOR EACH ROW EXECUTE FUNCTION airlinerra_game.guard_route_during_cabin_refit_v1();
COMMIT;
