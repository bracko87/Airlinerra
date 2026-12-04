\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database()<>'airlinerra_route_cancel_test' THEN RAISE EXCEPTION 'Isolated test DB only'; END IF;END $$;
CREATE TRIGGER fixture_schedule_guard BEFORE UPDATE ON airlinerra_game.airline_flight_schedule_drafts_v1 FOR EACH ROW EXECUTE FUNCTION airlinerra_game.section9_guard_schedule_activation_update_v1();
CREATE TRIGGER fixture_capacity_guard BEFORE UPDATE OF passengers_held,cargo_held_tonnes ON airlinerra_game.section9_occurrence_capacity_inventory_v1 FOR EACH ROW EXECUTE FUNCTION airlinerra_game.section9_cancelled_capacity_guard_v1();
DO $test$
DECLARE player uuid:='00000000-0000-4000-8000-000000000003'; airline uuid:='00000000-0000-4000-8000-000000000001'; s uuid; o uuid; p jsonb; r jsonb; key uuid; n int; proof jsonb;
BEGIN
 s:='00000000-0000-4000-8000-000000000010';key:='00000000-0000-4000-8000-000000000310';
 BEGIN
  PERFORM airlinerra_game.owned_route_cancellation_v1('00000000-0000-4000-8000-000000000099',airline,s,'immediate',NULL,NULL,NULL,NULL);
  RAISE EXCEPTION 'Unauthorized preview accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 p:=airlinerra_game.owned_route_cancellation_v1(player,airline,s,'immediate',NULL,NULL,NULL,NULL);
 IF p->>'status' IS DISTINCT FROM 'cancellation_preview' OR (p->>'affectedSeats')::int<>10 THEN RAISE EXCEPTION 'Immediate preview %',p;END IF;
 IF (SELECT status FROM airlinerra_game.airline_flight_schedule_drafts_v1 WHERE id=s)<>'active' THEN RAISE EXCEPTION 'Preview mutated route';END IF;
 r:=airlinerra_game.owned_route_cancellation_v1(player,airline,s,'immediate',NULL,(p->>'effectiveUtc')::timestamptz,repeat('b',32),key);
 IF r->>'status' IS DISTINCT FROM 'preview_changed' THEN RAISE EXCEPTION 'Changed preview accepted %',r;END IF;
 r:=airlinerra_game.owned_route_cancellation_v1(player,airline,s,'immediate',NULL,(p->>'effectiveUtc')::timestamptz,p->>'quote',key);
 IF r->>'status' IS DISTINCT FROM 'route_closed' OR (r->>'slotsReleased')::int<>2 OR (r->>'refundUsd')::numeric<>0 THEN RAISE EXCEPTION 'Immediate cancellation failed %',r;END IF;
 IF (SELECT status FROM airlinerra_game.airline_flight_schedule_drafts_v1 WHERE id=s)<>'cancelled' OR EXISTS(SELECT 1 FROM airlinerra_game.section6_weekly_airport_slot_reservations_v1 WHERE schedule_id=s) OR NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_dated_flight_occurrences_v1 WHERE schedule_id=s AND booking_status='cancelled' AND booked_seats=0) THEN RAISE EXCEPTION 'Immediate state wrong';END IF;
 r:=airlinerra_game.owned_route_cancellation_v1(player,airline,s,'immediate',NULL,(p->>'effectiveUtc')::timestamptz,p->>'quote',key);
 IF r->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Idempotency failed %',r;END IF;
 RAISE NOTICE 'PASS immediate route closure, slot release, unpaid reservation cancellation, owner authorization and replay';

 s:='00000000-0000-4000-8000-000000000011';key:='00000000-0000-4000-8000-000000000311';
 p:=airlinerra_game.owned_route_cancellation_v1(player,airline,s,'notice',NULL,NULL,NULL,NULL);
 IF p->>'status' IS DISTINCT FROM 'cancellation_preview' OR (p->>'affectedFlights')::int<>1 OR (p->>'affectedSeats')::int<>7 THEN RAISE EXCEPTION 'Notice preview %',p;END IF;
 r:=airlinerra_game.owned_route_cancellation_v1(player,airline,s,'notice',NULL,(p->>'effectiveUtc')::timestamptz,p->>'quote',key);
 IF r->>'status' IS DISTINCT FROM 'closure_scheduled' THEN RAISE EXCEPTION 'Notice confirmation %',r;END IF;
 IF (SELECT count(*) FROM airlinerra_game.section6_weekly_airport_slot_reservations_v1 WHERE schedule_id=s)<>2 OR NOT EXISTS(SELECT 1 FROM airlinerra_game.section9_dated_flight_occurrences_v1 WHERE schedule_id=s AND flight_local_date='2026-12-04' AND booking_status='open') THEN RAISE EXCEPTION 'Notice dropped existing commitments';END IF;
 proof:=airlinerra_game.section9_verified_saleable_departure_window_v1(s,'2026-12-11',1,'2026-12-11 15:00+00');
 IF proof->>'withinWindow' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Ticket sales allowed after cutoff';END IF;
 RAISE NOTICE 'PASS seven-day notice keeps current commitments and stops affected ticket sales';
 -- Verify the shorter notice choices independently against the same booked flights.
 s:='00000000-0000-4000-8000-000000000014';
 -- The paid-reservation scenario must continue to be blocked if affected.
 p:=airlinerra_game.owned_route_cancellation_v1(player,airline,s,'notice3',NULL,NULL,NULL,NULL);
 IF p->>'status' IS DISTINCT FROM 'cancellation_preview' OR (p->>'effectiveUtc')::timestamptz< '2026-12-07 15:00+00'::timestamptz OR (p->>'affectedFlights')::int<>0 THEN RAISE EXCEPTION 'Three-day preview wrong %',p;END IF;
 p:=airlinerra_game.owned_route_cancellation_v1(player,airline,s,'tomorrow',NULL,NULL,NULL,NULL);
 IF p->>'status' IS DISTINCT FROM 'cancellation_preview' OR (p->>'effectiveUtc')::timestamptz< '2026-12-05 15:00+00'::timestamptz OR (p->>'affectedFlights')::int<>0 THEN RAISE EXCEPTION 'One-day preview wrong %',p;END IF;
 RAISE NOTICE 'PASS one-day and three-day notice cutoff previews';


 s:='00000000-0000-4000-8000-000000000012';o:='00000000-0000-4000-8000-000000000112';key:='00000000-0000-4000-8000-000000000312';
 p:=airlinerra_game.owned_route_cancellation_v1(player,airline,s,'today',NULL,NULL,NULL,NULL);
 IF p->>'status' IS DISTINCT FROM 'choose_flight' OR jsonb_array_length(p->'flights')<>1 THEN RAISE EXCEPTION 'Today selection failed %',p;END IF;
 p:=airlinerra_game.owned_route_cancellation_v1(player,airline,s,'flight',o,NULL,NULL,NULL);
 r:=airlinerra_game.owned_route_cancellation_v1(player,airline,s,'flight',o,(p->>'effectiveUtc')::timestamptz,p->>'quote',key);
 IF r->>'status' IS DISTINCT FROM 'flight_cancelled' OR (SELECT status FROM airlinerra_game.airline_flight_schedule_drafts_v1 WHERE id=s)<>'active' OR (SELECT count(*) FROM airlinerra_game.section6_weekly_airport_slot_reservations_v1 WHERE schedule_id=s)<>2 THEN RAISE EXCEPTION 'Single departure incorrectly closed route %',r;END IF;
 RAISE NOTICE 'PASS selected departure cancellation leaves recurring schedule active';

 s:='00000000-0000-4000-8000-000000000013';key:='00000000-0000-4000-8000-000000000313';
 p:=airlinerra_game.owned_route_cancellation_v1(player,airline,s,'immediate',NULL,NULL,NULL,NULL);
 r:=airlinerra_game.owned_route_cancellation_v1(player,airline,s,'immediate',NULL,(p->>'effectiveUtc')::timestamptz,p->>'quote',key);
 IF r->>'status' IS DISTINCT FROM 'awaiting_final_flights' THEN RAISE EXCEPTION 'In-flight commitment not retained %',r;END IF;
 INSERT INTO airlinerra_game.section9_operated_flight_movements_v1 VALUES(s::text||':2026-12-04:1',s,'arrived');
 r:=airlinerra_game.finalize_player_route_closure_v1(s);
 IF r->>'status' IS DISTINCT FROM 'awaiting_final_flights' THEN RAISE EXCEPTION 'Closure before finance settlement %',r;END IF;
 INSERT INTO airlinerra_game.section9_route_posted_flight_financials_v1 VALUES(s::text||':2026-12-04:1');
 r:=airlinerra_game.finalize_player_route_closure_v1(s);
 IF r->>'status' IS DISTINCT FROM 'route_closed' THEN RAISE EXCEPTION 'Closure after settlement failed %',r;END IF;
 RAISE NOTICE 'PASS departed flight and final settlement preserved before slot release';

 s:='00000000-0000-4000-8000-000000000014';
 p:=airlinerra_game.owned_route_cancellation_v1(player,airline,s,'immediate',NULL,NULL,NULL,NULL);
 IF p->>'status' IS DISTINCT FROM 'paid_or_cargo_recovery_required' THEN RAISE EXCEPTION 'Paid reservation not blocked %',p;END IF;
 RAISE NOTICE 'PASS unsupported paid reservation blocks rather than fabricating a refund';

 s:='00000000-0000-4000-8000-000000000011';
 INSERT INTO airlinerra_game.section9_operated_flight_movements_v1 VALUES(s::text||':2026-12-04:1',s,'departed'),(s::text||':2026-12-04:1',s,'arrived');
 INSERT INTO airlinerra_game.section9_route_posted_flight_financials_v1 VALUES(s::text||':2026-12-04:1');
 UPDATE airlinerra_game.fixture_clock SET now_utc='2026-12-11 15:06+00';
 n:=airlinerra_game.process_player_route_closures_v1();
 IF n<>1 OR (SELECT status FROM airlinerra_game.airline_flight_schedule_drafts_v1 WHERE id=s)<>'cancelled' OR EXISTS(SELECT 1 FROM airlinerra_game.section6_weekly_airport_slot_reservations_v1 WHERE schedule_id=s) THEN RAISE EXCEPTION 'Scheduled finalization failed';END IF;
 RAISE NOTICE 'PASS scheduled closure finalizes after cutoff and final settlement';
END $test$;
