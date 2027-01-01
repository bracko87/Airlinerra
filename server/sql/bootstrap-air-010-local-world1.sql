-- Fresh local target before pg_restore; no real authentication credentials.
\set ON_ERROR_STOP on
DO $guard$
BEGIN
 IF current_database()<>'airlinerra_world1_local' OR current_user<>'postgres'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Local World 1 required';END IF;
 IF to_regnamespace('airlinerra') IS NOT NULL OR to_regnamespace('airlinerra_game') IS NOT NULL THEN RAISE EXCEPTION 'Fresh database required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN;END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN;END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN;END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='supabase_auth_admin') THEN CREATE ROLE supabase_auth_admin NOLOGIN;END IF;
END $guard$;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE SCHEMA vault;
CREATE TABLE vault.decrypted_secrets(name text PRIMARY KEY,decrypted_secret text);
REVOKE ALL ON SCHEMA vault FROM PUBLIC;
CREATE TABLE public.airlinerra_game_worlds(id smallint PRIMARY KEY,name text NOT NULL,state text NOT NULL DEFAULT 'planned',registered_at timestamptz NOT NULL DEFAULT now(),opens_at timestamptz);
