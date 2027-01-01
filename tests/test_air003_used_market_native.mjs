/** Real PostgreSQL isolated market transaction regression. No remote DB allowed. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
const uri=process.env.AIRLINERRA_AIR003_TEST_DATABASE_URL;
const sqlFile=name=>readFile(new URL('../server/sql/'+name,import.meta.url),'utf8');
test('AIR-003 market cash auction transactions',{skip:!uri},async t=>{
 const u=new URL(uri);
 assert.equal(u.protocol,'postgresql:');assert.equal(u.hostname,'127.0.0.1');assert.equal(u.pathname,'/airlinerra_air003_test');assert.equal(u.search,'');assert.equal(u.hash,'');
 const {Pool}=createRequire(new URL('../website/package.json',import.meta.url))('pg');
 const pool=new Pool({connectionString:uri,max:3}),c=await pool.connect();
 try{
  assert.equal((await c.query("SELECT inet_server_addr()='127.0.0.1'::inet AND current_database()='airlinerra_air003_test' AND to_regnamespace('airlinerra_game') IS NULL AS safe")).rows[0].safe,true);
  await c.query((await sqlFile('bootstrap-air-001-local.sql')).replaceAll('airlinerra_air001_test','airlinerra_air003_test').replace(/^\\set[^\n]*\n/m,''));
  await c.query(`
   DROP TABLE airlinerra_game.used_aircraft_auction_lots_v1;
   ALTER TABLE airlinerra_game.aircraft_acquisition_offers_v1 ALTER COLUMN offer_id SET DEFAULT gen_random_uuid();
   ALTER TABLE airlinerra_game.aircraft_acquisition_orders_v1 ADD UNIQUE(aircraft_inventory_id);
   CREATE TABLE airlinerra_game.airport_player_game_roster_v1(world_id smallint,airport_key text,game_lookup_code text,dispatch_eligible_by_airport_admission boolean,game_runway_length_m numeric,game_remote_stands int);
   INSERT INTO airlinerra_game.airport_player_game_roster_v1 VALUES(1,'OURAIRPORTS:3632','LAX',true,3930,29);
   CREATE TABLE airlinerra_game.aircraft_market_sellers_v1(seller_id smallint PRIMARY KEY);
   INSERT INTO airlinerra_game.aircraft_market_sellers_v1 VALUES(4);
   CREATE TABLE airlinerra_game.used_aircraft_auction_lots_v1(
    listing_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),world_id smallint NOT NULL,configuration_id bigint NOT NULL,offering_type text NOT NULL,
    manufacture_year smallint NOT NULL,condition_pct numeric NOT NULL,next_c_check_in_hours numeric NOT NULL,provisional_new_value_usd numeric NOT NULL,
    opening_bid_usd numeric NOT NULL,min_bid_increment_usd numeric NOT NULL,fixed_lease_deposit_usd numeric NOT NULL,lease_months smallint,
    status text NOT NULL DEFAULT 'available',highest_bid_usd numeric,highest_bid_airline_id uuid,highest_bid_player_id uuid,highest_registration text,
    last_bid_utc timestamptz,close_after_utc timestamptz,bid_count int NOT NULL DEFAULT 0,winning_bid_id uuid,awarded_airline_id uuid,awarded_inventory_id uuid,awarded_at_utc timestamptz,
    price_basis text NOT NULL,source_kind text NOT NULL,seller_id smallint NOT NULL REFERENCES airlinerra_game.aircraft_market_sellers_v1,
    source_inventory_id uuid,cabin_snapshot jsonb,cabin_origin text);
   CREATE TABLE airlinerra_game.used_aircraft_auction_bids_v1(
    bid_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),listing_id uuid REFERENCES airlinerra_game.used_aircraft_auction_lots_v1,
    airline_id uuid,player_id uuid,request_id uuid,registration text,bid_usd numeric,held_usd numeric,
    hold_status text NOT NULL DEFAULT 'held' CHECK(hold_status IN('held','refunded','settled')),UNIQUE(airline_id,request_id));
   CREATE TABLE airlinerra_game.aircraft_maintenance_state_v1(
    aircraft_inventory_id uuid PRIMARY KEY,airline_id uuid,manufacture_year smallint,manufacture_year_basis text,condition_pct numeric,condition_basis text);
   ALTER TABLE airlinerra_game.airline_ledger ADD CHECK(entry_kind IN ('AIRCRAFT_AUCTION_HOLD','AIRCRAFT_AUCTION_REFUND','AIRCRAFT_PURCHASE','AIRCRAFT_LEASE','ADJUSTMENT'));
   ALTER TABLE airlinerra_game.airlines ADD CHECK(cash_usd>=0);
  `);
  await c.query(await sqlFile('review-air-003-used-market-cash.sql'));
  const A='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1',P='00000000-0000-4000-8000-000000000001',B=randomUUID(),Q=randomUUID(),L=randomUUID(),lease=randomUUID(),research=randomUUID();
  await c.query("INSERT INTO airlinerra_game.airlines VALUES($1,$2,1,'HAM',1000000)",[B,Q]);
  await c.query("INSERT INTO airlinerra_game.world_memberships VALUES(1,$1,'active')",[Q]);
  await c.query("INSERT INTO airlinerra.aircraft_catalog_configuration_inventory VALUES(2,'ATR','research','in_production',2010,NULL,'service_verified','active')");
  async function add(id,kind='purchase',cfg=1){
   await c.query(`INSERT INTO airlinerra_game.used_aircraft_auction_lots_v1(listing_id,world_id,configuration_id,offering_type,manufacture_year,condition_pct,next_c_check_in_hours,provisional_new_value_usd,opening_bid_usd,min_bid_increment_usd,fixed_lease_deposit_usd,lease_months,price_basis,source_kind,seller_id,cabin_origin)
    VALUES($1,1,$2,$3,2000,94,1278,500000,200000,10000,$4,$5,'game_estimate','fictional_game_generated_used_airframe',4,'model_default')`,[id,cfg,kind,kind==='lease'?10000:0,kind==='lease'?36:null]);
  }
  await add(L);await add(lease,'lease');await add(research,'purchase',2);
  const bid=(p=P,a=A,l=L,amount=200000,reg='YU-ACD',req=randomUUID())=>c.query('SELECT airlinerra_game.place_used_aircraft_bid_v1($1,$2,$3,$4,$5,$6) AS result',[p,a,l,amount,reg,req]).then(r=>r.rows[0].result);
  const settle=()=>c.query('SELECT airlinerra_game.settle_used_aircraft_auctions_v1(30) AS n').then(r=>r.rows[0].n);
  const cash=async a=>Number((await c.query('SELECT cash_usd FROM airlinerra_game.airlines WHERE id=$1',[a])).rows[0].cash_usd);
  const initial=await cash(A);
  await t.test('closed market cannot reserve funds',async()=>{
   await assert.rejects(bid(),/AIRCRAFT_MARKET_NOT_OPEN/);assert.equal(await cash(A),initial);
  });
  // Release only this disposable database; never shared Supabase.
  await c.query("UPDATE airlinerra_game.aircraft_market_control_v1 SET release_state='live' WHERE world_id=1");
  await t.test('ownership, lease billing, research and insufficient funds fail closed',async()=>{
   await assert.rejects(bid(Q,A),/AIRLINE_NOT_OWNED/);
   await assert.rejects(bid(P,A,lease),/AIRCRAFT_LEASE_BILLING_NOT_ACTIVE/);
   await assert.rejects(bid(P,A,research),/AIRCRAFT_CONFIGURATION_NOT_RELEASED/);
   await assert.rejects(bid(Q,B,L,2000000,'D-AAA'),/INSUFFICIENT_AIRLINE_CASH/);
   assert.equal(await cash(A),initial);assert.equal(await cash(B),1000000);
  });
  await t.test('valid bid, replay, outbid refund, exact settlement and replacement seller',async()=>{
   const request=randomUUID();const first=await bid(P,A,L,200000,'YU-ACD',request);
   assert.equal(first.status,'bid_accepted');assert.equal(await cash(A),initial-200000);
   assert.equal((await bid(P,A,L,200000,'YU-ACD',request)).status,'accepted_replay');
   await assert.rejects(bid(Q,A,L,200000,'YU-ACD',request),/AIRLINE_NOT_OWNED/);
   assert.equal(await cash(A),initial-200000);
   assert.equal(await settle(),0);
   await assert.rejects(bid(Q,B,L,205000,'D-AAA'),/AUCTION_BID_BELOW_REQUIRED_AMOUNT/);
   const higher=await bid(Q,B,L,210000,'D-AAA');assert.equal(higher.status,'bid_accepted');
   assert.equal(await cash(A),initial);assert.equal(await cash(B),790000);
   assert.ok(Date.parse(higher.deadlineUtc)>=Date.parse(first.deadlineUtc));
   await c.query("UPDATE airlinerra_game.used_aircraft_auction_lots_v1 SET close_after_utc=now()-interval '1 second' WHERE listing_id=$1",[L]);
   assert.equal(await settle(),1);assert.equal(await settle(),0);
   const r=(await c.query(`SELECT l.status,l.seller_id,l.awarded_inventory_id,i.registration,i.fleet_status,o.delivery_home_airport_key,o.order_status,m.condition_pct
      FROM airlinerra_game.used_aircraft_auction_lots_v1 l JOIN airlinerra_game.airline_aircraft_inventory i ON i.id=l.awarded_inventory_id
      JOIN airlinerra_game.aircraft_acquisition_orders_v1 o ON o.aircraft_inventory_id=i.id
      JOIN airlinerra_game.aircraft_maintenance_state_v1 m ON m.aircraft_inventory_id=i.id WHERE l.listing_id=$1`,[L])).rows[0];
   assert.equal(r.status,'awarded');assert.equal(r.registration,'D-AAA');assert.equal(r.fleet_status,'stored');assert.equal(r.delivery_home_airport_key,'HAM');assert.equal(r.order_status,'awaiting_delivery');assert.equal(Number(r.condition_pct),94);
   const replacement=(await c.query("SELECT seller_id,cabin_origin FROM airlinerra_game.used_aircraft_auction_lots_v1 WHERE status='available' AND configuration_id=1 AND offering_type='purchase'")).rows;
   assert.deepEqual(replacement,[{seller_id:4,cabin_origin:'model_default'}]);assert.equal(await cash(B),790000);
   const intent=(await c.query('SELECT origin_airport_key,destination_airport_key,status FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 WHERE aircraft_inventory_id=$1',[r.awarded_inventory_id])).rows;
   assert.deepEqual(intent,[{origin_airport_key:'OURAIRPORTS:3632',destination_airport_key:'HAM',status:'awaiting_transfer_planning'}]);
   assert.equal((await c.query("SELECT origin_airport_key FROM airlinerra_game.used_aircraft_auction_lots_v1 WHERE status='available' AND configuration_id=1 AND offering_type='purchase'")).rows[0].origin_airport_key,'OURAIRPORTS:3632');
   const balances=(await c.query("SELECT airline_id,sum(amount_usd)::int AS total FROM airlinerra_game.airline_ledger GROUP BY airline_id ORDER BY total")).rows;
   assert.deepEqual(balances,[{airline_id:B,total:-210000},{airline_id:A,total:0}]);
  });
  await t.test('used delivery quote and time-only delivery protection',async()=>{
   await c.query(`
    DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF; END $$;
    ALTER TABLE airlinerra.aircraft_catalog_configuration_inventory ADD COLUMN range_km numeric,ADD COLUMN takeoff_runway_m numeric,ADD COLUMN landing_runway_m numeric;
    UPDATE airlinerra.aircraft_catalog_configuration_inventory SET range_km=9500,takeoff_runway_m=2000,landing_runway_m=1800 WHERE configuration_id=1;
    INSERT INTO airlinerra_game.airport_player_game_roster_v1 VALUES(1,'HAM','HAM',true,3600,15),(1,'SHORT','SHORT',true,900,2);
    CREATE TABLE airlinerra.aircraft_expansion_group3_economics_v1(fuel_price_assumption_usd_per_kg numeric);
    INSERT INTO airlinerra.aircraft_expansion_group3_economics_v1 VALUES(0.9);
    CREATE TABLE airlinerra_game.aircraft_delivery_inspections_v1(order_id uuid PRIMARY KEY,aircraft_inventory_id uuid,inspection_status text DEFAULT 'pending');
    -- Fixture boundaries simulate the existing engine interfaces, not real flights.
    CREATE FUNCTION airlinerra_game.section9_game_route_phase_profile_v1(bigint,text,text,integer) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"distanceKm":9000,"totalMinutes":620,"taxiOutMinutes":10,"climbMinutes":20,"cruiseMinutes":570,"descentMinutes":15,"taxiInMinutes":5}'::jsonb $$;
    CREATE FUNCTION airlinerra_game.section9_game_reserve_aware_fuel_quote_v1(bigint,integer,integer,integer,integer,integer,integer) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"status":"game_reserve_aware_fuel_estimate_only","tripBurnKg":10000,"withinGameTankIncludingReserve":true}'::jsonb $$;
    CREATE FUNCTION airlinerra_game.aircraft_storage_relocation_fee_endpoint_v1(text,boolean) RETURNS TABLE(departure numeric,handling numeric,navigation numeric,landing numeric,parking_per_day numeric,tariff_reference text) LANGUAGE sql AS $$ SELECT 100::numeric,200::numeric,50::numeric,300::numeric,1440::numeric,'fixture-tariff'::text $$;
   `);
   await c.query(await sqlFile('review-air-004-acquisition-transfer-planning.sql'));
   const quote=async(origin,dest)=> (await c.query('SELECT airlinerra_game.quote_acquisition_transfer_v1(1,1::smallint,$1,$2) AS q',[origin,dest])).rows[0].q;
   const q=await quote('OURAIRPORTS:3632','HAM');
   assert.equal(q.status,'direct_transfer_quote');assert.equal(q.directOperatingCostUsd,9780);
   assert.equal(q.ledgerPosted,false);assert.equal(q.dispatchAuthorized,false);
   assert.equal((await quote('HAM','HAM')).directOperatingCostUsd,0);
   assert.equal((await quote('HAM','SHORT')).status,'runway_unavailable');
   assert.equal((await quote('HAM','UNKNOWN')).status,'airport_unavailable');
   await c.query('UPDATE airlinerra.aircraft_catalog_configuration_inventory SET range_km=1000 WHERE configuration_id=1');
   assert.equal((await quote('OURAIRPORTS:3632','HAM')).status,'intermediate_stop_required');
   const count=async()=>Number((await c.query('SELECT count(*) FROM airlinerra_game.airline_ledger')).rows[0].count);
   const before=await count();
   const plan=async()=> (await c.query('SELECT airlinerra_game.plan_acquisition_transfers_v1(5) AS n')).rows[0].n;
   assert.equal(await plan(),1);assert.equal(await plan(),0);
   assert.equal((await c.query('SELECT status FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1')).rows[0].status,'planning_blocked');
   await c.query("UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET last_planned_at=now()-interval '11 minutes'");
   await c.query('UPDATE airlinerra.aircraft_catalog_configuration_inventory SET range_km=9500 WHERE configuration_id=1');
   assert.equal(await plan(),1);assert.equal(await plan(),0);
   assert.equal((await c.query('SELECT status FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1')).rows[0].status,'quoted');
   const order=(await c.query("UPDATE airlinerra_game.aircraft_acquisition_orders_v1 SET delivery_due_at=now()-interval '1 day' RETURNING order_id")).rows[0].order_id;
   const check=(await c.query('SELECT airlinerra_game.check_owned_aircraft_delivery_v1($1,$2,$3) AS r',[Q,B,order])).rows[0].r;
   assert.equal(check.readyForDelivery,false);assert.equal(check.transferRequired,true);assert.equal(check.deliveryStatus,'awaiting_delivery');
   assert.equal(await count(),before);assert.equal(await cash(B),790000);
   assert.equal((await c.query('SELECT count(*)::int AS n FROM airlinerra_game.aircraft_delivery_inspections_v1')).rows[0].n,0);
  });
  await t.test('used lease auction escrow, refund, award and prepaid first rent provenance',async()=>{
   await c.query("UPDATE airlinerra_game.aircraft_market_control_v1 SET lease_enabled=true WHERE world_id=1");
   const beforeA=await cash(A),beforeB=await cash(B);
   const request=randomUUID();
   const first=await bid(P,A,lease,200000,'YU-AAE',request);
   assert.equal(Number(first.heldUsd),210000);assert.equal(await cash(A),beforeA-210000);
   assert.equal((await bid(P,A,lease,200000,'YU-AAE',request)).status,'accepted_replay');
   assert.equal(await cash(A),beforeA-210000);
   await bid(Q,B,lease,210000,'D-AAB');assert.equal(await cash(A),beforeA);assert.equal(await cash(B),beforeB-220000);
   await c.query("UPDATE airlinerra_game.used_aircraft_auction_lots_v1 SET close_after_utc=now()-interval '1 second' WHERE listing_id=$1",[lease]);
   assert.equal(await settle(),1);assert.equal(await settle(),0);
   const r=(await c.query(`SELECT o.paid_upfront_usd,o.recurring_monthly_usd,o.contract_months,i.ownership_type,i.fleet_status,p.first_rent_usd,p.held_usd
   FROM airlinerra_game.used_aircraft_lease_first_rent_v1 p JOIN airlinerra_game.aircraft_acquisition_orders_v1 o USING(order_id)
   JOIN airlinerra_game.airline_aircraft_inventory i ON i.id=o.aircraft_inventory_id`)).rows[0];
   assert.equal(Number(r.paid_upfront_usd),10000);assert.equal(Number(r.recurring_monthly_usd),210000);
   assert.equal(r.contract_months,36);assert.equal(r.ownership_type,'leased');assert.equal(r.fleet_status,'stored');
   assert.equal(Number(r.first_rent_usd),210000);assert.equal(Number(r.held_usd),220000);
   assert.equal(await cash(B),beforeB-220000);
   await c.query("UPDATE airlinerra_game.aircraft_market_control_v1 SET lease_enabled=false WHERE world_id=1");
  });
  await t.test('used lease first rent applied once, recurring rent and factory rent unchanged',async()=>{
   await c.query(`
    CREATE TABLE airlinerra_game.section9_aircraft_delivery_position_v1(acquisition_order_id uuid,aircraft_inventory_id uuid,airline_id uuid,world_id smallint,anchored_game_date date,recorded_at timestamptz,inspection_reviewed_at timestamptz);
    CREATE TABLE airlinerra_game.fixture_clock(t timestamptz);
    INSERT INTO airlinerra_game.fixture_clock VALUES('2027-01-31 12:00Z');
    CREATE FUNCTION airlinerra_game.section9_verified_world_instant_v1() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT t FROM airlinerra_game.fixture_clock $$;
    INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd)
    SELECT a.id,'ADJUSTMENT',a.cash_usd-coalesce((SELECT sum(l.amount_usd) FROM airlinerra_game.airline_ledger l WHERE l.airline_id=a.id),0) FROM airlinerra_game.airlines a;
   `);
   await c.query(await sqlFile('review-air-001-billing-integration-body.sql'));
   await c.query(await sqlFile('review-air-005-used-lease-billing.sql'));
   await c.query(await sqlFile('review-air-005-used-lease-billing.sql'));
   const r=(await c.query('SELECT o.* FROM airlinerra_game.aircraft_acquisition_orders_v1 o JOIN airlinerra_game.used_aircraft_lease_first_rent_v1 p USING(order_id)')).rows[0];
   const post=async(a,o,m)=>(await c.query('SELECT airlinerra_game.post_aircraft_lease_month_v1($1,$2,$3) AS r',[a,o,m])).rows[0].r;
   const before=await cash(B);
   assert.equal((await post(B,r.order_id,1)).status,'delivery_not_verified');
   assert.equal(await cash(B),before);
   // Populate verified-delivery boundary in the disposable fixture only.
   await c.query("UPDATE airlinerra_game.aircraft_acquisition_orders_v1 SET order_status='delivered_pending_inspection',delivery_due_at='2027-01-30' WHERE order_id=$1",[r.order_id]);
   await c.query("UPDATE airlinerra_game.airline_aircraft_inventory SET fleet_status='in_service' WHERE id=$1",[r.aircraft_inventory_id]);
   await c.query("INSERT INTO airlinerra_game.section9_aircraft_delivery_position_v1 VALUES($1,$2,$3,1,'2027-01-31','2027-01-31 10:00Z','2027-01-31 10:00Z')",[r.order_id,r.aircraft_inventory_id,B]);
   const bidId=(await c.query('SELECT bid_id FROM airlinerra_game.used_aircraft_lease_first_rent_v1 WHERE order_id=$1',[r.order_id])).rows[0].bid_id;
   const holdId=(await c.query("UPDATE airlinerra_game.used_aircraft_auction_bids_v1 SET hold_status='refunded' WHERE bid_id=$1 RETURNING hold_ledger_id",[bidId])).rows[0].hold_ledger_id;
   assert.ok(holdId);await assert.rejects(post(B,r.order_id,1),/USED_LEASE_PREPAID_PROVENANCE_MISSING/);
   await c.query("UPDATE airlinerra_game.used_aircraft_auction_bids_v1 SET hold_status='settled' WHERE bid_id=$1",[bidId]);
   const first=await post(B,r.order_id,1);assert.equal(first.status,'paid');assert.equal(await cash(B),before);
   assert.equal((await post(B,r.order_id,1)).status,'already_paid');
   assert.equal((await post(B,r.order_id,2)).status,'not_due');assert.equal(await cash(B),before);
   await c.query("UPDATE airlinerra_game.fixture_clock SET t='2027-02-28 12:00Z'");
   assert.equal((await post(B,r.order_id,2)).status,'paid');assert.equal(await cash(B),before-210000);
   assert.equal((await post(B,r.order_id,2)).status,'already_paid');
   const audit=(await c.query("SELECT count(*)::int AS n FROM airlinerra_game.used_aircraft_lease_first_rent_postings_v1")).rows[0];
   assert.equal(audit.n,1);
   const balance=(await c.query("SELECT sum(amount_usd)::numeric AS total FROM airlinerra_game.airline_ledger WHERE airline_id=$1",[B])).rows[0];
   assert.equal(Number(balance.total),await cash(B));
   // Factory contract uses same writer but no prepaid offset.
   const factoryId=randomUUID(),factoryOffer=randomUUID(),factoryAircraft=randomUUID();
   await c.query("INSERT INTO airlinerra_game.aircraft_acquisition_offers_v1 VALUES($1,1,1,'draft','AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2','lease',10000,25000,60,7)",[factoryOffer]);
   await c.query("INSERT INTO airlinerra_game.airline_aircraft_inventory VALUES($1,$2,1,'YU-ZZZ','leased','in_service')",[factoryAircraft,A]);
   await c.query("INSERT INTO airlinerra_game.aircraft_acquisition_orders_v1 VALUES($1,1,$2,$3,$4,$5,$6,'YU-ZZZ',1,'lease',10000,25000,60,'BEG','2027-01-30','delivered_pending_inspection')",[factoryId,A,P,randomUUID(),factoryOffer,factoryAircraft]);
   await c.query("INSERT INTO airlinerra_game.section9_aircraft_delivery_position_v1 VALUES($1,$2,$3,1,'2027-02-28','2027-02-28 10:00Z','2027-02-28 10:00Z')",[factoryId,factoryAircraft,A]);
   const preFactory=await cash(A);
   assert.equal((await post(A,factoryId,1)).status,'paid');assert.equal(await cash(A),preFactory-25000);
   assert.equal((await post(A,factoryId,1)).status,'already_paid');assert.equal(await cash(A),preFactory-25000);
   await c.query("UPDATE airlinerra_game.fixture_clock SET t='2027-03-31 12:00Z'");
   const run=async()=> (await c.query('SELECT airlinerra_game.run_used_aircraft_lease_billing_v1(10) AS r')).rows[0].r;
   const third=await run();assert.equal(third.results.length,1);assert.equal(third.results[0].status,'paid');
   assert.equal(await cash(B),before-420000);assert.equal(await cash(A),preFactory-25000);
   assert.equal((await run()).results.length,0);
   await c.query("UPDATE airlinerra_game.fixture_clock SET t='2027-04-30 12:00Z'");
   assert.equal((await run()).results[0].status,'insufficient_cash');
   assert.equal(await cash(B),before-420000);

  });
  await t.test('bounded multileg route quotes and cost aggregation, no dispatch or cash writes',async()=>{
   await c.query(`
    CREATE TABLE airlinerra_game.airport_reference_profiles(world_id smallint,airport_key text,latitude_deg numeric,longitude_deg numeric);
    INSERT INTO airlinerra_game.airport_reference_profiles VALUES(1,'OURAIRPORTS:3632',0,0),(1,'MID',0,30),(1,'HAM',0,60),(1,'SHORT',0,45);
    INSERT INTO airlinerra_game.airport_player_game_roster_v1 VALUES(1,'MID','MID',true,3500,20);
    UPDATE airlinerra.aircraft_catalog_configuration_inventory SET range_km=4000 WHERE configuration_id=1;
    CREATE OR REPLACE FUNCTION airlinerra_game.section9_game_route_phase_profile_v1(bigint,text,text,integer) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('distanceKm',
    CASE WHEN ($2='OURAIRPORTS:3632' AND $3='HAM') THEN 6700 ELSE 3350 END,'totalMinutes',330,'taxiOutMinutes',10,'climbMinutes',20,'cruiseMinutes',280,'descentMinutes',15,'taxiInMinutes',5) $$;
   `);
   await c.query(await sqlFile('review-air-005-acquisition-multileg-planning.sql'));
   const route=async()=> (await c.query("SELECT airlinerra_game.quote_acquisition_transfer_route_v1(1,1::smallint,'OURAIRPORTS:3632','HAM') AS q")).rows[0].q;
   const before=await cash(B);
   const r=await route();assert.equal(r.status,'multileg_transfer_quote');assert.equal(r.legCount,2);
   assert.equal(r.directOperatingCostUsd,19560);assert.equal(r.flightMinutes,660);
   assert.deepEqual(r.legs.map(l=>[l.origin,l.destination]),[['OURAIRPORTS:3632','MID'],['MID','HAM']]);
   assert.equal(r.dispatchAuthorized,false);assert.equal(r.ledgerPosted,false);
   await c.query("UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET status='awaiting_transfer_planning',last_planned_at=NULL WHERE order_id IN(SELECT order_id FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE order_status='awaiting_delivery')");
   assert.equal((await c.query('SELECT airlinerra_game.plan_acquisition_transfers_v1(5) AS n')).rows[0].n,1);
   assert.equal((await c.query("SELECT quote->>'status' AS status FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 WHERE status='quoted'")).rows[0].status,'multileg_transfer_quote');
   await c.query("UPDATE airlinerra_game.airport_player_game_roster_v1 SET dispatch_eligible_by_airport_admission=false WHERE airport_key='MID'");
   assert.equal((await route()).status,'no_verified_transfer_route');assert.equal(await cash(B),before);
  });
  await t.test('acquisition ferry executes two timed legs, charges once, records final arrival and inspection',async()=>{
   await c.query(await sqlFile('test-air-006-ferry-interfaces.sql'));
   await c.query(await sqlFile('review-air-006-acquisition-ferry-engine.sql'));
   await c.query("UPDATE airlinerra_game.airport_player_game_roster_v1 SET dispatch_eligible_by_airport_admission=true WHERE airport_key='MID'");
   // Use real wall-clock-relative fixture instants so no future event can execute.
   await c.query("UPDATE airlinerra_game.fixture_clock SET t=date_trunc('hour',clock_timestamp())-interval '2 days'");
   const o=(await c.query("SELECT * FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE transaction_type='purchase'")).rows[0];
   const before=await cash(B);
   const reserve=async()=> (await c.query('SELECT airlinerra_game.reserve_acquisition_ferry_v1($1) AS r',[o.order_id])).rows[0].r;
   assert.equal((await reserve()).status,'ferry_not_released');
   await c.query("UPDATE airlinerra_game.acquisition_ferry_release_v1 SET enabled=true");
   assert.equal((await reserve()).status,'ferry_reserved');assert.equal((await reserve()).status,'already_reserved');assert.equal(await cash(B),before);
   const legs=(await c.query('SELECT * FROM airlinerra_game.acquisition_ferry_legs_v1 ORDER BY leg_number')).rows;
   const move=async(id)=>(await c.query('SELECT airlinerra_game.advance_acquisition_ferry_leg_v1($1) AS r',[id])).rows[0].r;
   assert.equal((await move(legs[1].id)).status,'prior_leg_not_arrived');
   const batch=async()=> (await c.query('SELECT airlinerra_game.advance_acquisition_ferry_batch_v1(10) AS r')).rows[0].r;
   assert.equal((await batch()).results[0].status,'ferry_departed');assert.equal(await cash(B),before-9780);
   assert.equal((await move(legs[0].id)).status,'ferry_in_flight');assert.equal(await cash(B),before-9780);
   const pos=async()=> (await c.query('SELECT * FROM airlinerra_game.section9_aircraft_current_position_v1 WHERE aircraft_inventory_id=$1',[o.aircraft_inventory_id])).rows[0];
   assert.equal((await pos()).location_status,'in_flight');
   await c.query("UPDATE airlinerra_game.fixture_clock SET t=t+interval '330 minutes'");
   // Already airborne, safe arrival still allowed when new departures are disabled.
   await c.query("UPDATE airlinerra_game.acquisition_ferry_release_v1 SET enabled=false");
   assert.equal((await batch()).results[0].status,'ferry_arrived');assert.equal((await move(legs[0].id)).status,'already_arrived');assert.equal(await cash(B),before-9780);
   assert.equal((await pos()).airport_key,'MID');
   assert.equal((await move(legs[1].id)).status,'ferry_not_released');
   await c.query("UPDATE airlinerra_game.acquisition_ferry_release_v1 SET enabled=true");
   assert.equal((await move(legs[1].id)).status,'turnaround_pending');
   await c.query("UPDATE airlinerra_game.fixture_clock SET t=t+interval '45 minutes'");
   assert.equal((await move(legs[1].id)).status,'ferry_departed');assert.equal(await cash(B),before-19560);
   await c.query("UPDATE airlinerra_game.fixture_clock SET t=t+interval '330 minutes'");
   assert.equal((await move(legs[1].id)).status,'ferry_arrived');
   assert.equal((await pos()).airport_key,'HAM');
   const final=(await c.query('SELECT order_status FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE order_id=$1',[o.order_id])).rows[0];
   assert.equal(final.order_status,'delivered_pending_inspection');
   assert.equal((await c.query('SELECT fleet_status FROM airlinerra_game.airline_aircraft_inventory WHERE id=$1',[o.aircraft_inventory_id])).rows[0].fleet_status,'stored');
   assert.equal((await c.query('SELECT count(*)::int AS n FROM airlinerra_game.aircraft_delivery_inspections_v1 WHERE order_id=$1',[o.order_id])).rows[0].n,1);
   const state=(await c.query('SELECT tracked_flight_hours,tracked_flight_cycles FROM airlinerra_game.aircraft_maintenance_state_v1 WHERE aircraft_inventory_id=$1',[o.aircraft_inventory_id])).rows[0];
   assert.equal(Number(state.tracked_flight_hours),11);assert.equal(Number(state.tracked_flight_cycles),2);
   assert.equal((await move(legs[1].id)).status,'already_arrived');assert.equal(await cash(B),before-19560);
   const total=(await c.query("SELECT sum(amount_usd) AS total FROM airlinerra_game.airline_ledger WHERE airline_id=$1",[B])).rows[0].total;
   assert.equal(Number(total),await cash(B));
   await c.query(await sqlFile('review-air-006-delivery-anchor.sql'));
   assert.equal((await c.query('SELECT airlinerra_game.acquisition_ferry_delivery_verified_v1($1) AS ok',[o.order_id])).rows[0].ok,true);
   assert.equal((await c.query('SELECT airlinerra_game.acquisition_ferry_delivery_verified_v1($1) AS ok',[randomUUID()])).rows[0].ok,false);
  });
  await t.test('factory handover creates future transfer only when enabled',async()=>{
   await c.query(await sqlFile('review-air-006-factory-transfer-intents.sql'));
   await c.query("INSERT INTO airlinerra_game.airport_player_game_roster_v1 VALUES(1,'TLS','TLS',true,3500,20)");
   const offer=(await c.query("SELECT offer_id FROM airlinerra_game.aircraft_acquisition_offers_v1 WHERE pricing_basis='AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2' AND transaction_type='purchase' LIMIT 1")).rows[0].offer_id;
   const make=async(reg)=>{
    const plane=randomUUID(),order=randomUUID();
    await c.query("INSERT INTO airlinerra_game.airline_aircraft_inventory VALUES($1,$2,1,$3,'owned','stored')",[plane,A,reg]);
    await c.query("INSERT INTO airlinerra_game.aircraft_acquisition_orders_v1 VALUES($1,1,$2,$3,$4,$5,$6,$7,1,'purchase',10000,0,NULL,'BEG',now()+interval '10 days','awaiting_delivery')",[order,A,P,randomUUID(),offer,plane,reg]);
    await c.query("INSERT INTO airlinerra_game.factory_delivery_reservations_v1(order_id,world_id,configuration_id,manufacturer_name,source_kind,delivery_due_at) VALUES($1,1,1,'ATR','stock',now()+interval '10 days')",[order]);
    return order;
   };
   await c.query("UPDATE airlinerra_game.acquisition_ferry_release_v1 SET enabled=false");
   const old=await make('YU-XXA');
   assert.equal((await c.query('SELECT count(*)::int AS n FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 WHERE order_id=$1',[old])).rows[0].n,0);
   await c.query("UPDATE airlinerra_game.acquisition_ferry_release_v1 SET enabled=true");
   const fresh=await make('YU-XXB');
   const i=(await c.query('SELECT * FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 WHERE order_id=$1',[fresh])).rows[0];
   assert.equal(i.origin_airport_key,'TLS');assert.equal(i.destination_airport_key,'BEG');
   await c.query("UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET status='quoted' WHERE order_id=$1",[fresh]);
   assert.equal((await c.query('SELECT airlinerra_game.reserve_acquisition_ferry_v1($1) AS r',[fresh])).rows[0].r.status,'aircraft_not_ready_for_transfer');
   // Same-airport handover in this disposable fixture.
   await c.query("UPDATE airlinerra_game.aircraft_acquisition_orders_v1 SET delivery_home_airport_key='TLS' WHERE order_id=$1",[fresh]);
   await c.query("UPDATE airlinerra_game.aircraft_acquisition_delivery_intents_v1 SET destination_airport_key='TLS',available_for_transfer_at=(SELECT t-interval '1 second' FROM airlinerra_game.fixture_clock) WHERE order_id=$1",[fresh]);
   const before=await cash(A);
   assert.equal((await c.query('SELECT airlinerra_game.reserve_acquisition_ferry_v1($1) AS r',[fresh])).rows[0].r.status,'already_at_destination');
   assert.equal(await cash(A),before);
   assert.equal((await c.query("SELECT count(*)::int AS n FROM airlinerra_game.acquisition_ferry_legs_v1 WHERE order_id=$1",[fresh])).rows[0].n,0);

  });
  await t.test('used lease expiry waits for clearance and full settlement, returns without refund',async()=>{
   await c.query(`
    CREATE TABLE airlinerra_game.airline_flight_schedule_drafts_v1(id uuid PRIMARY KEY,airline_id uuid,aircraft_inventory_id uuid,world_id smallint,status text,operationally_verified boolean);
    CREATE TABLE airlinerra_game.section9_game_maintenance_jobs_v1(job_id uuid,aircraft_inventory_id uuid,status text);
    CREATE TABLE airlinerra_game.section9_maintenance_relocation_trips_v1(aircraft_inventory_id uuid,status text);
    CREATE TABLE airlinerra_game.aircraft_storage_relocation_requests_v1(aircraft_inventory_id uuid,status text);
    CREATE TABLE airlinerra_game.aircraft_storage_sessions_v1(aircraft_inventory_id uuid,storage_ended_utc timestamptz);
    CREATE TABLE airlinerra_game.cabin_refit_bookings_v1(aircraft_inventory_id uuid,job_id uuid,applied_at timestamptz);
    CREATE TABLE airlinerra_game.route_closure_requests_v1(schedule_id uuid,airline_id uuid);
   `);
   await c.query(await sqlFile('review-air-006-used-lease-expiry.sql'));
   const o=(await c.query('SELECT o.* FROM airlinerra_game.aircraft_acquisition_orders_v1 o JOIN airlinerra_game.used_aircraft_lease_first_rent_v1 p USING(order_id)')).rows[0];
   const complete=async()=> (await c.query('SELECT airlinerra_game.review_complete_used_lease_v1($1,$2) AS r',[B,o.order_id])).rows[0].r;
   assert.equal((await complete()).status,'expiry_unverified');
   await c.query("UPDATE airlinerra_game.fixture_clock SET t='2030-02-01 12:00Z'");
   assert.equal((await complete()).status,'ground_position_unverified');
   // Controlled commercial-arrival evidence fixture (not a live movement).
   const schedule=randomUUID();
   await c.query("INSERT INTO airlinerra_game.section9_operated_flight_movements_v1(world_id,engine_event_id,event_hmac_sha256,airline_id,aircraft_inventory_id,schedule_id,schedule_version,weekly_entry,flight_local_date,flight_occurrence_id,phase,origin_airport_key,destination_airport_key,scheduled_departure_utc,scheduled_arrival_utc,actual_event_utc) VALUES(1,'fixture-lease-arrival',repeat('a',64),$1,$2,$3,1,1,'2027-01-31',$4,'arrived','MID','HAM','2027-01-31 08:00Z','2027-01-31 10:00Z','2027-01-31 10:00Z')",[B,o.aircraft_inventory_id,schedule,schedule+':2027-01-31:1']);
   await c.query("INSERT INTO airlinerra_game.section9_aircraft_current_position_v1(aircraft_inventory_id,world_id,airline_id,location_status,airport_key,last_event_utc,last_arrival_utc,last_engine_event_id) VALUES($1,1,$2,'grounded','HAM','2027-01-31 10:00Z','2027-01-31 10:00Z','fixture-lease-arrival')",[o.aircraft_inventory_id,B]);
   const sched=randomUUID();
   await c.query("INSERT INTO airlinerra_game.airline_flight_schedule_drafts_v1 VALUES($1,$2,$3,1,'active',true)",[sched,B,o.aircraft_inventory_id]);
   assert.equal((await complete()).status,'schedule_clearance_required');
   await c.query("UPDATE airlinerra_game.airline_flight_schedule_drafts_v1 SET status='cancelled' WHERE id=$1",[sched]);
   assert.equal((await complete()).status,'monthly_receipts_unreconciled');
   await c.query("UPDATE airlinerra_game.airlines SET cash_usd=cash_usd+10000000 WHERE id=$1",[B]);
   await c.query("INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES($1,'ADJUSTMENT',10000000)",[B]);
   for(let m=4;m<=36;m++)assert.equal((await c.query('SELECT airlinerra_game.post_aircraft_lease_month_v1($1,$2,$3) AS r',[B,o.order_id,m])).rows[0].r.status,'paid');
   const before=await cash(B);
   const result=(await c.query('SELECT airlinerra_game.review_run_used_lease_closeout_v1(10) AS r')).rows[0].r;
   assert.equal(result.results[0].status,'lease_completed');assert.equal(result.results[0].upfrontRefundUsd,0);
   assert.equal((await complete()).status,'already_completed');assert.equal(await cash(B),before);
   assert.equal((await c.query('SELECT fleet_status FROM airlinerra_game.airline_aircraft_inventory WHERE id=$1',[o.aircraft_inventory_id])).rows[0].fleet_status,'returned_to_lessor');
  });
 }finally{c.release();await pool.end();}
});
