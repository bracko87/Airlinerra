-- AIR011: local-only upgrade; native reservation, movement and ledger remain authoritative.
\set ON_ERROR_STOP on
BEGIN;
DO $guard$ BEGIN
 IF current_database()<>'airlinerra_world1_local' OR current_user<>'postgres'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 THEN RAISE EXCEPTION 'Isolated local World 1 required';END IF;
END $guard$;
ALTER TABLE airlinerra_game.aircraft_acquisition_delivery_intents_v1
 ADD COLUMN IF NOT EXISTS hybrid_planning_starts_at timestamptz,
 ADD COLUMN IF NOT EXISTS hybrid_planning_deadline_at timestamptz,
 ADD COLUMN IF NOT EXISTS hybrid_confirmed_at timestamptz,
 ADD COLUMN IF NOT EXISTS hybrid_review jsonb,
 ADD COLUMN IF NOT EXISTS hybrid_reviewed_at timestamptz;
CREATE TABLE IF NOT EXISTS airlinerra_game.acquisition_transfer_notices_v1(
 order_id uuid NOT NULL REFERENCES airlinerra_game.aircraft_acquisition_delivery_intents_v1(order_id) ON DELETE CASCADE,
 event_key text NOT NULL, kind text NOT NULL, destination_airport_key text NOT NULL,
 reason text, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(order_id,event_key)
);
ALTER TABLE airlinerra_game.acquisition_transfer_notices_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.acquisition_transfer_notices_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION airlinerra_game.hybrid_transfer_init_v1() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 SELECT o.created_at INTO NEW.hybrid_planning_starts_at
 FROM airlinerra_game.aircraft_acquisition_orders_v1 o WHERE o.order_id=NEW.order_id;
 NEW.hybrid_planning_starts_at:=coalesce(NEW.hybrid_planning_starts_at,clock_timestamp());
 NEW.hybrid_planning_deadline_at:=NEW.hybrid_planning_starts_at+interval '24 hours';
 RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS hybrid_transfer_init ON airlinerra_game.aircraft_acquisition_delivery_intents_v1;
CREATE TRIGGER hybrid_transfer_init BEFORE INSERT ON airlinerra_game.aircraft_acquisition_delivery_intents_v1
 FOR EACH ROW EXECUTE FUNCTION airlinerra_game.hybrid_transfer_init_v1();
-- Repair only pending, unreserved orders using their actual purchase timestamp.
-- A restart does not reset deadlines, confirmed bookings or completed movements.
UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 i
 SET hybrid_planning_starts_at=o.created_at,
 hybrid_planning_deadline_at=o.created_at+interval '24 hours',
 hybrid_reviewed_at=NULL
 FROM airlinerra_game.aircraft_acquisition_orders_v1 o
 WHERE o.order_id=i.order_id AND o.order_status='awaiting_delivery'
 AND i.status IN ('awaiting_transfer_planning','planning_blocked','quoted')
 AND (i.hybrid_planning_starts_at IS DISTINCT FROM o.created_at OR (i.hybrid_review->>'status' IN ('ready','waiting_for_operating_window') AND NOT (i.hybrid_review ? 'legSchedule') AND i.quote->>'status'<>'already_at_destination'));
CREATE OR REPLACE FUNCTION airlinerra_game.hybrid_transfer_notice_v1(p_order uuid,p_kind text,p_reason text DEFAULT NULL)
 RETURNS void LANGUAGE sql SET search_path=pg_catalog AS $fn$
 INSERT INTO airlinerra_game.acquisition_transfer_notices_v1(order_id,event_key,kind,destination_airport_key,reason)
 SELECT i.order_id,p_kind||CASE WHEN p_kind IN ('blocked','operating_window') THEN ':'||i.destination_airport_key||':'||coalesce(p_reason,'') ELSE '' END,
 p_kind,i.destination_airport_key,p_reason
 FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 i WHERE i.order_id=p_order AND i.hybrid_planning_starts_at IS NOT NULL
 ON CONFLICT DO NOTHING
$fn$;
-- Check native route, every leg's actual airport restriction gate, and cash.
-- A time restriction is retryable, not an authorization to bypass a curfew.
CREATE OR REPLACE FUNCTION airlinerra_game.hybrid_transfer_check_v1(p_order uuid,p_start timestamptz)
 RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE i record;o record;q jsonb;legs jsonb;leg jsonb;gate jsonb;dep timestamptz;arr timestamptz;
 leg_schedule jsonb:='[]'::jsonb;first_dep timestamptz;leg_start timestamptz;valid boolean;minutes integer;step integer;reason text;
BEGIN
 SELECT * INTO STRICT i FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 WHERE order_id=p_order;
 SELECT * INTO STRICT o FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE order_id=p_order;
 q:=airlinerra_game.quote_acquisition_transfer_route_v1(o.configuration_id,o.world_id,i.origin_airport_key,i.destination_airport_key);
 IF q->>'status' NOT IN ('direct_transfer_quote','multileg_transfer_quote','already_at_destination')
 THEN RETURN jsonb_build_object('status','blocked','reason',q->>'status','quote',q);END IF;
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.airlines WHERE id=o.airline_id AND world_id=o.world_id AND cash_usd>=(q->>'directOperatingCostUsd')::numeric)
 THEN RETURN jsonb_build_object('status','blocked','reason','insufficient_transfer_cash','quote',q);END IF;
 IF q->>'status'='already_at_destination' THEN RETURN jsonb_build_object('status','ready','quote',q);END IF;
 IF p_start IS NULL THEN RETURN jsonb_build_object('status','blocked','reason','game_clock_unverified','quote',q);END IF;
 legs:=CASE WHEN q->>'status'='direct_transfer_quote' THEN jsonb_build_array(q) ELSE q->'legs' END;
 dep:=p_start;
 FOR leg IN SELECT value FROM jsonb_array_elements(legs) LOOP
  minutes:=(leg->'phases'->>'totalMinutes')::integer;leg_start:=dep;valid:=false;
  FOR step IN 0..24 LOOP
   dep:=leg_start+make_interval(hours=>step);arr:=dep+make_interval(mins=>minutes);
   gate:=airlinerra_game.section5_universal_route_restriction_gate_v1(o.world_id,leg->>'origin',leg->>'destination',o.configuration_id,dep,arr,NULL,NULL);
   valid:=airlinerra_game.section9_game_route_restrictions_valid_v1(leg->>'origin',leg->>'destination',
    jsonb_build_object('weeklyTimetableChecked',true,'gameHardBlocked',(gate->>'gameHardBlocked')::boolean,'occurrences',jsonb_build_array(gate)));
   IF valid THEN EXIT;END IF;
   -- Only retry actual airport time bans. Missing evidence/noise/runway checks
   -- fail closed and remain editable. Native departure rechecks everything.
   IF NOT (coalesce((gate->'origin'->>'blockedByAirportTimeRule')::boolean,false)
       OR coalesce((gate->'destination'->>'blockedByAirportTimeRule')::boolean,false)) THEN EXIT;END IF;
  END LOOP;
  IF NOT valid THEN
   reason:=CASE WHEN coalesce((gate->'origin'->>'blockedByAirportTimeRule')::boolean,false)
    OR coalesce((gate->'destination'->>'blockedByAirportTimeRule')::boolean,false) THEN 'no_operating_window_found'
    ELSE 'airport_restrictions_or_certification' END;
   RETURN jsonb_build_object('status','blocked','reason',reason,'quote',q,
    'originDecision',gate->'origin'->>'decision','destinationDecision',gate->'destination'->>'decision',
    'blockedOrigin',leg->>'origin','blockedDestination',leg->>'destination');
  END IF;
  leg_schedule:=leg_schedule||jsonb_build_array(jsonb_build_object('departureAt',dep,'arrivalAt',arr));
  first_dep:=coalesce(first_dep,dep);dep:=arr+interval '45 minutes';
 END LOOP;
 RETURN jsonb_build_object('status',CASE WHEN first_dep>p_start THEN 'waiting_for_operating_window' ELSE 'ready' END,
  'earliestDepartureAt',first_dep,'legSchedule',leg_schedule,'quote',q);
END $fn$;
CREATE OR REPLACE FUNCTION airlinerra_game.hybrid_transfer_record_review_v1(p_order uuid,p_review jsonb)
 RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1
 SET hybrid_review=p_review-'quote',hybrid_reviewed_at=clock_timestamp(),quote=p_review->'quote',
 status=CASE WHEN p_review->'quote'->>'status' IN ('direct_transfer_quote','multileg_transfer_quote','already_at_destination') THEN 'quoted' ELSE 'planning_blocked' END
 WHERE order_id=p_order AND status IN ('awaiting_transfer_planning','quoted','planning_blocked');
 IF p_review->>'status'='blocked' THEN PERFORM airlinerra_game.hybrid_transfer_notice_v1(p_order,'blocked',p_review->>'reason');
 ELSIF p_review->>'status'='waiting_for_operating_window' THEN PERFORM airlinerra_game.hybrid_transfer_notice_v1(p_order,'operating_window','airport_time_rule');END IF;
END $fn$;
CREATE OR REPLACE FUNCTION airlinerra_game.hybrid_transfer_refresh_v1(p_limit integer)
 RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE x record;n integer:=0;now_real timestamptz:=clock_timestamp();start_at timestamptz;q jsonb;
BEGIN
 FOR x IN SELECT i.* FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 i
 JOIN airlinerra_game.aircraft_acquisition_orders_v1 o ON o.order_id=i.order_id AND o.order_status='awaiting_delivery'
 WHERE i.world_id=1 AND i.hybrid_planning_starts_at IS NOT NULL AND i.status IN ('awaiting_transfer_planning','quoted','planning_blocked')
 AND (i.hybrid_reviewed_at IS NULL OR (now_real>=i.hybrid_planning_starts_at AND i.hybrid_reviewed_at<now_real-interval '5 minutes')
 OR (now_real>=i.available_for_transfer_at AND NOT EXISTS(SELECT 1 FROM airlinerra_game.acquisition_transfer_notices_v1 z WHERE z.order_id=i.order_id AND z.event_key='available'))
 OR (now_real>=i.hybrid_planning_deadline_at-interval '2 hours' AND now_real<i.hybrid_planning_deadline_at AND i.hybrid_confirmed_at IS NULL AND NOT EXISTS(SELECT 1 FROM airlinerra_game.acquisition_transfer_notices_v1 z WHERE z.order_id=i.order_id AND z.event_key='reminder')))
 ORDER BY i.hybrid_reviewed_at NULLS FIRST,i.order_id LIMIT p_limit FOR UPDATE OF i SKIP LOCKED
 LOOP
  IF now_real>=x.available_for_transfer_at THEN PERFORM airlinerra_game.hybrid_transfer_notice_v1(x.order_id,'available');END IF;
  IF now_real>=x.hybrid_planning_deadline_at-interval '2 hours' AND now_real<x.hybrid_planning_deadline_at AND x.hybrid_confirmed_at IS NULL
  THEN PERFORM airlinerra_game.hybrid_transfer_notice_v1(x.order_id,'reminder');END IF;
  start_at:=greatest(x.available_for_transfer_at,airlinerra_game.section9_verified_world_instant_v1(),CASE WHEN x.hybrid_confirmed_at IS NULL THEN x.hybrid_planning_deadline_at ELSE x.hybrid_planning_starts_at END);
  BEGIN
   q:=airlinerra_game.hybrid_transfer_check_v1(x.order_id,start_at);
   PERFORM airlinerra_game.hybrid_transfer_record_review_v1(x.order_id,q);
  EXCEPTION WHEN OTHERS THEN
   UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET hybrid_review=jsonb_build_object('status','blocked','reason','transfer_review_unavailable'),hybrid_reviewed_at=clock_timestamp() WHERE order_id=x.order_id;
   PERFORM airlinerra_game.hybrid_transfer_notice_v1(x.order_id,'blocked','transfer_review_unavailable');
  END;
  n:=n+1;
 END LOOP;
 RETURN n;
END $fn$;
-- Same owner/order lock as the native reservation. A new destination
-- changes the delivery target, not the airline's hub or physical position.
CREATE OR REPLACE FUNCTION airlinerra_game.hybrid_transfer_action_v1(p_player uuid,p_airline uuid,p_order uuid,p_action text,p_destination text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE i record;o record;q jsonb;now_real timestamptz:=clock_timestamp();start_at timestamptz;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM airlinerra_game.airlines a JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id AND w.player_id=a.owner_player_id
 WHERE a.id=p_airline AND a.owner_player_id=p_player AND a.world_id=1 AND w.state='active') THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 SELECT * INTO i FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 WHERE order_id=p_order AND airline_id=p_airline AND world_id=1 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 SELECT * INTO o FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE order_id=p_order AND airline_id=p_airline AND player_id=p_player FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501';END IF;
 IF o.order_status<>'awaiting_delivery' OR i.hybrid_planning_starts_at IS NULL OR i.status NOT IN ('awaiting_transfer_planning','quoted','planning_blocked')
 THEN RETURN jsonb_build_object('status','transfer_locked');END IF;
 IF p_action='select' THEN
  IF NOT EXISTS(SELECT 1 FROM airlinerra_game.approved_game_airports WHERE world_id=1 AND airport_key=p_destination)
  THEN RETURN jsonb_build_object('status','unknown_destination');END IF;
  IF i.destination_airport_key IS DISTINCT FROM p_destination THEN
   UPDATE airlinerra_game.aircraft_acquisition_orders_v1 SET delivery_home_airport_key=p_destination WHERE order_id=p_order;
   UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET destination_airport_key=p_destination,
    hybrid_confirmed_at=NULL,hybrid_review=NULL,hybrid_reviewed_at=NULL,last_planned_at=NULL,quote=NULL,status='awaiting_transfer_planning',ferry_last_attempt_at=NULL WHERE order_id=p_order;
  END IF;
  start_at:=greatest(i.available_for_transfer_at,airlinerra_game.section9_verified_world_instant_v1(),i.hybrid_planning_deadline_at);
 ELSIF p_action='confirm' THEN
  -- Accept a booking before handover. Physical reservation still checks availability.
  IF airlinerra_game.section9_verified_world_instant_v1()>=i.available_for_transfer_at THEN
   PERFORM airlinerra_game.hybrid_transfer_notice_v1(p_order,'available');
  END IF;
  -- Confirm must refer to the displayed destination, not a stale browser tab.
  IF p_destination IS DISTINCT FROM i.destination_airport_key THEN RETURN jsonb_build_object('status','destination_changed');END IF;
  start_at:=greatest(i.available_for_transfer_at,airlinerra_game.section9_verified_world_instant_v1());
 ELSE RAISE EXCEPTION USING ERRCODE='22023';END IF;
 q:=airlinerra_game.hybrid_transfer_check_v1(p_order,start_at);
 PERFORM airlinerra_game.hybrid_transfer_record_review_v1(p_order,q);
 IF p_action='confirm' AND q->>'status' IN ('ready','waiting_for_operating_window') THEN
  UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET hybrid_confirmed_at=coalesce(hybrid_confirmed_at,now_real),ferry_last_attempt_at=NULL WHERE order_id=p_order;
  RETURN q||jsonb_build_object('confirmed',true);
 END IF;
 RETURN q||jsonb_build_object('confirmed',false);
END $fn$;
-- Notifications are produced by actual transitions, never by browser guesses.
CREATE OR REPLACE FUNCTION airlinerra_game.hybrid_transfer_transition_v1() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 IF TG_TABLE_NAME='acquisition_ferry_legs_v1' THEN
  IF NEW.status='departed' AND OLD.status IS DISTINCT FROM NEW.status AND NEW.leg_number=1 THEN PERFORM airlinerra_game.hybrid_transfer_notice_v1(NEW.order_id,'departed');END IF;
 ELSE
  IF NEW.status IS DISTINCT FROM OLD.status THEN
   IF NEW.status='ferry_reserved' THEN PERFORM airlinerra_game.hybrid_transfer_notice_v1(NEW.order_id,'scheduled');
   ELSIF NEW.status='ferry_arrived' THEN PERFORM airlinerra_game.hybrid_transfer_notice_v1(NEW.order_id,'arrived');END IF;
  END IF;
 END IF;
 RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS hybrid_transfer_transition ON airlinerra_game.aircraft_acquisition_delivery_intents_v1;
CREATE TRIGGER hybrid_transfer_transition AFTER UPDATE OF status ON airlinerra_game.aircraft_acquisition_delivery_intents_v1
 FOR EACH ROW EXECUTE FUNCTION airlinerra_game.hybrid_transfer_transition_v1();
DROP TRIGGER IF EXISTS hybrid_transfer_transition ON airlinerra_game.acquisition_ferry_legs_v1;
CREATE TRIGGER hybrid_transfer_transition AFTER UPDATE OF status ON airlinerra_game.acquisition_ferry_legs_v1
 FOR EACH ROW EXECUTE FUNCTION airlinerra_game.hybrid_transfer_transition_v1();
-- Guard the native entry point itself; no direct call can skip the planning period.
DO $patch$
DECLARE src text;anchor constant text:='IF i.status<>''quoted'' THEN RETURN jsonb_build_object(''status'',''transfer_not_quoted'');END IF;';
BEGIN
 src:=pg_get_functiondef('airlinerra_game.reserve_acquisition_ferry_v1(uuid)'::regprocedure);
 IF position('hybrid_transfer_check_v1' IN src)=0 THEN
  IF position(anchor IN src)=0 THEN RAISE EXCEPTION 'Native reservation drift';END IF;
  src:=replace(src,anchor,anchor||$body$
 IF i.hybrid_planning_starts_at IS NOT NULL THEN
  IF clock_timestamp()<i.hybrid_planning_starts_at OR (i.hybrid_confirmed_at IS NULL AND clock_timestamp()<i.hybrid_planning_deadline_at)
  THEN RETURN jsonb_build_object('status','transfer_planning_period');END IF;
  IF (airlinerra_game.section9_verified_world_instant_v1()>=i.available_for_transfer_at) IS DISTINCT FROM true
  THEN RETURN jsonb_build_object('status','aircraft_not_ready_for_transfer');END IF;
  PERFORM airlinerra_game.hybrid_transfer_notice_v1(p_order,'available');
  route:=airlinerra_game.hybrid_transfer_check_v1(p_order,(airlinerra_game.section9_verified_berlin_game_hour_v1()->>'gameHourUtc')::timestamptz);
  PERFORM airlinerra_game.hybrid_transfer_record_review_v1(p_order,route);
  IF route->>'status'<>'ready' THEN RETURN route-'quote';END IF;
 END IF;$body$);
  EXECUTE src;
 END IF;
 src:=pg_get_functiondef('airlinerra_game.advance_acquisition_ferry_batch_v1(integer)'::regprocedure);
 IF position('hybrid_planning_deadline_at' IN src)=0 THEN
  IF position('WHERE i.status=''quoted''' IN src)=0 THEN RAISE EXCEPTION 'Native batch drift';END IF;
  EXECUTE replace(src,'WHERE i.status=''quoted''',
   'WHERE i.status=''quoted'' AND (i.hybrid_planning_starts_at IS NULL OR (clock_timestamp()>=i.hybrid_planning_starts_at AND (i.hybrid_confirmed_at IS NOT NULL OR clock_timestamp()>=i.hybrid_planning_deadline_at)))');
 END IF;
 src:=pg_get_functiondef('airlinerra_game.advance_acquisition_ferry_batch_v1(integer)'::regprocedure);
 IF position('hybrid_transfer_notice_v1' IN src)=0 THEN
  IF position('results:=results||jsonb_build_array(r||jsonb_build_object(''legId'',x.id));' IN src)=0 THEN RAISE EXCEPTION 'Native leg batch drift';END IF;
  EXECUTE replace(src,'results:=results||jsonb_build_array(r||jsonb_build_object(''legId'',x.id));',
   'IF r->>''status'' IN (''ferry_airport_restrictions_blocked'',''insufficient_transfer_cash'',''transfer_cash_unreconciled'',''ferry_crew_quote_missing'',''ferry_leg_blocked'') THEN
    PERFORM airlinerra_game.hybrid_transfer_notice_v1((SELECT order_id FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE id=x.id),''blocked'',r->>''status'');
   END IF;
   results:=results||jsonb_build_array(r||jsonb_build_object(''legId'',x.id));');

 END IF;
 src:=pg_get_functiondef('airlinerra_game.run_acquisition_ferry_cycle_v1()'::regprocedure);
 IF position('hybrid_transfer_refresh_v1' IN src)=0 THEN
  IF position('n:=airlinerra_game.plan_acquisition_transfers_v1(10);' IN src)=0 THEN RAISE EXCEPTION 'Native cycle drift';END IF;
  EXECUTE replace(src,'n:=airlinerra_game.plan_acquisition_transfers_v1(10);','n:=airlinerra_game.plan_acquisition_transfers_v1(10); PERFORM airlinerra_game.hybrid_transfer_refresh_v1(10);');
 END IF;
END $patch$;
REVOKE ALL ON FUNCTION airlinerra_game.hybrid_transfer_init_v1(),airlinerra_game.hybrid_transfer_notice_v1(uuid,text,text),
 airlinerra_game.hybrid_transfer_check_v1(uuid,timestamptz),airlinerra_game.hybrid_transfer_record_review_v1(uuid,jsonb),
 airlinerra_game.hybrid_transfer_refresh_v1(integer),airlinerra_game.hybrid_transfer_action_v1(uuid,uuid,uuid,text,text),
 airlinerra_game.hybrid_transfer_transition_v1() FROM PUBLIC,anon,authenticated,service_role;
DO $marker$ BEGIN
 IF to_regclass('airlinerra_game.local_world1_installation_v1') IS NOT NULL THEN
  INSERT INTO airlinerra_game.local_world1_installation_v1(version) VALUES('AIR011') ON CONFLICT DO NOTHING;
 END IF;
END $marker$;
COMMIT;

