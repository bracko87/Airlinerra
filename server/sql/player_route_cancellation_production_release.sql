-- Production installation, tested on the live schema in a rolled-back transaction.
-- Does not cancel routes. Uses existing unpaid-reservation recovery; no invented compensation rates.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $guard$ BEGIN
 IF current_user<>'postgres' OR to_regclass('airlinerra_game.route_closure_requests_v1') IS NOT NULL OR to_regclass('airlinerra_game.route_cancellation_receipts_v1') IS NOT NULL OR to_regprocedure('airlinerra_game.owned_route_cancellation_v1(uuid,uuid,uuid,text,uuid,timestamptz,text,uuid)') IS NOT NULL OR EXISTS(SELECT 1 FROM cron.job WHERE jobname='airlinerra-player-route-closures-v1') THEN RAISE EXCEPTION 'Unexpected route cancellation installation state';END IF;
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_disruption_release_v1 WHERE world_id=1 AND cancellation_enabled) THEN RAISE EXCEPTION 'Existing cancellation engine not active';END IF;
END $guard$;
CREATE TABLE airlinerra_game.route_closure_requests_v1(
 schedule_id uuid PRIMARY KEY REFERENCES airlinerra_game.airline_flight_schedule_drafts_v1(id),
 airline_id uuid NOT NULL REFERENCES airlinerra_game.airlines(id),
 effective_utc timestamptz NOT NULL, requested_at timestamptz NOT NULL,
 mode text NOT NULL CHECK(mode IN('immediate','notice','notice3','tomorrow')),
 closed_at timestamptz, slots_released integer CHECK(slots_released>=0)
);
CREATE TABLE airlinerra_game.route_cancellation_receipts_v1(
 request_key uuid PRIMARY KEY, airline_id uuid NOT NULL, schedule_id uuid NOT NULL,
 mode text NOT NULL, occurrence_id uuid, quoted_effective_utc timestamptz NOT NULL, result jsonb NOT NULL
);
ALTER TABLE airlinerra_game.route_closure_requests_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE airlinerra_game.route_cancellation_receipts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.route_closure_requests_v1,airlinerra_game.route_cancellation_receipts_v1 FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE airlinerra_game.section9_flight_cancellation_receipts_v1
 DROP CONSTRAINT section9_flight_cancellation_receipts_v1_reason_check,
 ADD CONSTRAINT section9_flight_cancellation_receipts_v1_reason_check CHECK(reason IN('maximum_delay_exceeded','aircraft_at_wrong_airport','player_route_cancellation','player_flight_cancellation'));
CREATE OR REPLACE FUNCTION airlinerra_game.section9_cancel_unflown_occurrence_v1(p_occurrence uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
DECLARE o record; c record; prior record; physical text; seats int; held int; gross numeric; n int; v_now timestamptz;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FLIGHT_CANCELLATION';END IF;
 IF p_reason IS NULL OR p_reason NOT IN ('maximum_delay_exceeded','aircraft_at_wrong_airport','player_route_cancellation','player_flight_cancellation') THEN RAISE EXCEPTION 'INVALID_CANCELLATION_REASON';END IF;
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_disruption_release_v1 WHERE world_id=1 AND cancellation_enabled) THEN RETURN jsonb_build_object('status','flight_cancellation_not_released','cancelled',false,'ledgerPosted',false);END IF;
 -- Serialize against signed commercial dispatch.
 PERFORM pg_advisory_xact_lock(583729,10041);
 SELECT * INTO prior FROM airlinerra_game.section9_flight_cancellation_receipts_v1 WHERE occurrence_id=p_occurrence;
 IF FOUND THEN RETURN jsonb_build_object('status','flight_cancelled','cancelled',true,'replayed',true,'ledgerPosted',false);END IF;
 SELECT * INTO o FROM airlinerra_game.section9_dated_flight_occurrences_v1 WHERE id=p_occurrence;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unknown_occurrence','cancelled',false,'ledgerPosted',false);END IF;
 physical:=o.schedule_id::text||':'||o.flight_local_date::text||':'||o.weekly_entry::text;
 -- Existing ticket writers lock capacity before occurrence.
 SELECT * INTO c FROM airlinerra_game.section9_occurrence_capacity_inventory_v1 WHERE physical_flight_id=physical FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','capacity_missing','cancelled',false,'ledgerPosted',false);END IF;
 SELECT * INTO o FROM airlinerra_game.section9_dated_flight_occurrences_v1 WHERE id=p_occurrence FOR UPDATE;
 IF o.booking_status<>'open' OR o.source_kind<>'game_verified_saleable_schedule_v1' OR c.airline_id<>o.airline_id OR c.schedule_version<>o.schedule_version OR o.recognized_revenue_usd<>0 THEN RETURN jsonb_build_object('status','flight_not_cancellable','cancelled',false,'ledgerPosted',false);END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 WHERE flight_occurrence_id=physical) OR EXISTS(SELECT 1 FROM airlinerra_game.section9_actual_ticket_finance_preparations_v1 WHERE physical_flight_id=physical) THEN RETURN jsonb_build_object('status','flight_already_operated_or_settled','cancelled',false,'ledgerPosted',false);END IF;
 -- Connecting journeys and mixed cargo require a separate atomic multi-leg
 -- cancellation transaction, not cancellation of half an itinerary.
 IF c.cargo_held_tonnes<>0 OR EXISTS(SELECT 1 FROM airlinerra_game.section9_atomic_itinerary_holds_v1 h WHERE physical=ANY(h.physical_flight_ids) AND h.status='preflight_only' AND (cardinality(h.physical_flight_ids)<>1 OR h.cargo_tonnes<>0)) THEN RETURN jsonb_build_object('status','connecting_or_cargo_recovery_required','cancelled',false,'ledgerPosted',false);END IF;
 SELECT coalesce(sum(seats_requested),0),coalesce(sum(seats_requested*quoted_fare_usd),0) INTO seats,gross FROM airlinerra_game.section9_passenger_reservation_batches_v1 WHERE occurrence_id=o.id AND reservation_status='reserved' AND NOT paid_upfront AND recognized_revenue_usd=0;
 IF seats<>o.booked_seats OR c.passengers_held<seats OR EXISTS(SELECT 1 FROM airlinerra_game.section9_passenger_reservation_batches_v1 WHERE occurrence_id=o.id AND (paid_upfront OR recognized_revenue_usd<>0)) THEN RETURN jsonb_build_object('status','reservation_reconciliation_required','cancelled',false,'ledgerPosted',false);END IF;
 v_now:=airlinerra_game.section9_verified_world_instant_v1();IF v_now IS NULL THEN RETURN jsonb_build_object('status','clock_unavailable','cancelled',false,'ledgerPosted',false);END IF;
 held:=c.passengers_held;
 UPDATE airlinerra_game.section9_passenger_reservation_batches_v1 SET reservation_status='cancelled' WHERE occurrence_id=o.id AND reservation_status IN ('reserved','unissued');
 UPDATE airlinerra_game.section9_atomic_itinerary_holds_v1 SET status='cancelled' WHERE physical=ANY(physical_flight_ids) AND status='preflight_only';
 GET DIAGNOSTICS n=ROW_COUNT;
 UPDATE airlinerra_game.section9_occurrence_capacity_inventory_v1 SET passengers_held=0 WHERE physical_flight_id=physical;
 UPDATE airlinerra_game.section9_dated_flight_occurrences_v1 SET booking_status='cancelled',booked_seats=0 WHERE id=o.id;
 INSERT INTO airlinerra_game.section9_flight_cancellation_receipts_v1 VALUES(o.id,physical,o.airline_id,v_now,p_reason,seats,held,n,gross);
 RETURN jsonb_build_object('status','flight_cancelled','cancelled',true,'replayed',false,'cancelledSeats',seats,'releasedHeldSeats',held,'cancelledHolds',n,'foregoneTicketQuoteUsd',gross,'refundUsd',0,'ledgerPosted',false,'weeklyScheduleRetained',true);
END $function$
;
CREATE OR REPLACE FUNCTION airlinerra_game.section9_guard_schedule_activation_update_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
DECLARE proof record; release_record record; clock_record record;
BEGIN
 -- Prevent direct INSERT of an active/verified schedule: every schedule
 -- must enter as a draft and only the guarded transition may activate it.
 IF TG_OP='INSERT' THEN
  IF NEW.status='draft' AND NEW.operationally_verified=false
  THEN RETURN NEW;END IF;
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_ACTIVE_SCHEDULE_INSERT_NOT_AUTHORIZED';
 END IF;
 IF OLD.status='cancelled' THEN
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_CANCELLED_CERTIFIED_DRAFT_IMMUTABLE';
 END IF;
 IF OLD.status='active' AND OLD.operationally_verified=true
 AND NEW.status='cancelled' AND NEW.operationally_verified=false
 AND current_user='postgres' AND current_setting('airlinerra.player_route_close',true)=OLD.id::text
 AND EXISTS(SELECT 1 FROM airlinerra_game.route_closure_requests_v1 c WHERE c.schedule_id=OLD.id AND c.closed_at IS NOT NULL)
 AND (to_jsonb(NEW)-'status'-'operationally_verified'-'updated_at')=(to_jsonb(OLD)-'status'-'operationally_verified'-'updated_at')
 THEN RETURN NEW;END IF;
 IF OLD.status='active' THEN
  RAISE EXCEPTION USING ERRCODE='42501',
   MESSAGE='SECTION9_ACTIVE_SCHEDULE_IMMUTABLE';
 END IF;
 -- Audit preserving cancellation is a one-way, privileged state change.
 -- The original certification events retain their RESTRICT foreign key.
 IF OLD.status='draft' AND OLD.operationally_verified=false
  AND NEW.status='cancelled' AND NEW.operationally_verified=false
  AND current_user='postgres'
  AND current_setting('airlinerra.signed_draft_cancel',true) IS NOT DISTINCT FROM OLD.id::text
  AND (to_jsonb(NEW)-'status'-'updated_at')
      IS NOT DISTINCT FROM (to_jsonb(OLD)-'status'-'updated_at')
 THEN RETURN NEW;END IF;
 IF NEW.status IS NOT DISTINCT FROM OLD.status
    AND NEW.operationally_verified IS NOT DISTINCT FROM OLD.operationally_verified
 THEN RETURN NEW; END IF;
 IF OLD.status IS DISTINCT FROM 'draft'
    OR OLD.operationally_verified IS DISTINCT FROM false
    OR NEW.status IS DISTINCT FROM 'active'
    OR NEW.operationally_verified IS DISTINCT FROM true
    OR (to_jsonb(NEW)-'status'-'operationally_verified'-'updated_at')
       IS DISTINCT FROM
       (to_jsonb(OLD)-'status'-'operationally_verified'-'updated_at')
 THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_UNAUTHORIZED_SCHEDULE_STATE_CHANGE';
 END IF;
 SELECT * INTO proof
 FROM airlinerra_game.section9_schedule_activation_preparations_v1
 WHERE schedule_id=OLD.id AND schedule_version=OLD.version
    AND airline_id=OLD.airline_id AND aircraft_inventory_id=OLD.aircraft_inventory_id
 FOR SHARE;
 SELECT * INTO release_record
 FROM airlinerra_game.section9_activation_release_policy_v1
 WHERE world_id=1 FOR SHARE;
 SELECT confirmed_game_date,clock_source,last_verified_at
 INTO clock_record FROM airlinerra_game.holding_world_clock_v1
 WHERE world_id=1 FOR SHARE;
 IF (airlinerra_game.section9_aoc_flight_release_readiness_v1(
      OLD.airline_id,clock_record.confirmed_game_date)->>'authorized') IS DISTINCT FROM 'true'
 THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_AOC_NOT_VERIFIED_FOR_SCHEDULE_ACTIVATION';
 END IF;
 IF proof.fingerprint_md5 IS DISTINCT FROM
     airlinerra_game.section9_activation_evidence_fingerprint_v1(OLD.id)
 OR proof.verified_game_date IS DISTINCT FROM clock_record.confirmed_game_date
 OR proof.release_reference IS DISTINCT FROM release_record.release_reference
 OR release_record.release_state IS DISTINCT FROM 'enabled'
 OR release_record.enabled_at IS NULL OR release_record.reviewed_at IS NULL
 OR clock_record.clock_source IS DISTINCT FROM 'authoritative_game_engine'
 OR clock_record.last_verified_at IS NULL
 OR NOT EXISTS(
   SELECT 1 FROM airlinerra_game.section9_verified_game_tick_receipts_v1 r
   WHERE r.world_id=1 AND r.game_date=proof.verified_game_date
 )
 THEN RAISE EXCEPTION USING ERRCODE='42501',
  MESSAGE='SECTION9_SCHEDULE_ACTIVATION_NOT_PREPARED_OR_RELEASED';
 END IF;
 RETURN NEW;
END $function$
;
CREATE OR REPLACE FUNCTION airlinerra_game.section9_verified_saleable_departure_window_v1(p_schedule uuid, p_local_date date, p_weekly_entry integer, p_hour_utc timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
DECLARE
 flight record;
 weekly_item jsonb;
 expected_local timestamp;
 expected_utc timestamptz;
 valid_time boolean:=false;
BEGIN
 IF p_schedule IS NULL OR p_local_date IS NULL
 OR p_weekly_entry IS NULL OR p_weekly_entry NOT BETWEEN 1 AND 7
 OR p_hour_utc IS NULL
 THEN RETURN jsonb_build_object('withinWindow',false,'readOnly',true);END IF;
 SELECT s.weekly_schedule,s.reference_departure_utc,
  s.reference_arrival_utc,s.status,s.operationally_verified,
  tz.timezone_iana
 INTO flight
 FROM airlinerra_game.airline_flight_schedule_drafts_v1 s
 JOIN airlinerra_game.airport_reference_profiles tz
 ON tz.world_id=1 AND tz.airport_key=s.origin_airport_key
 JOIN pg_catalog.pg_timezone_names n ON n.name=tz.timezone_iana
 WHERE s.id=p_schedule AND s.world_id=1;
 IF NOT FOUND OR flight.status<>'active' OR
  flight.operationally_verified IS DISTINCT FROM true
 OR jsonb_typeof(flight.weekly_schedule) IS DISTINCT FROM 'array'
 OR jsonb_array_length(flight.weekly_schedule)<p_weekly_entry
 OR flight.reference_arrival_utc<=flight.reference_departure_utc
 OR flight.reference_arrival_utc>flight.reference_departure_utc+interval '72 hours'
 THEN RETURN jsonb_build_object('withinWindow',false,'readOnly',true);END IF;
 weekly_item:=flight.weekly_schedule->(p_weekly_entry-1);
 IF jsonb_typeof(weekly_item)<>'object'
 OR coalesce(weekly_item->>'day','') !~ '^[0-6]$'
 OR coalesce(weekly_item->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
 OR (weekly_item->>'day')::integer<>extract(isodow from p_local_date)::integer-1
 THEN RETURN jsonb_build_object('withinWindow',false,'readOnly',true);END IF;
 expected_local:=p_local_date::timestamp+(weekly_item->>'time')::time;
 expected_utc:=expected_local AT TIME ZONE flight.timezone_iana;
 valid_time:=(expected_utc AT TIME ZONE flight.timezone_iana)=expected_local
  AND NOT EXISTS(
   SELECT 1 FROM generate_series(-12,12) alt(i)
   WHERE alt.i<>0 AND ((expected_utc+make_interval(mins=>alt.i*15))
    AT TIME ZONE flight.timezone_iana)=expected_local
  );
 RETURN jsonb_build_object(
  'withinWindow',coalesce(valid_time,false)
   AND NOT EXISTS(SELECT 1 FROM airlinerra_game.route_closure_requests_v1 c WHERE c.schedule_id=p_schedule AND expected_utc>=c.effective_utc)
   AND expected_utc>p_hour_utc
   AND expected_utc<=p_hour_utc+interval '7 days',
  'departureUtc',expected_utc,
  'readOnly',true,
  'scheduleProof',true,
  'gameClockReferenceUtc',p_hour_utc);
END $function$
;
CREATE OR REPLACE FUNCTION airlinerra_game.section9_cancelled_capacity_guard_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'airlinerra_game', 'pg_catalog'
AS $function$
BEGIN
 IF (NEW.passengers_held>OLD.passengers_held OR NEW.cargo_held_tonnes>OLD.cargo_held_tonnes) AND (EXISTS(SELECT 1 FROM airlinerra_game.section9_flight_cancellation_receipts_v1 WHERE physical_flight_id=OLD.physical_flight_id)
 OR EXISTS(SELECT 1 FROM airlinerra_game.route_closure_requests_v1 c WHERE c.schedule_id=OLD.schedule_id AND OLD.departure_utc>=c.effective_utc)) THEN RAISE EXCEPTION 'SECTION9_CANCELLED_OCCURRENCE_CAPACITY_CLOSED';END IF;
 RETURN NEW;
END $function$
;

CREATE FUNCTION airlinerra_game.finalize_player_route_closure_v1(p_schedule uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE c record;s record;n int;t timestamptz;prev text;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(583729,10041);
 PERFORM pg_advisory_xact_lock(583729,10027);
 SELECT * INTO c FROM airlinerra_game.route_closure_requests_v1 WHERE schedule_id=p_schedule FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_closure_request');END IF;
 IF c.closed_at IS NOT NULL THEN RETURN jsonb_build_object('status','route_closed','slotsReleased',c.slots_released);END IF;
 t:=airlinerra_game.section9_verified_world_instant_v1();
 IF t IS NULL OR t<c.effective_utc THEN RETURN jsonb_build_object('status','closure_scheduled','effectiveUtc',c.effective_utc);END IF;
 SELECT * INTO STRICT s FROM airlinerra_game.airline_flight_schedule_drafts_v1 WHERE id=p_schedule AND airline_id=c.airline_id FOR UPDATE;
 -- Existing settlement requires an active schedule, so preserve it until financial posting is complete.
 IF EXISTS(SELECT 1 FROM airlinerra_game.section9_dated_flight_occurrences_v1 o WHERE o.schedule_id=p_schedule AND o.booking_status IN('open','closed') AND NOT EXISTS(
  SELECT 1 FROM airlinerra_game.section9_route_posted_flight_financials_v1 f WHERE f.physical_flight_id=o.schedule_id::text||':'||o.flight_local_date::text||':'||o.weekly_entry::text))
 OR EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 d WHERE d.schedule_id=p_schedule AND d.phase='departed' AND NOT EXISTS(
  SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 a WHERE a.flight_occurrence_id=d.flight_occurrence_id AND a.phase='arrived'))
 THEN RETURN jsonb_build_object('status','awaiting_final_flights','effectiveUtc',c.effective_utc);END IF;
 PERFORM 1 FROM airlinerra_game.section6_airport_slot_capacity_v1 x WHERE x.world_id=1 AND x.airport_key IN(s.origin_airport_key,s.destination_airport_key) ORDER BY x.airport_key FOR UPDATE;
 UPDATE airlinerra_game.route_closure_requests_v1 SET closed_at=t WHERE schedule_id=p_schedule;
 prev:=current_setting('airlinerra.player_route_close',true);
 PERFORM set_config('airlinerra.player_route_close',p_schedule::text,true);
 UPDATE airlinerra_game.airline_flight_schedule_drafts_v1 SET status='cancelled',operationally_verified=false,updated_at=clock_timestamp() WHERE id=p_schedule AND status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'ROUTE_CLOSE_STATE_CHANGED';END IF;
 PERFORM set_config('airlinerra.player_route_close',coalesce(prev,''),true);
 DELETE FROM airlinerra_game.section6_weekly_airport_slot_reservations_v1 WHERE schedule_id=p_schedule;
 GET DIAGNOSTICS n=ROW_COUNT;
 UPDATE airlinerra_game.route_closure_requests_v1 SET slots_released=n WHERE schedule_id=p_schedule;
 RETURN jsonb_build_object('status','route_closed','slotsReleased',n,'historyPreserved',true);
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.finalize_player_route_closure_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION airlinerra_game.owned_route_cancellation_v1(p_player uuid,p_airline uuid,p_schedule uuid,p_mode text,p_occurrence uuid,p_effective timestamptz,p_quote text,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE s record; cancelled_occurrence record; prior record; c record; t timestamptz; cutoff timestamptz;
 flights jsonb; affected jsonb; q text; response jsonb; closure jsonb;n int;seats int;notice_interval interval;short_notice_seats int;foregone numeric;details jsonb;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 IF p_mode IS NULL OR p_mode NOT IN('immediate','notice','notice3','tomorrow','flight','today') THEN RAISE EXCEPTION USING ERRCODE='22023';END IF;
 IF p_request IS NOT NULL THEN
  PERFORM pg_advisory_xact_lock(583729,10041);PERFORM pg_advisory_xact_lock(583729,10027);
 END IF;
 SELECT d.* INTO s FROM airlinerra_game.airline_flight_schedule_drafts_v1 d
 JOIN airlinerra_game.airlines a ON a.id=d.airline_id AND a.owner_player_id=p_player AND a.world_id=1
 JOIN airlinerra_game.world_memberships w ON w.world_id=1 AND w.player_id=p_player AND w.state='active'
 WHERE d.id=p_schedule AND d.airline_id=p_airline AND d.world_id=1;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 IF p_request IS NOT NULL THEN
  SELECT * INTO prior FROM airlinerra_game.route_cancellation_receipts_v1 WHERE request_key=p_request;
  IF FOUND THEN
   IF prior.airline_id<>p_airline OR prior.schedule_id<>p_schedule OR prior.mode<>p_mode OR prior.occurrence_id IS DISTINCT FROM p_occurrence OR prior.quoted_effective_utc IS DISTINCT FROM p_effective THEN RAISE EXCEPTION USING ERRCODE='23505';END IF;
   RETURN prior.result||jsonb_build_object('replayed',true);
  END IF;
  PERFORM 1 FROM airlinerra_game.airline_flight_schedule_drafts_v1 WHERE id=p_schedule FOR UPDATE;
  PERFORM 1 FROM airlinerra_game.section9_occurrence_capacity_inventory_v1 x WHERE x.schedule_id=p_schedule ORDER BY x.physical_flight_id FOR UPDATE;
  PERFORM 1 FROM airlinerra_game.section9_dated_flight_occurrences_v1 x WHERE x.schedule_id=p_schedule ORDER BY x.id FOR UPDATE;
 END IF;
 SELECT * INTO c FROM airlinerra_game.route_closure_requests_v1 WHERE schedule_id=p_schedule;
 IF FOUND THEN RETURN jsonb_build_object('status',CASE WHEN c.closed_at IS NULL THEN 'closure_already_scheduled' ELSE 'route_already_closed' END,'scheduleId',p_schedule,'effectiveUtc',c.effective_utc,'confirmed',false);END IF;
 IF s.status<>'active' OR NOT s.operationally_verified THEN RETURN jsonb_build_object('status','active_route_required','confirmed',false);END IF;
 t:=airlinerra_game.section9_verified_world_instant_v1();
 IF t IS NULL THEN RETURN jsonb_build_object('status','game_clock_unavailable','confirmed',false);END IF;
 notice_interval:=CASE p_mode WHEN 'notice' THEN interval '168 hours' WHEN 'notice3' THEN interval '72 hours' WHEN 'tomorrow' THEN interval '24 hours' ELSE interval '0' END;
 cutoff:=coalesce(p_effective, date_trunc('minute',t)+notice_interval+CASE WHEN notice_interval>interval '0' THEN interval '5 minutes' ELSE interval '0' END);
 IF p_request IS NOT NULL AND (p_effective IS NULL OR p_quote IS NULL OR CASE WHEN notice_interval>interval '0' THEN cutoff<t+notice_interval OR cutoff>t+notice_interval+interval '5 minutes' ELSE cutoff<t-interval '5 minutes' OR cutoff>t END) THEN RETURN jsonb_build_object('status','preview_expired','confirmed',false);END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('occurrenceId',x.id,'departureUtc',x.departure_utc,'bookedSeats',x.booked_seats) ORDER BY x.departure_utc,x.id),'[]'::jsonb) INTO flights
 FROM airlinerra_game.section9_dated_flight_occurrences_v1 x WHERE x.schedule_id=p_schedule AND x.booking_status='open'
 AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 m WHERE m.flight_occurrence_id=x.schedule_id::text||':'||x.flight_local_date::text||':'||x.weekly_entry::text)
 AND (p_mode<>'today' OR x.flight_local_date=(t AT TIME ZONE (SELECT timezone_iana FROM airlinerra_game.airport_reference_profiles WHERE world_id=1 AND airport_key=s.origin_airport_key))::date);
 IF p_mode IN('flight','today') AND p_occurrence IS NULL THEN RETURN jsonb_build_object('status','choose_flight','scheduleId',p_schedule,'flights',flights,'confirmed',false);END IF;
 SELECT coalesce(jsonb_agg(f ORDER BY f->>'departureUtc',f->>'occurrenceId'),'[]'::jsonb),count(*)::int,coalesce(sum((f->>'bookedSeats')::int),0)::int INTO affected,n,seats
 FROM jsonb_array_elements(flights) f WHERE p_mode='immediate' OR p_mode IN('notice','notice3','tomorrow') AND (f->>'departureUtc')::timestamptz>=cutoff OR p_mode IN('flight','today') AND f->>'occurrenceId'=p_occurrence::text;
 IF p_mode IN('flight','today') AND n<>1 THEN RETURN jsonb_build_object('status','flight_not_available','confirmed',false);END IF;
 -- Do not silently drop closed-but-unflown flights, orphan capacity, prepaid tickets or cargo.
 IF p_mode IN('immediate','notice','notice3','tomorrow') AND EXISTS(SELECT 1 FROM airlinerra_game.section9_dated_flight_occurrences_v1 x WHERE x.schedule_id=p_schedule AND x.booking_status='closed' AND (p_mode='immediate' OR x.departure_utc>=cutoff) AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 m WHERE m.flight_occurrence_id=x.schedule_id::text||':'||x.flight_local_date::text||':'||x.weekly_entry::text))
 THEN RETURN jsonb_build_object('status','closed_unflown_flight_requires_recovery','confirmed',false);END IF;
 IF p_mode IN('immediate','notice','notice3','tomorrow') AND EXISTS(SELECT 1 FROM airlinerra_game.section9_occurrence_capacity_inventory_v1 x WHERE x.schedule_id=p_schedule AND (p_mode='immediate' OR x.departure_utc>=cutoff) AND (x.passengers_held>0 OR x.cargo_held_tonnes>0) AND NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_dated_flight_occurrences_v1 o WHERE o.schedule_id=p_schedule AND o.schedule_id::text||':'||o.flight_local_date::text||':'||o.weekly_entry::text=x.physical_flight_id))
 THEN RETURN jsonb_build_object('status','unmatched_capacity_requires_recovery','confirmed',false);END IF;
 IF EXISTS(SELECT 1 FROM airlinerra_game.section9_passenger_reservation_batches_v1 b WHERE b.occurrence_id IN(SELECT (x->>'occurrenceId')::uuid FROM jsonb_array_elements(affected) x) AND (b.paid_upfront OR b.recognized_revenue_usd<>0))
 OR EXISTS(SELECT 1 FROM airlinerra_game.section9_occurrence_capacity_inventory_v1 x JOIN airlinerra_game.section9_dated_flight_occurrences_v1 o ON x.physical_flight_id=o.schedule_id::text||':'||o.flight_local_date::text||':'||o.weekly_entry::text WHERE o.id IN(SELECT (a->>'occurrenceId')::uuid FROM jsonb_array_elements(affected) a) AND x.cargo_held_tonnes<>0)
 THEN RETURN jsonb_build_object('status','paid_or_cargo_recovery_required','confirmed',false);END IF;
 SELECT coalesce(jsonb_agg(a||jsonb_build_object('within48Hours',(a->>'departureUtc')::timestamptz<t+interval '48 hours','unpaidTicketValueUsd',x.fare) ORDER BY a->>'departureUtc',a->>'occurrenceId'),'[]'::jsonb),
 coalesce(sum(CASE WHEN (a->>'departureUtc')::timestamptz<t+interval '48 hours' THEN (a->>'bookedSeats')::int ELSE 0 END),0)::int,coalesce(sum(x.fare),0)
 INTO details,short_notice_seats,foregone
 FROM jsonb_array_elements(affected) a CROSS JOIN LATERAL (SELECT coalesce(sum(b.seats_requested*b.quoted_fare_usd),0) AS fare FROM airlinerra_game.section9_passenger_reservation_batches_v1 b WHERE b.occurrence_id=(a->>'occurrenceId')::uuid AND b.reservation_status='reserved' AND NOT b.paid_upfront AND b.recognized_revenue_usd=0) x;
 q:=md5(jsonb_build_array(p_schedule,s.version,p_mode,p_occurrence,extract(epoch from cutoff),affected,foregone,short_notice_seats)::text);
 IF p_request IS NULL THEN RETURN jsonb_build_object('status','cancellation_preview','scheduleId',p_schedule,'mode',p_mode,'effectiveUtc',cutoff,'quote',q,'affectedFlights',n,'affectedSeats',seats,'shortNoticeSeats',short_notice_seats,'foregoneTicketQuoteUsd',foregone,'affectedDepartures',details,'refundUsd',0,'compensationUsd',NULL,'totalCancellationCostUsd',NULL,'historyPreserved',true,'confirmed',false,'flights',flights);END IF;
 IF q IS DISTINCT FROM p_quote THEN RETURN jsonb_build_object('status','preview_changed','confirmed',false);END IF;
 BEGIN
 FOR cancelled_occurrence IN SELECT (x->>'occurrenceId')::uuid AS id FROM jsonb_array_elements(affected) x LOOP
  response:=airlinerra_game.section9_cancel_with_passenger_recovery_v1(cancelled_occurrence.id,CASE WHEN p_mode IN('flight','today') THEN 'player_flight_cancellation' ELSE 'player_route_cancellation' END);
  IF response->>'cancelled' IS DISTINCT FROM 'true' THEN RAISE SQLSTATE 'ZX004';END IF;
 END LOOP;
 IF p_mode IN('immediate','notice','notice3','tomorrow') THEN
  INSERT INTO airlinerra_game.route_closure_requests_v1(schedule_id,airline_id,effective_utc,mode,requested_at) VALUES(p_schedule,p_airline,CASE WHEN p_mode='immediate' THEN t ELSE cutoff END,p_mode,t);
  closure:=airlinerra_game.finalize_player_route_closure_v1(p_schedule);
 ELSE closure:=jsonb_build_object('status','flight_cancelled');END IF;
 EXCEPTION WHEN SQLSTATE 'ZX004' THEN RETURN jsonb_build_object('status','passenger_recovery_blocked','confirmed',false,'detail',response);END;
 response:=closure||jsonb_build_object('confirmed',true,'scheduleId',p_schedule,'mode',p_mode,'effectiveUtc',CASE WHEN p_mode='immediate' THEN t ELSE cutoff END,'cancelledFlights',n,'affectedSeats',seats,'refundUsd',0,'historyPreserved',true);
 INSERT INTO airlinerra_game.route_cancellation_receipts_v1 VALUES(p_request,p_airline,p_schedule,p_mode,p_occurrence,p_effective,response);
 RETURN response;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.owned_route_cancellation_v1(uuid,uuid,uuid,text,uuid,timestamptz,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION airlinerra_game.process_player_route_closures_v1() RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE c record;n int:=0;r jsonb;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 FOR c IN SELECT schedule_id FROM airlinerra_game.route_closure_requests_v1 WHERE closed_at IS NULL AND effective_utc<=airlinerra_game.section9_verified_world_instant_v1() ORDER BY schedule_id LOOP
  r:=airlinerra_game.finalize_player_route_closure_v1(c.schedule_id);
  IF r->>'status'='route_closed' THEN n:=n+1;END IF;
 END LOOP;RETURN n;
END $fn$;
REVOKE ALL ON FUNCTION airlinerra_game.process_player_route_closures_v1() FROM PUBLIC,anon,authenticated,service_role;


SELECT cron.schedule('airlinerra-player-route-closures-v1','* * * * *','SELECT airlinerra_game.process_player_route_closures_v1();');
