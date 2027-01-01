/** Dedicated private browser review; never included in the normal website build. */
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createLocalFactoryCreditHandler,LOCAL_CREDIT_PATH} from '../../server/private-factory-credit-service.mjs';
import {initializeReview,AIRLINE,PLAYER,OFFER,LEASE} from './air002-review/fixture.mjs';
const uri=process.env.AIRLINERRA_AIR002_TEST_DATABASE_URL;
if(!uri)throw Error('Set AIRLINERRA_AIR002_TEST_DATABASE_URL for a fresh local airlinerra_air002_test database.');
const u=new URL(uri);
if(u.protocol!=='postgresql:'||u.hostname!=='127.0.0.1'||u.pathname!=='/airlinerra_air002_test'||u.search||u.hash)throw Error('Only dedicated loopback PostgreSQL is allowed.');
const {Pool}=createRequire(import.meta.url)('pg'),pool=new Pool({connectionString:uri,max:4});
const workspaceMode=process.argv.includes('--workspace');
const origin=workspaceMode?'http://localhost:5188':'http://127.0.0.1:5189',token=randomBytes(32).toString('hex');
const c=await pool.connect();try{await initializeReview(c);}finally{c.release();}
const credit=createLocalFactoryCreditHandler({enabled:true,database:pool,verifyUserToken:async value=>value===token?{user:{id:PLAYER}}:{error:true}});
const files={'/':['./air002-review/index.html','text/html; charset=utf-8'],'/review.mjs':['./air002-review/review.mjs','text/javascript; charset=utf-8'],'/review.css':['./air002-review/review.css','text/css; charset=utf-8'],'/factory-credit-calculator.mjs':['../factory-credit-calculator.mjs','text/javascript; charset=utf-8']};
const json=(res,status,value)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
const validId=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
async function body(req){let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>1024)throw Error('Request too large');}return JSON.parse(raw);}
async function control(x){
 if(!x||typeof x!=='object')throw Error('Invalid request');
 if(x.action==='cash'||x.action==='lease'){
  if(!validId(x.requestId))throw Error('Invalid request ID');
  const sql=x.action==='cash'?'order_new_factory_aircraft_auto_v3':'order_private_factory_lease_v1';
  return (await pool.query('SELECT airlinerra_game.'+sql+'($1,$2,$3,$4) r',[PLAYER,AIRLINE,x.action==='cash'?OFFER:LEASE,x.requestId])).rows[0].r;
 }
 const client=await pool.connect();try{
  await client.query('BEGIN');
  // Simulated fixture delivery only. The credit fleet hold stays enabled.
  if(x.action==='verify-test-delivery'){
   const r=(await client.query("SELECT c.order_id,c.aircraft_inventory_id,o.delivery_due_at FROM airlinerra_game.private_factory_credit_contracts_v1 c JOIN airlinerra_game.aircraft_acquisition_orders_v1 o USING(order_id) WHERE c.status='awaiting_delivery' AND c.airline_id=$1 FOR UPDATE OF c",[AIRLINE])).rows[0];
   if(!r)throw Error('No awaiting-delivery credit contract');
   await client.query("UPDATE airlinerra_game.credit_test_clock SET t=greatest(t,(SELECT delivery_due_at FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE order_id=$1))",[r.order_id]);
   await client.query('ALTER TABLE airlinerra_game.aircraft_acquisition_orders_v1 DISABLE TRIGGER air002_private_credit_delivery_hold');
   await client.query("UPDATE airlinerra_game.aircraft_acquisition_orders_v1 SET order_status='delivered_pending_inspection' WHERE order_id=$1",[r.order_id]);
   await client.query('ALTER TABLE airlinerra_game.aircraft_acquisition_orders_v1 ENABLE TRIGGER air002_private_credit_delivery_hold');
   await client.query("INSERT INTO airlinerra_game.section9_aircraft_delivery_position_v1 SELECT $1,$2,$3,1,(t AT TIME ZONE 'Europe/Berlin')::date,t,t FROM airlinerra_game.credit_test_clock",[r.order_id,r.aircraft_inventory_id,AIRLINE]);
  }else if(x.action==='next-due'){
   const r=await client.query("UPDATE airlinerra_game.credit_test_clock SET t=greatest(t,c.next_due_at) FROM airlinerra_game.private_factory_credit_contracts_v1 c WHERE c.airline_id=$1 AND c.status IN('active','arrears') AND c.next_due_at IS NOT NULL",[AIRLINE]);if(r.rowCount!==1)throw Error('No unpaid installment');
  }else if(x.action!=='billing-cycle')throw Error('Unknown action');
  const result=(await client.query('SELECT airlinerra_game.run_private_factory_credit_billing_v1(10) r')).rows[0].r;
  await client.query('COMMIT');return result;
 }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}
const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'");
 if(req.headers.host!==new URL(origin).host)return json(res,403,{error:'Localhost only'});
 const path=new URL(req.url,origin).pathname;
 try{
  if(workspaceMode&&req.method==='GET'&&path==='/'){
   res.setHeader('Set-Cookie','air002_review='+token+'; HttpOnly; SameSite=Strict; Path=/');
   res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(await readFile(new URL('./air002-review/workspace.html',import.meta.url)));
  }
  if(workspaceMode&&req.method==='GET'&&path==='/workspace-review.mjs'){
   res.setHeader('Content-Type','text/javascript; charset=utf-8');return res.end(await readFile(new URL('./air002-review/workspace.mjs',import.meta.url)));
  }
  if(workspaceMode&&req.method==='GET'&&/^\/[a-z0-9-]+\.mjs$/.test(path)&&path!=='/review.mjs'){
   res.setHeader('Content-Type','text/javascript; charset=utf-8');return res.end(await readFile(new URL('..'+path,import.meta.url)));
  }
  if(req.method==='GET'&&files[path]){
   if(path==='/')res.setHeader('Set-Cookie','air002_review='+token+'; HttpOnly; SameSite=Strict; Path=/');
   const [file,type]=files[path];res.setHeader('Content-Type',type);return res.end(await readFile(new URL(file,import.meta.url)));
  }
  const cookieOK=(req.headers.cookie||'').split(';').map(x=>x.trim()).includes('air002_review='+token);
  const bearerOK=workspaceMode&&req.headers.authorization==='Bearer '+token;
  if(!cookieOK&&!bearerOK)return json(res,401,{error:'Open review page first'});
  if(workspaceMode&&req.method==='GET'&&path==='/api/workspace-session'&&cookieOK)return json(res,200,{token,airlineId:AIRLINE});
  if(workspaceMode&&req.method==='POST'&&path==='/api/v1/player/fleet-acquisition'&&bearerOK&&req.headers.origin===origin&&req.headers['content-type']==='application/json'){
   const x=await body(req);if(x.airlineId!==AIRLINE)return json(res,403,{error:'Test airline only'});
   if(x.action==='lease-availability')return json(res,200,{available:true,airlineId:AIRLINE});
   if(x.action==='list'){
    const a=(await pool.query('SELECT cash_usd::text AS "cashUsd" FROM airlinerra_game.airlines WHERE id=$1',[AIRLINE])).rows[0];
    const fleet=(await pool.query('SELECT id,registration,ownership_type AS "ownershipType",fleet_status AS "fleetStatus" FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=$1 ORDER BY registration',[AIRLINE])).rows.map(i=>({...i,manufacturer:'ATR',family:'ATR 42',model:'ATR 42-600',configuration:'Passenger',useType:'passenger',configurationId:1,passengerSeats:48}));
    const offers=(await pool.query('SELECT offer_id AS "offerId",offer_status AS "offerStatus",transaction_type AS "transactionType",upfront_price_usd::text AS "upfrontPriceUsd",recurring_monthly_usd::text AS "recurringMonthlyUsd",contract_months AS "contractMonths" FROM airlinerra_game.aircraft_acquisition_offers_v1 WHERE world_id=1 ORDER BY transaction_type')).rows.map(o=>({...o,manufacturer:'ATR',family:'ATR 42',model:'ATR 42-600',configuration:'Passenger',configurationId:1,configurationReviewStatus:'verified',useType:'passenger',stockUnits:1}));
    const loan=(await pool.query('SELECT order_id AS "orderId",status,outstanding_cents AS "outstandingCents",paid_months AS "paidMonths",months FROM airlinerra_game.private_factory_credit_contracts_v1 WHERE airline_id=$1',[AIRLINE])).rows[0]||null;
    return json(res,200,{airlineId:AIRLINE,...a,fleet,offers,creditAvailable:loan===null,creditReview:true,creditLoan:loan});
   }
   if((x.action==='acquire-auto'&&x.offerId===OFFER)||(x.action==='acquire-lease'&&x.offerId===LEASE))return json(res,200,await control({action:x.action==='acquire-auto'?'cash':'lease',requestId:x.requestId}));
   return json(res,403,{error:'Unsupported isolated fleet operation'});
  }
  if(req.method==='GET'&&path==='/api/review-state'){
   const state=(await pool.query(`SELECT a.id AS "airlineId",a.cash_usd::text AS "cashUsd",t.t AS "gameNow",o.offer_id AS "offerId",o.upfront_price_usd::text AS "priceUsd",
   (SELECT stocked_units FROM airlinerra_game.factory_model_stock_v1 WHERE configuration_id=1 AND world_id=1) AS stock,
   (SELECT coalesce(jsonb_agg(jsonb_build_object('registration',i.registration,'ownership',i.ownership_type,'status',i.fleet_status) ORDER BY i.registration),'[]') FROM airlinerra_game.airline_aircraft_inventory i WHERE i.airline_id=a.id) AS fleet,
   (SELECT to_jsonb(c)-'schedule'-'player_id'-'request_id' FROM airlinerra_game.private_factory_credit_contracts_v1 c WHERE c.airline_id=a.id) AS loan,
   (SELECT coalesce(jsonb_agg(jsonb_build_object('month',x.month_number,'paymentCents',x.payment_cents,'interestCents',x.interest_cents,'principalCents',x.principal_cents) ORDER BY x.month_number),'[]') FROM airlinerra_game.private_factory_credit_payment_receipts_v1 x WHERE x.airline_id=a.id) AS payments
   FROM airlinerra_game.airlines a CROSS JOIN airlinerra_game.credit_test_clock t CROSS JOIN airlinerra_game.aircraft_acquisition_offers_v1 o WHERE a.id=$1 AND o.offer_id=$2`,[AIRLINE,OFFER])).rows[0];
   return json(res,200,state);
  }
  if(req.method!=='POST'||req.headers.origin!==origin||req.headers['content-type']!=='application/json')return json(res,403,{error:'Invalid review origin or request'});
  if(path===LOCAL_CREDIT_PATH){
   const x=await body(req);const r=await credit(new Request(origin+path,{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(x)}));
   return json(res,r.status,await r.json());
  }
  if(path==='/api/review-control')return json(res,200,await control(await body(req)));
  return json(res,404,{error:'Not found'});
 }catch(e){return json(res,409,{error:typeof e.message==='string'?e.message.slice(0,200):'Review request refused'});}
});
server.listen(Number(new URL(origin).port),'127.0.0.1',()=>console.log('AIR-002 private PostgreSQL browser review: '+origin));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>pool.end().then(()=>process.exit(0))));
