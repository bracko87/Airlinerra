/** Disposable native PostgreSQL integration. Require fresh airlinerra_air002_test on loopback.
 * Never point at a hosted database. A new empty database is deliberately required.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {factoryCreditQuote,FACTORY_CREDIT_TERMS} from '../website/factory-credit-calculator.mjs';
import {createLocalFactoryCreditHandler,LOCAL_CREDIT_PATH} from '../server/private-factory-credit-service.mjs';

const uri=process.env.AIRLINERRA_AIR002_TEST_DATABASE_URL;
const A='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1',P='00000000-0000-4000-8000-000000000001',O='00000000-0000-4000-8000-000000000002',L='00000000-0000-4000-8000-000000000003';
const priceCents=2046000000,down=4092000,leasePrice=266000,initial=1000000000;
const read=p=>readFile(new URL('../server/sql/'+p,import.meta.url),'utf8');
const sql=(c,p=P,o=O,r=randomUUID(),m=60,price=priceCents)=>c.query('SELECT airlinerra_game.order_private_factory_credit_v1($1,$2,$3,$4,$5,$6) AS result',[p,A,o,r,m,price]).then(x=>x.rows[0].result);
const snapshot=async c=>(await c.query(`SELECT cash_usd::text cash,
 (SELECT count(*)::int FROM airlinerra_game.airline_ledger) ledger,
 (SELECT coalesce(sum(amount_usd),0)::text FROM airlinerra_game.airline_ledger) total,
 (SELECT count(*)::int FROM airlinerra_game.airline_aircraft_inventory) fleet,
 (SELECT count(*)::int FROM airlinerra_game.aircraft_acquisition_orders_v1) orders,
 (SELECT count(*)::int FROM airlinerra_game.factory_delivery_reservations_v1) reservations,
 (SELECT count(*)::int FROM airlinerra_game.private_factory_credit_contracts_v1) credits,
 (SELECT stocked_units FROM airlinerra_game.factory_model_stock_v1 WHERE world_id=1 AND configuration_id=1) stock
 FROM airlinerra_game.airlines WHERE id=$1`,[A])).rows[0];
async function fails(c,fn,pattern){
 await c.query('SAVEPOINT denial');
 try{await assert.rejects(fn,pattern);}finally{await c.query('ROLLBACK TO SAVEPOINT denial');await c.query('RELEASE SAVEPOINT denial');}
}
test('AIR-002 native database integration',{skip:!uri},async t=>{
 const u=new URL(uri);
 assert.equal(u.protocol,'postgresql:');assert.equal(u.hostname,'127.0.0.1');assert.equal(u.pathname,'/airlinerra_air002_test');
 assert.equal(u.search,'');assert.equal(u.hash,'');
 const {Pool}=createRequire(new URL('../website/package.json',import.meta.url))('pg');
 const pool=new Pool({connectionString:uri,max:4});
 const c=await pool.connect();
 try{
  const guard=(await c.query("SELECT inet_server_addr()='127.0.0.1'::inet AND current_database()='airlinerra_air002_test' AND to_regnamespace('airlinerra_game') IS NULL AND to_regnamespace('airlinerra') IS NULL AS safe")).rows[0];
  assert.equal(guard.safe,true,'A fresh, dedicated local test database is required');
  const bootstrap=(await read('bootstrap-air-001-local.sql')).replaceAll('airlinerra_air001_test','airlinerra_air002_test').replace(/^\\set[^\n]*\n/m,'');
  await c.query(bootstrap);
  await c.query("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF; END $$");
  await c.query(await read('review-air-001-private-auto-registration.sql'));
  await c.query('BEGIN');
  try{
   await c.query(await read('install-air-001-private-acquisition-pilot.sql'));
   await c.query(await read('review-air-002-private-credit-acquisition.sql'));
   // Reinstate the relevant actual-schema checks, omitted in the lightweight AIR-001 bootstrap.
   await c.query(`ALTER TABLE airlinerra_game.aircraft_acquisition_orders_v1 ADD CHECK(transaction_type IN('purchase','lease')), ADD CHECK(paid_upfront_usd>=100), ADD CHECK(recurring_monthly_usd>=0), ADD UNIQUE(aircraft_inventory_id);
   ALTER TABLE airlinerra_game.airline_aircraft_inventory ADD CHECK(ownership_type IN('owned','leased')), ADD CHECK(fleet_status IN('stored','in_service','maintenance','retired'));
   ALTER TABLE airlinerra_game.airline_ledger ADD CHECK(entry_kind IN('AIRCRAFT_PURCHASE','AIRCRAFT_LEASE','STARTING_CAPITAL','REVENUE','EXPENSE','ADJUSTMENT')),ADD CHECK(amount_usd<>0);
   ALTER TABLE airlinerra_game.airlines ADD CHECK(cash_usd>=0);`);
   await c.query("INSERT INTO airlinerra_game.private_factory_purchase_v1 VALUES($1,$2,now()+interval '1 hour')",[A,P]);
   await c.query("INSERT INTO airlinerra_game.private_factory_lease_v1 VALUES($1,$2,now()+interval '1 hour')",[A,P]);
   await c.query("INSERT INTO airlinerra_game.aircraft_acquisition_offers_v1 VALUES($1,1,1,'draft','AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2','lease',266000,133000,12,7)",[L]);
   await c.query("INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES($1,'ADJUSTMENT',$2)",[A,initial]);
   await c.query('COMMIT');
  }catch(e){await c.query('ROLLBACK');throw e;}
  await t.test('server calculator agrees with browser for all terms and cent edge cases',async()=>{
   for(const p of [93500103,1000000000,priceCents,99999999999999])for(const m of FACTORY_CREDIT_TERMS){
    const q=(await c.query('SELECT airlinerra_game.factory_credit_quote_v1($1,$2) AS q',[p,m])).rows[0].q;
    const {cashAfterOrderCents,affordableUpfront,...browser}=factoryCreditQuote({transactionType:'purchase',upfrontPriceUsd:(p/100).toFixed(2)},0,m);
    assert.deepEqual(q,browser);
   }
  });
  const base=await snapshot(c);
  await t.test('no authorization, wrong owner, expired access and unprivileged roles fail closed',async()=>{
   await c.query('BEGIN');
   try{
    await fails(c,()=>sql(c),/PRIVATE_FACTORY_CREDIT_NOT_AUTHORIZED/);
    await c.query("INSERT INTO airlinerra_game.private_factory_credit_v1 VALUES($1,$2,now()+interval '1 hour')",[A,P]);
    await fails(c,()=>sql(c,randomUUID()),/PRIVATE_FACTORY_CREDIT_NOT_AUTHORIZED/);
    await c.query("UPDATE airlinerra_game.private_factory_credit_v1 SET expires_at=now()-interval '1 second'");
    await fails(c,()=>sql(c),/PRIVATE_FACTORY_CREDIT_NOT_AUTHORIZED/);
    assert.deepEqual(await snapshot(c),base);
    for(const role of ['anon','authenticated','service_role']){
     const perms=(await c.query("SELECT has_function_privilege($1,'airlinerra_game.order_private_factory_credit_v1(uuid,uuid,uuid,uuid,integer,bigint)','EXECUTE') AS call,has_table_privilege($1,'airlinerra_game.private_factory_credit_contracts_v1','SELECT') AS read",[role])).rows[0];
     assert.deepEqual(perms,{call:false,read:false});
    }
   }finally{await c.query('ROLLBACK');}
  });
  await c.query("INSERT INTO airlinerra_game.private_factory_credit_v1 VALUES($1,$2,now()+interval '1 hour')",[A,P]);
  await t.test('invalid terms, stale price, wrong offer and inadequate funds roll back',async()=>{
   await c.query('BEGIN');
   try{
    await fails(c,()=>sql(c,P,O,randomUUID(),13),/INVALID_FACTORY_CREDIT_REQUEST/);
    await fails(c,()=>sql(c,P,O,randomUUID(),60,priceCents-1),/FACTORY_CREDIT_PRICE_CHANGED/);
    await fails(c,()=>sql(c,P,L),/NEW_AIRCRAFT_MODEL_NOT_ELIGIBLE/);
    assert.deepEqual(await snapshot(c),base);
    await c.query('UPDATE airlinerra_game.airlines SET cash_usd=$1 WHERE id=$2',[down-0.01,A]);
    const low=await snapshot(c);
    await fails(c,()=>sql(c),/INSUFFICIENT_AIRLINE_CASH/);
    assert.deepEqual(await snapshot(c),low);
   }finally{await c.query('ROLLBACK');}
  });
  await t.test('credit order, exact debit, debt, stock, registration, replay and delivery hold',async()=>{
   await c.query('BEGIN');
   try{
    const req=randomUUID(),r=await sql(c,P,O,req);
    assert.equal(r.transactionType,'credit');assert.equal(r.registration,'YU-AAC');assert.equal(r.paidUpfrontUsd,down);assert.equal(r.principalCents,priceCents-down*100);assert.equal(r.deliverySource,'stock');
    const actual=await snapshot(c);
    assert.equal(Number(actual.cash),initial-down);assert.equal(Number(actual.total),initial-down);
    for(const field of ['ledger','fleet','orders','reservations','credits'])assert.equal(actual[field],base[field]+1);
    assert.equal(actual.stock,base.stock-1);
    const loan=(await c.query('SELECT * FROM airlinerra_game.private_factory_credit_contracts_v1 WHERE order_id=$1',[r.orderId])).rows[0];
    assert.equal(loan.status,'awaiting_delivery');assert.equal(loan.first_due_at,null);assert.equal(loan.outstanding_cents,loan.principal_cents);assert.equal(loan.schedule.length,60);
    const order=(await c.query('SELECT * FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE order_id=$1',[r.orderId])).rows[0];
    assert.equal(order.transaction_type,'purchase');assert.notEqual(order.request_id,req);assert.equal(Number(order.paid_upfront_usd),down);
    const fleet=(await c.query('SELECT * FROM airlinerra_game.airline_aircraft_inventory WHERE id=$1',[r.aircraftInventoryId])).rows[0];
    assert.equal(fleet.ownership_type,'owned');assert.equal(fleet.fleet_status,'stored');
    const replay=await sql(c,P,O,req);
    assert.equal(replay.orderId,r.orderId);assert.equal(replay.replayed,true);assert.equal(replay.monthlyPaymentCents,r.monthlyPaymentCents);
    await fails(c,()=>sql(c,P,O,req,36),/ACQUISITION_IDEMPOTENCY_KEY_REUSED/);
    await c.query("UPDATE airlinerra_game.aircraft_acquisition_offers_v1 SET offer_status='retired' WHERE offer_id=$1",[O]);
    assert.equal((await sql(c,P,O,req)).orderId,r.orderId);
    await c.query("UPDATE airlinerra_game.aircraft_acquisition_offers_v1 SET offer_status='published' WHERE offer_id=$1",[O]);
    await fails(c,()=>sql(c),/PRIVATE_FACTORY_CREDIT_TEST_LIMIT_REACHED/);
    await fails(c,()=>c.query("UPDATE airlinerra_game.aircraft_acquisition_orders_v1 SET order_status='delivered_pending_inspection' WHERE order_id=$1",[r.orderId]),/PRIVATE_CREDIT_DELIVERY_TEST_HOLD/);
    await fails(c,()=>c.query("UPDATE airlinerra_game.airline_aircraft_inventory SET fleet_status='in_service' WHERE id=$1",[r.aircraftInventoryId]),/PRIVATE_CREDIT_FLEET_TEST_HOLD/);
    assert.deepEqual(await snapshot(c),actual);
   }finally{await c.query('ROLLBACK');}
   assert.deepEqual(await snapshot(c),base);
  });
  await t.test('failure after debit and inventory creation rolls back all writes',async()=>{
   await c.query('BEGIN');
   try{
    await c.query("ALTER TABLE airlinerra_game.factory_delivery_reservations_v1 ADD CHECK(false) NOT VALID");
    await fails(c,()=>sql(c),/check constraint/);
    assert.deepEqual(await snapshot(c),base);
   }finally{await c.query('ROLLBACK');}
  });
  await t.test('factory queue allocation with zero stock',async()=>{
   await c.query('BEGIN');
   try{
    await c.query('UPDATE airlinerra_game.factory_model_stock_v1 SET stocked_units=0');
    const r=await sql(c);
    assert.equal(r.deliverySource,'factory_queue');
    assert.equal((await snapshot(c)).stock,0);
    assert.equal((await c.query('SELECT scheduled_on_next_day FROM airlinerra_game.factory_manufacturer_capacity_v1')).rows[0].scheduled_on_next_day,1);
   }finally{await c.query('ROLLBACK');}
  });
  await t.test('cash and lease still use unchanged functions and same inventory/stock',async()=>{
   await c.query('BEGIN');
   try{
    const credit=await sql(c);
    const cash=(await c.query('SELECT airlinerra_game.order_new_factory_aircraft_auto_v3($1,$2,$3,$4) AS r',[P,A,O,randomUUID()])).rows[0].r;
    const lease=(await c.query('SELECT airlinerra_game.order_private_factory_lease_v1($1,$2,$3,$4) AS r',[P,A,L,randomUUID()])).rows[0].r;
    assert.equal(cash.transactionType,'purchase');assert.equal(Number(cash.paidUpfrontUsd),priceCents/100);assert.equal(lease.transactionType,'lease');assert.equal(Number(lease.paidUpfrontUsd),leasePrice);
    assert.equal(new Set([credit.registration,cash.registration,lease.registration]).size,3);
    const now=await snapshot(c);assert.equal(Number(now.cash),initial-down-priceCents/100-leasePrice);assert.equal(Number(now.total),Number(now.cash));assert.equal(now.credits,1);assert.equal(now.orders,3);assert.equal(now.stock,0);
    // Existing cash aircraft can change status; credit hold is not a blanket hold.
    await c.query("UPDATE airlinerra_game.airline_aircraft_inventory SET fleet_status='in_service' WHERE id=$1",[cash.aircraftInventoryId]);
    await c.query("UPDATE airlinerra_game.aircraft_acquisition_orders_v1 SET order_status='delivered_pending_inspection' WHERE order_id=$1",[cash.orderId]);
   }finally{await c.query('ROLLBACK');}
  });
  await t.test('local service validates request and passes server-derived identity; concurrent retry commits once',async()=>{
   const requestId=randomUUID(),payload={action:'acquire-credit',airlineId:A,offerId:O,requestId,months:60,expectedPriceCents:priceCents};
   const make=(body,token='synthetic-test-token-12345',origin='http://localhost:5188')=>new Request(origin+LOCAL_CREDIT_PATH,{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
   const verify=async token=>token==='synthetic-test-token-12345'?{user:{id:P}}:{error:true};
   const handler=createLocalFactoryCreditHandler({enabled:true,verifyUserToken:verify,database:pool});
   assert.equal((await createLocalFactoryCreditHandler({verifyUserToken:verify,database:pool})(make(payload))).status,403);
   assert.equal((await handler(make(payload,'invalid-token-123456'))).status,401);
   assert.equal((await handler(make({...payload,price:1}))).status,400);
   assert.equal((await handler(make(payload,undefined,'https://airlinerra.com'))).status,403);
   const [x,y]=await Promise.all([handler(make(payload)),handler(make(payload))]);
   assert.equal(x.status,200);assert.equal(y.status,200);
   const [r1,r2]=await Promise.all([x.json(),y.json()]);
   assert.equal(r1.orderId,r2.orderId);assert.notEqual(r1.replayed,r2.replayed);
   const after=await snapshot(c);assert.equal(Number(after.cash),initial-down);assert.equal(after.credits,1);assert.equal(after.ledger,base.ledger+1);assert.equal(after.stock,base.stock-1);
   assert.equal((await handler(make({...payload,requestId:randomUUID()}))).status,403);
  });
 }finally{c.release();await pool.end();}
});
