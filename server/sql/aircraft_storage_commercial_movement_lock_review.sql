-- ROLLBACK-ONLY REVIEW. Lock the airline before schedule and aircraft rows
-- for signed commercial departures and arrivals, including direct ingress.
BEGIN;
DO $patch$
DECLARE
 original text;
 anchor constant text := $old$ SELECT d.id,d.airline_id,d.aircraft_inventory_id,d.configuration_id,$old$;
 lock_sql constant text := $new$ PERFORM 1 FROM airlinerra_game.airlines WHERE id=p_airline AND world_id=1 FOR UPDATE;

$new$;
BEGIN
 original:=pg_get_functiondef(to_regprocedure(
  'airlinerra_game.section9_record_signed_operated_flight_movement_v1(uuid,uuid,integer,date,integer,text,timestamptz,text,text)'));
 IF original IS NULL
 OR (length(original)-length(replace(original,anchor,'')))/length(anchor)<>1
 OR strpos(original,'PERFORM pg_catalog.pg_advisory_xact_lock(583729,10041);')=0
 OR strpos(original,anchor)<=strpos(original,'PERFORM pg_catalog.pg_advisory_xact_lock(583729,10041);')
 OR strpos(original,anchor)>=strpos(original,'AND fleet_status=''in_service'' FOR UPDATE;')
 OR strpos(original,anchor)<=strpos(original,'SECTION9_MOVEMENT_EVENT_SIGNATURE_INVALID')
 OR strpos(original,'SECTION9_MOVEMENT_EVENT_SIGNATURE_INVALID')=0
 OR strpos(original,'PERFORM 1 FROM airlinerra_game.airlines WHERE id=p_airline AND world_id=1 FOR UPDATE;')<>0
 THEN RAISE EXCEPTION 'STORAGE_COMMERCIAL_MOVEMENT_LOCK_SOURCE_DRIFT';END IF;
 EXECUTE replace(original,anchor,lock_sql||anchor);
END $patch$;
ROLLBACK;
