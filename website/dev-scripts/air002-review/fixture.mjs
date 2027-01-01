import {readFile} from 'node:fs/promises';
export const AIRLINE='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1',PLAYER='00000000-0000-4000-8000-000000000001',OFFER='00000000-0000-4000-8000-000000000002',LEASE='00000000-0000-4000-8000-000000000003';
const read=p=>readFile(new URL('../../../server/sql/'+p,import.meta.url),'utf8');
export async function initializeReview(c){
 const g=(await c.query("SELECT inet_server_addr()='127.0.0.1'::inet AND current_database()='airlinerra_air002_test' AS local,to_regnamespace('airlinerra_game') IS NULL AND to_regnamespace('airlinerra') IS NULL AS empty")).rows[0];
 if(!g.local)throw Error('Dedicated local database required');
 if(!g.empty){
  const existing=(await c.query("SELECT to_regclass('airlinerra_game.air002_browser_review_marker') IS NOT NULL AS ready")).rows[0];
  if(!existing.ready)throw Error('Database is not an AIR-002 browser fixture; use a fresh, empty dedicated database.');
  return;
 }
 // Bootstrap has its own transaction. Never drop or overwrite a database.
 await c.query((await read('bootstrap-air-001-local.sql')).replaceAll('airlinerra_air001_test','airlinerra_air002_test').replace(/^\\set[^\n]*\n/m,''));
 await c.query("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF; END $$");
 await c.query(await read('review-air-001-private-auto-registration.sql'));
 await c.query('BEGIN');
 try{
  await c.query(await read('install-air-001-private-acquisition-pilot.sql'));
  await c.query(await read('review-air-002-private-credit-acquisition.sql'));
  await c.query(`CREATE TABLE airlinerra_game.credit_test_clock(t timestamptz NOT NULL);
  INSERT INTO airlinerra_game.credit_test_clock VALUES(clock_timestamp());
  CREATE FUNCTION airlinerra_game.section9_verified_world_instant_v1() RETURNS timestamptz LANGUAGE sql AS $$SELECT t FROM airlinerra_game.credit_test_clock$$;
  CREATE TABLE airlinerra_game.section9_aircraft_delivery_position_v1(acquisition_order_id uuid,aircraft_inventory_id uuid PRIMARY KEY,airline_id uuid,world_id smallint,anchored_game_date date,recorded_at timestamptz,inspection_reviewed_at timestamptz);
  ALTER TABLE airlinerra_game.aircraft_acquisition_orders_v1 ADD CHECK(transaction_type IN('purchase','lease')),ADD CHECK(paid_upfront_usd>=100),ADD UNIQUE(aircraft_inventory_id);
  ALTER TABLE airlinerra_game.airlines ADD CHECK(cash_usd>=0);
  ALTER TABLE airlinerra_game.airline_ledger ADD CHECK(entry_kind IN('AIRCRAFT_PURCHASE','AIRCRAFT_LEASE','STARTING_CAPITAL','REVENUE','EXPENSE','ADJUSTMENT')),ADD CHECK(amount_usd<>0);`);
  await c.query(await read('review-air-002-private-credit-billing.sql'));
  await c.query(await read('review-air-002-private-credit-payoff.sql'));
  await c.query("INSERT INTO airlinerra_game.private_factory_purchase_v1 VALUES($1,$2,now()+interval '1 day')",[AIRLINE,PLAYER]);
  await c.query("INSERT INTO airlinerra_game.private_factory_lease_v1 VALUES($1,$2,now()+interval '1 day')",[AIRLINE,PLAYER]);
  await c.query("INSERT INTO airlinerra_game.private_factory_credit_v1 VALUES($1,$2,now()+interval '1 day')",[AIRLINE,PLAYER]);
  await c.query("INSERT INTO airlinerra_game.aircraft_acquisition_offers_v1 VALUES($1,1,1,'draft','AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2','lease',266000,133000,12,7)",[LEASE]);
  await c.query("INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) SELECT id,'ADJUSTMENT',cash_usd FROM airlinerra_game.airlines WHERE id=$1",[AIRLINE]);
  await c.query('CREATE TABLE airlinerra_game.air002_browser_review_marker(id integer PRIMARY KEY CHECK(id=1));INSERT INTO airlinerra_game.air002_browser_review_marker VALUES(1)');
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}
}
