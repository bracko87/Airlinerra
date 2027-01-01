-- Owner-approved Panonian private pilot only. No acquisition or authorization rows are written.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
DO $patch$
DECLARE
 body text := pg_get_functiondef('airlinerra_game.order_private_factory_lease_v1(uuid,uuid,uuid,uuid)'::regprocedure);
 old_guard constant text := $old$IF EXISTS(SELECT 1 FROM airlinerra_game.private_factory_lease_contracts_v1 c WHERE c.airline_id=p_airline_id) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_LEASE_TEST_LIMIT_REACHED'; END IF;$old$;
 new_guard constant text := $new$IF (SELECT count(*) FROM airlinerra_game.private_factory_lease_contracts_v1 c WHERE c.airline_id=p_airline_id)>=2 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_LEASE_TEST_LIMIT_REACHED'; END IF;$new$;
BEGIN
 IF position('PERFORM airlinerra_game.assert_private_factory_lease_owner_v1(p_player_id,p_airline_id)' in body)=0
 OR position('PERFORM pg_advisory_xact_lock(724019,1)' in body)=0 THEN
  RAISE EXCEPTION 'Unexpected private lease function; refusing to modify';
 END IF;
 IF position(new_guard in body)>0 AND position(old_guard in body)=0 THEN RETURN; END IF;
 IF length(body)-length(replace(body,old_guard,''))<>length(old_guard) THEN
  RAISE EXCEPTION 'Unexpected lease limit; refusing to modify';
 END IF;
 EXECUTE replace(body,old_guard,new_guard);
END;
$patch$;
