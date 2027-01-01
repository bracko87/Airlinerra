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
   // Exercise the same incremental upgrade as an existing one-contract pilot.
   const install=await read('install-air-001-private-acquisition-pilot.sql');
   const newGuard="(SELECT count(*) FROM airlinerra_game.private_factory_lease_contracts_v1 c WHERE c.airline_id=p_airline_id)>=2";
   const oldGuard="EXISTS(SELECT 1 FROM airlinerra_game.private_factory_lease_contracts_v1 c WHERE c.airline_id=p_airline_id)";
   assert.ok(install.includes(newGuard));
   await c.query(install.replace(newGuard,oldGuard));
   const upgrade=await read('extend-air-001-private-lease-pilot.sql');
   await c.query(upgrade);await c.query(upgrade); // idempotent

   await c.query(await read('review-air-002-private-credit-acquisition.sql'));
   // Test-only clock and signed-delivery-shaped evidence. Production writers stay untouched.
   await c.query(`CREATE TABLE airlinerra_game.credit_test_clock(t timestamptz);
    INSERT INTO airlinerra_game.credit_test_clock VALUES('2027-01-31 12:00+00');
    CREATE FUNCTION airlinerra_game.section9_verified_world_instant_v1() RETURNS timestamptz LANGUAGE sql AS $$SELECT t FROM airlinerra_game.credit_test_clock$$;
    CREATE TABLE airlinerra_game.section9_aircraft_delivery_position_v1(acquisition_order_id uuid,aircraft_inventory_id uuid PRIMARY KEY,airline_id uuid,world_id smallint,anchored_game_date date,recorded_at timestamptz,inspection_reviewed_at timestamptz);`);
   await c.query(await read('review-air-002-private-credit-billing.sql'));
   await c.query(await read('review-air-002-private-credit-payoff.sql'));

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
  await t.test('one existing lease allows a second; third rejected, replay safe, cash and credit unaffected',async()=>{
   await c.query('BEGIN');
   try{
    const lease=(requestId,player=P)=>c.query('SELECT airlinerra_game.order_private_factory_lease_v1($1,$2,$3,$4) AS r',[player,A,L,requestId]).then(x=>x.rows[0].r);
    const credit=await sql(c);
    const cash=(await c.query('SELECT airlinerra_game.order_new_factory_aircraft_auto_v3($1,$2,$3,$4) AS r',[P,A,O,randomUUID()])).rows[0].r;
    const r1=randomUUID(),r2=randomUUID();
    const one=await lease(r1),two=await lease(r2);
    assert.equal(new Set([credit.registration,cash.registration,one.registration,two.registration]).size,4);
    const count=async()=>Number((await c.query('SELECT count(*) AS n FROM airlinerra_game.private_factory_lease_contracts_v1 WHERE airline_id=$1',[A])).rows[0].n);
    assert.equal(await count(),2);
    const full=await snapshot(c);assert.equal(Number(full.cash),initial-down-priceCents/100-2*leasePrice);assert.equal(Number(full.total),Number(full.cash));
    assert.equal(full.orders,4);assert.equal(full.credits,1);
    await fails(c,()=>lease(randomUUID()),/PRIVATE_FACTORY_LEASE_TEST_LIMIT_REACHED/);
    await fails(c,()=>lease(randomUUID(),randomUUID()),/PRIVATE_FACTORY_LEASE_NOT_AUTHORIZED/);
    const replay=await lease(r2);assert.equal(replay.orderId,two.orderId);assert.equal(replay.replayed,true);
    assert.deepEqual(await snapshot(c),full);assert.equal(await count(),2);
   }finally{await c.query('ROLLBACK');}
  });
  const clock=async (date,client=c)=>client.query('UPDATE airlinerra_game.credit_test_clock SET t=$1',[date]);
  const post=async (id,month,client=c,airline=A)=>(await client.query('SELECT airlinerra_game.post_private_factory_credit_month_v1($1,$2,$3) r',[airline,id,month])).rows[0].r;
  const cycle=async (client=c)=>(await client.query('SELECT airlinerra_game.run_private_factory_credit_billing_v1(10) r')).rows[0].r;
  const contract=async id=>(await c.query('SELECT * FROM airlinerra_game.private_factory_credit_contracts_v1 WHERE order_id=$1',[id])).rows[0];
  const anchor=async r=>{
   // Explicitly simulate a committed signed delivery in this rolled-back fixture ONLY.
   // The production-shaped credit hold is immediately restored; the fleet stays stored.
   await c.query('ALTER TABLE airlinerra_game.aircraft_acquisition_orders_v1 DISABLE TRIGGER air002_private_credit_delivery_hold');
   await c.query("UPDATE airlinerra_game.aircraft_acquisition_orders_v1 SET order_status='delivered_pending_inspection',delivery_due_at='2027-01-31 08:00+00' WHERE order_id=$1",[r.orderId]);
   await c.query('ALTER TABLE airlinerra_game.aircraft_acquisition_orders_v1 ENABLE TRIGGER air002_private_credit_delivery_hold');
   await c.query("INSERT INTO airlinerra_game.section9_aircraft_delivery_position_v1 VALUES($1,$2,$3,1,'2027-01-31','2027-01-31 09:00+00','2027-01-31 10:00+00')",[r.orderId,r.aircraftInventoryId,A]);
  };
  await t.test('billing privileges, leap year and DST anniversaries, independent scheduler lock',async()=>{
   for(const role of ['anon','authenticated','service_role']){
    const perms=(await c.query("SELECT has_function_privilege($1,'airlinerra_game.post_private_factory_credit_month_v1(uuid,uuid,integer)','EXECUTE') AS call,has_function_privilege($1,'airlinerra_game.run_private_factory_credit_billing_v1(integer)','EXECUTE') AS worker,has_table_privilege($1,'airlinerra_game.private_factory_credit_payment_receipts_v1','SELECT') AS read",[role])).rows[0];
    assert.deepEqual(perms,{call:false,worker:false,read:false});
   }
   const dates=(await c.query("SELECT airlinerra_game.private_credit_due_at_v1('2028-01-31',1) leap,airlinerra_game.private_credit_due_at_v1('2028-01-31',2) march")).rows[0];
   assert.equal(dates.leap.toISOString(),'2028-02-28T23:00:00.000Z');assert.equal(dates.march.toISOString(),'2028-03-30T22:00:00.000Z');
   await c.query('BEGIN');
   try{
    await c.query('SELECT pg_advisory_xact_lock(583729,10045)');
    assert.equal((await cycle(pool)).status,'private_credit_billing_busy');
   }finally{await c.query('ROLLBACK');}
   assert.deepEqual(await snapshot(c),base);
  });
  await t.test('no billing without verified delivery; first month/date is anchored and not charged early',async()=>{
   await c.query('BEGIN');
   try{
    const r=await sql(c), before=await snapshot(c);
    assert.equal((await cycle()).results.length,0);
    assert.equal((await post(r.orderId,1)).status,'delivery_not_verified');
    assert.equal((await post(r.orderId,2)).status,'requires_next_month');
    await anchor(r);
    await c.query("UPDATE airlinerra_game.section9_aircraft_delivery_position_v1 SET inspection_reviewed_at=NULL");
    assert.equal((await post(r.orderId,1)).status,'delivery_not_verified');
    await c.query("UPDATE airlinerra_game.section9_aircraft_delivery_position_v1 SET inspection_reviewed_at='2027-02-01 10:00+00'");
    assert.equal((await post(r.orderId,1)).status,'delivery_not_verified');
    await c.query("UPDATE airlinerra_game.section9_aircraft_delivery_position_v1 SET inspection_reviewed_at='2027-01-31 10:00+00'");
    assert.equal((await cycle()).results[0].status,'not_due');
    const loan=await contract(r.orderId);
    assert.equal(loan.status,'active');assert.equal(loan.first_due_at.toISOString(),'2027-02-27T23:00:00.000Z');assert.equal(loan.paid_months,0);
    assert.deepEqual(await snapshot(c),before);
    await clock('2027-02-27 22:59:59+00');assert.equal((await cycle()).results.length,0);
    await clock('2027-02-27 23:00+00');
    const paid=(await cycle()).results[0];assert.equal(paid.status,'paid');assert.equal(paid.month,1);
    assert.equal(new Date(paid.nextDueAt).toISOString(),'2027-03-30T22:00:00.000Z');
    assert.equal((await post(r.orderId,1)).status,'already_paid');
    assert.equal((await cycle()).results.length,0);
    assert.equal((await contract(r.orderId)).paid_months,1);
    const after=await snapshot(c);assert.equal(Number(after.cash),Number(before.cash)-paid.paymentCents/100);assert.equal(Number(after.total),Number(after.cash));assert.equal(after.ledger,before.ledger+2);
    await fails(c,()=>c.query("UPDATE airlinerra_game.airline_aircraft_inventory SET fleet_status='in_service' WHERE id=$1",[r.aircraftInventoryId]),/PRIVATE_CREDIT_FLEET_TEST_HOLD/);
    const cashOrder=(await c.query('SELECT airlinerra_game.order_new_factory_aircraft_auto_v3($1,$2,$3,$4) r',[P,A,O,randomUUID()])).rows[0].r;
    const leaseOrder=(await c.query('SELECT airlinerra_game.order_private_factory_lease_v1($1,$2,$3,$4) r',[P,A,L,randomUUID()])).rows[0].r;
    assert.equal(cashOrder.transactionType,'purchase');assert.equal(leaseOrder.transactionType,'lease');
    const following=await snapshot(c);assert.equal(Number(following.cash),Number(following.total));assert.equal((await contract(r.orderId)).paid_months,1);
   }finally{await c.query('ROLLBACK');}
   assert.deepEqual(await snapshot(c),base);
  });
  await t.test('all five loan terms close exactly; no overcharge, principal or interest remainder',async()=>{
   for(const months of FACTORY_CREDIT_TERMS){
    await c.query('BEGIN');
    try{
     const r=await sql(c,P,O,randomUUID(),months),before=await snapshot(c);await anchor(r);
     const quote=factoryCreditQuote({transactionType:'purchase',upfrontPriceUsd:(priceCents/100).toFixed(2)},0,months);
     for(const installment of quote.schedule){
      // Independent anniversary check below; use the actual SQL due date to settle each term.
      const date=(await c.query("SELECT airlinerra_game.private_credit_due_at_v1('2027-01-31',$1) d",[installment.month])).rows[0].d;
      await clock(date);
      const paid=(await cycle()).results[0];
      assert.equal(paid.status,'paid');assert.equal(paid.paymentCents,installment.paymentCents);assert.equal(paid.balanceCents,installment.balanceCents);
     }
     const end=await contract(r.orderId);assert.equal(end.status,'paid_off');assert.equal(end.outstanding_cents,'0');assert.equal(end.paid_months,months);assert.equal(end.paid_interest_cents,String(quote.totalInterestCents));assert.equal(end.next_due_at,null);
     const balance=await snapshot(c);assert.equal(Math.round((Number(before.cash)-Number(balance.cash))*100),quote.totalRepaymentCents);assert.equal(Number(balance.total),Number(balance.cash));
     assert.equal((await cycle()).results.length,0);assert.equal((await post(r.orderId,months)).status,'already_paid');
     if(months<120)assert.equal((await post(r.orderId,months+1)).status,'contract_term_complete');
     assert.deepEqual(await snapshot(c),balance);
    }finally{await c.query('ROLLBACK');}
   }
  });
  await t.test('arrears retain principal, clear after funding, catch up one installment per cycle',async()=>{
   await c.query('BEGIN');
   try{
    const r=await sql(c,P,O,randomUUID(),12);await anchor(r);await clock('2027-04-01 12:00+00');
    const before=await snapshot(c);
    const cash=Number(before.cash);await c.query('UPDATE airlinerra_game.airlines SET cash_usd=0 WHERE id=$1',[A]);
    await c.query("INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES($1,'ADJUSTMENT',$2)",[A,-cash]);
    const low=await snapshot(c);
    assert.equal((await cycle()).results[0].status,'insufficient_cash');
    assert.equal((await contract(r.orderId)).status,'arrears');assert.equal((await contract(r.orderId)).paid_months,0);
    assert.deepEqual(await snapshot(c),low);
    assert.equal((await cycle()).results[0].status,'insufficient_cash');assert.deepEqual(await snapshot(c),low);
    await c.query('UPDATE airlinerra_game.airlines SET cash_usd=$1 WHERE id=$2',[cash,A]);
    await c.query("INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES($1,'ADJUSTMENT',$2)",[A,cash]);
    assert.equal((await cycle()).results[0].month,1);assert.equal((await contract(r.orderId)).status,'arrears');
    assert.equal((await cycle()).results[0].month,2);assert.equal((await contract(r.orderId)).status,'active');
    assert.equal((await cycle()).results.length,0);
   }finally{await c.query('ROLLBACK');}
  });
  await t.test('cash reconciliation, missing evidence, mutated dates and failed receipt write cannot charge',async()=>{
   await c.query('BEGIN');
   try{
    const r=await sql(c);await anchor(r);await clock('2027-02-28 12:00+00');await cycle();
    await clock('2027-04-01 12:00+00');
    await c.query('UPDATE airlinerra_game.airlines SET cash_usd=cash_usd+1 WHERE id=$1',[A]);const wrong=await snapshot(c);
    assert.equal((await cycle()).results[0].status,'cash_ledger_unreconciled');assert.deepEqual(await snapshot(c),wrong);
    await c.query('UPDATE airlinerra_game.airlines SET cash_usd=cash_usd-1 WHERE id=$1',[A]);
    await c.query("UPDATE airlinerra_game.section9_aircraft_delivery_position_v1 SET anchored_game_date='2027-02-01'");const before=await snapshot(c);
    await fails(c,()=>post(r.orderId,2),/CREDIT_DELIVERY_ANCHOR_CHANGED/);
    await c.query("UPDATE airlinerra_game.section9_aircraft_delivery_position_v1 SET anchored_game_date='2027-01-31'");
    await c.query("ALTER TABLE airlinerra_game.private_factory_credit_payment_receipts_v1 ADD CHECK(false) NOT VALID");
    await fails(c,()=>post(r.orderId,2),/check constraint/);
    assert.equal((await cycle()).results[0].status,'private_credit_billing_failed');assert.deepEqual(await snapshot(c),before);
    assert.equal((await contract(r.orderId)).paid_months,1);
    await clock(null);await fails(c,()=>cycle(),/UNVERIFIED_GAME_CLOCK/);
   }finally{await c.query('ROLLBACK');}
  });
  const payoffQuote=async (id,player=P)=>(await c.query('SELECT airlinerra_game.quote_private_factory_credit_payoff_v1($1,$2,$3) r',[player,A,id])).rows[0].r;
  const settle=async (id,quote,req=randomUUID(),client=c)=>(await client.query('SELECT airlinerra_game.settle_private_factory_credit_v1($1,$2,$3,$4,$5,$6) r',[P,A,id,req,quote.paymentCents,quote.paidMonths])).rows[0].r;
  await t.test('early payoff after delivery before first installment waives all future interest',async()=>{
   await c.query('BEGIN');
   try{
    const r=await sql(c);assert.equal((await payoffQuote(r.orderId)).status,'delivery_not_verified');
    await anchor(r);await cycle();const before=await snapshot(c);const q=await payoffQuote(r.orderId);
    assert.equal(q.status,'quoted');assert.equal(q.interestCents,0);assert.equal(q.paymentCents,priceCents-down*100);assert.ok(q.interestSavedCents>0);
    await fails(c,()=>payoffQuote(r.orderId,randomUUID()),/PRIVATE_FACTORY_CREDIT_NOT_AUTHORIZED/);
    const req=randomUUID();const result=await settle(r.orderId,q,req);assert.equal(result.status,'settled');
    const after=await snapshot(c);assert.equal(Math.round((Number(before.cash)-Number(after.cash))*100),q.paymentCents);assert.equal(Number(after.cash),Number(after.total));assert.equal(after.ledger,before.ledger+1);
    assert.equal((await contract(r.orderId)).status,'paid_off_early');assert.equal((await contract(r.orderId)).outstanding_cents,'0');
    assert.equal((await settle(r.orderId,q,req)).replayed,true);assert.equal((await settle(r.orderId,q)).status,'already_settled');
    await clock('2028-01-31 12:00+00');assert.equal((await cycle()).results.length,0);assert.equal((await post(r.orderId,1)).status,'contract_term_complete');assert.deepEqual(await snapshot(c),after);
   }finally{await c.query('ROLLBACK');}
  });
  await t.test('payoff after arrears charges only unpaid due interest and rejects changed quote or insufficient cash',async()=>{
   await c.query('BEGIN');
   try{
    const r=await sql(c,P,O,randomUUID(),12);await anchor(r);await cycle();
    const old=await payoffQuote(r.orderId);await clock('2027-04-01 12:00+00');
    assert.equal((await settle(r.orderId,old)).status,'quote_changed');
    await cycle();const q=await payoffQuote(r.orderId);const qPlan=factoryCreditQuote({transactionType:'purchase',upfrontPriceUsd:(priceCents/100).toFixed(2)},0,12);
    assert.equal(q.paidMonths,1);assert.equal(q.principalCents,qPlan.schedule[0].balanceCents);assert.equal(q.interestCents,qPlan.schedule[1].interestCents);
    const before=await snapshot(c);const cash=Number(before.cash);
    await c.query('UPDATE airlinerra_game.airlines SET cash_usd=0 WHERE id=$1',[A]);await c.query("INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES($1,'ADJUSTMENT',$2)",[A,-cash]);
    const low=await snapshot(c);assert.equal((await settle(r.orderId,q)).status,'insufficient_cash');assert.deepEqual(await snapshot(c),low);
    await c.query('UPDATE airlinerra_game.airlines SET cash_usd=$1 WHERE id=$2',[cash,A]);await c.query("INSERT INTO airlinerra_game.airline_ledger(airline_id,entry_kind,amount_usd) VALUES($1,'ADJUSTMENT',$2)",[A,cash]);
    const funded=await snapshot(c);await c.query("ALTER TABLE airlinerra_game.private_factory_credit_payoff_receipts_v1 ADD CONSTRAINT fixture_payoff_failure CHECK(false) NOT VALID");
    await fails(c,()=>settle(r.orderId,q),/check constraint/);assert.deepEqual(await snapshot(c),funded);
    await c.query("ALTER TABLE airlinerra_game.private_factory_credit_payoff_receipts_v1 DROP CONSTRAINT fixture_payoff_failure");
    assert.equal((await settle(r.orderId,q)).status,'settled');assert.equal((await post(r.orderId,1)).status,'already_paid');assert.equal((await post(r.orderId,2)).status,'contract_term_complete');
    const paid=await snapshot(c);assert.equal(Math.round((Number(funded.cash)-Number(paid.cash))*100),q.paymentCents);assert.equal(Number(paid.cash),Number(paid.total));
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
   await c.query('BEGIN');
   try{await anchor(r1);await clock('2027-02-28 12:00+00');await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}

   const [pay1,pay2]=await Promise.all([post(r1.orderId,1,pool),post(r1.orderId,1,pool)]);
   assert.deepEqual([pay1.status,pay2.status].sort(),['already_paid','paid']);
   assert.equal((await contract(r1.orderId)).paid_months,1);
   const billed=await snapshot(c);const paid=[pay1,pay2].find(x=>x.status==='paid');
   assert.equal(Math.round((Number(after.cash)-Number(billed.cash))*100),paid.paymentCents);
   assert.equal(Number(billed.total),Number(billed.cash));
   assert.equal((await cycle()).results.length,0);

  });
 }finally{c.release();await pool.end();}
});
