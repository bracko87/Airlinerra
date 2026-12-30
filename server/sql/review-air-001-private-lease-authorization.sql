-- AIR-001 phase 2: private factory lease authorization foundation.
-- Review only. No authorization rows, market flags, offers or funds are changed.
BEGIN;
CREATE TABLE IF NOT EXISTS airlinerra_game.private_factory_lease_v1 (
 airline_id uuid PRIMARY KEY,
 player_id uuid NOT NULL,
 expires_at timestamptz NOT NULL
);
ALTER TABLE airlinerra_game.private_factory_lease_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON airlinerra_game.private_factory_lease_v1 FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION airlinerra_game.assert_private_factory_lease_owner_v1(
 p_player_id uuid,p_airline_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER
SET search_path TO pg_catalog,airlinerra_game AS $fn$
BEGIN
 IF p_player_id IS NULL OR p_airline_id IS NULL OR NOT EXISTS (
 SELECT 1 FROM airlinerra_game.airlines a
 JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id AND w.player_id=a.owner_player_id
 JOIN airlinerra_game.private_factory_lease_v1 t ON t.airline_id=a.id AND t.player_id=a.owner_player_id
 JOIN public.airlinerra_game_worlds g ON g.id=a.world_id
 WHERE a.id=p_airline_id AND a.owner_player_id=p_player_id AND a.world_id=1
 AND a.id='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1'::uuid
 AND w.state='active' AND g.state='active' AND t.expires_at>clock_timestamp()
 ) THEN
 RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PRIVATE_FACTORY_LEASE_NOT_AUTHORIZED';
 END IF;
END;
$fn$;
REVOKE ALL ON FUNCTION airlinerra_game.assert_private_factory_lease_owner_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
COMMIT;
