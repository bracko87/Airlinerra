import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {
 createFleetAcquisitionHandler,validateFleetAcquisitionRequest,
 FLEET_SQL,FLEET_ACQUISITION_API_ROUTE
} from '../server/fleet-acquisition-service.mjs';
import {createFleetAcquisitionClient} from '../website/fleet-acquisition-client.mjs';
import {createProductionGameApi,FLEET_EDGE_URL,FLEET_ROUTE} from '../server/production-game-api.mjs';

const user='11111111-1111-4111-8111-111111111111';
const airline='22222222-2222-4222-8222-222222222222';
const offer='33333333-3333-4333-8333-333333333333';
const requestId='44444444-4444-4444-8444-444444444444';
const aircraft='55555555-5555-4555-8555-555555555555';
const TOKEN='v'.repeat(48);
const base={action:'acquire',airlineId:airline,offerId:offer,
 registration:'D-ABCD',requestId};
const request=(body,headers={})=>new Request(
 'https://hwllkabgzaynalahvkpz.supabase.co/functions/v1/airlinerra-fleet-acquisition',{
 method:'POST',headers:{
  origin:'https://airlinerra.com','x-airlinerra-route':FLEET_ACQUISITION_API_ROUTE,
  authorization:'Bearer '+TOKEN,'content-type':'application/json',...headers
 },body:JSON.stringify(body)
});
function setup(query,verify=async()=>({user:{id:user},error:null})){
 const statements=[];let releases=0;
 const database={connect:async()=>({
  query:async(sql,args)=>{statements.push({sql,args});return query(sql,args)},
  release(){releases++}
 })};
 return {handler:createFleetAcquisitionHandler({verifyUserToken:verify,database}),
  statements,releases:()=>releases};
}
const receipt={orderId:requestId,aircraftInventoryId:aircraft,
 registration:'D-ABCD',transactionType:'purchase',paidUpfrontUsd:'250000.00',
 remainingCashUsd:'4750000.00',deliveryStatus:'awaiting_delivery',
 fleetStatus:'stored',canScheduleFlight:false,canActivateFlight:false};

test('only server-approved published factory purchases can enable ordering',async()=>{
 const page=await readFile(new URL('../website/airline-workspace.mjs',import.meta.url),'utf8');
 assert.match(page,/offer\?\.offerStatus==='published'/);
 assert.match(page,/offer\.transactionType==='purchase'/);
 assert.match(page,/offer\.configurationReviewStatus==='verified'/);
 assert.match(page,/payment==='cash'&&isReleasedFactoryOffer\(offer\)/);
 assert.match(page,/privateFactoryCreditAvailable\(\)&&isReleasedFactoryOffer\(offer\)&&quote\?\.affordableUpfront===true/);
 assert.match(page,/marketSnapshot\?\.creditAvailable===true/);
 assert.match(page,/Catalog preview only/);
});
test('fleet request validator accepts exact payloads; rejects spoofed identities and client-supplied prices',()=>{
 assert.equal(validateFleetAcquisitionRequest(base),true);
 assert.equal(validateFleetAcquisitionRequest({action:'list',airlineId:airline}),true);
 assert.equal(validateFleetAcquisitionRequest({...base,priceUsd:0}),false);
 assert.equal(validateFleetAcquisitionRequest({...base,playerId:user}),false);
 assert.equal(validateFleetAcquisitionRequest({...base,requestId:'not-a-uuid'}),false);
 assert.equal(validateFleetAcquisitionRequest({...base,registration:'X!'}),false);
 assert.equal(validateFleetAcquisitionRequest({...base,offerId:'aircraft-catalog:3'}),false);
 assert.equal(validateFleetAcquisitionRequest({...base,action:'deliver'}),false);
 assert.equal(validateFleetAcquisitionRequest({...base,action:'activate'}),false);
});
test('only valid owner-scoped nickname changes are accepted',async()=>{
 const rename={action:'update-nickname',airlineId:airline,aircraftInventoryId:aircraft,nickname:'Cloud Rider'};
 assert.equal(validateFleetAcquisitionRequest(rename),true);
 assert.equal(validateFleetAcquisitionRequest({...rename,nickname:''}),true);
 assert.equal(validateFleetAcquisitionRequest({...rename,nickname:'X'.repeat(41)}),false);
 assert.equal(validateFleetAcquisitionRequest({...rename,nickname:'Bad\nName'}),false);
 assert.equal(validateFleetAcquisitionRequest({...rename,playerId:user}),false);
 const queryCalls=[];
 const owned=setup((sql,args)=>{
  queryCalls.push({sql,args});
  if(sql===FLEET_SQL.owner)return {rowCount:1,rows:[{id:airline}]};
  if(sql===FLEET_SQL.nickname)return {rowCount:1,rows:[{id:aircraft,nickname:'Cloud Rider'}]};
  throw Error('Unexpected nickname query');
 });
 const response=await owned.handler(request(rename));
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{id:aircraft,nickname:'Cloud Rider'});
 assert.deepEqual(queryCalls[1].args,[airline,aircraft,'Cloud Rider']);
 const denied=setup((sql)=>{
  if(sql===FLEET_SQL.owner)return {rowCount:0,rows:[]};
  throw Error('Foreign nickname write must not execute');
 });
 assert.equal((await denied.handler(request(rename))).status,403);
});
test('maintenance preview is a read-only owner-verified six-check profile with type-specific MROs',async()=>{
 const body={action:'maintenance-preview',airlineId:airline,aircraftInventoryId:aircraft};
 assert.equal(validateFleetAcquisitionRequest(body),true);
 for(const extra of [{priceUsd:0},{approved:true},{targetAirportKey:'OURAIRPORTS:1'},
  {conditionPct:100},{aircraftInventoryId:'invalid'}])
  assert.equal(validateFleetAcquisitionRequest({...body,...extra}),false);
 const checks=['daily','weekly','a','b','c','d'].map(checkCode=>({
  checkCode,durationHours:checkCode==='a'?6:1,groupName:'Small narrowbody',
  manufactureYear:null,conditionPct:null,lastCompletedUtc:null
 }));
 const site={checkCode:'c',airportKey:'OURAIRPORTS:26887',
  airportCode:'WSSS',airportName:'Singapore Changi Airport',provider:'SIA Engineering'};
 const scoped=setup((sql,args)=>{
  if(sql===FLEET_SQL.owner)return {rowCount:1,rows:[{id:airline}]};
  if(sql===FLEET_SQL.maintenance){
   assert.deepEqual(args,[airline,aircraft]);return {rowCount:6,rows:checks};
  }
  if(sql===FLEET_SQL.maintenanceSites){
   assert.deepEqual(args,[airline,aircraft]);return {rowCount:1,rows:[site]};
  }
  throw Error('Unapproved maintenance SQL');
 });
 const response=await scoped.handler(request(body));
 assert.equal(response.status,200);
 const payload=await response.json();
 assert.equal(payload.previewOnly,true);
 assert.equal(payload.canScheduleMaintenance,false);
 assert.equal(payload.canBookFerryFlight,false);
 assert.equal(payload.checks.length,6);
 assert.equal(payload.maintenanceSites[0].airportCode,'WSSS');
 const foreign=setup(sql=>{
  if(sql===FLEET_SQL.owner)return {rowCount:0,rows:[]};
  throw Error('Foreign airframe maintenance read must be blocked');
 });
 assert.equal((await foreign.handler(request(body))).status,403);
});
test('used-aircraft market enforces validated read paging and bid identity',async()=>{
 const read={action:'list-used',airlineId:airline,page:0,filterMode:'all',search:'Airbus'};
 const bid={action:'bid-used',airlineId:airline,listingId:offer,
  bidUsd:'22000000.00',registration:'D-AUCT',requestId};
 assert.equal(validateFleetAcquisitionRequest(read),true);
 assert.equal(validateFleetAcquisitionRequest({...read,page:-1}),false);
 assert.equal(validateFleetAcquisitionRequest({...read,page:1001}),false);
 assert.equal(validateFleetAcquisitionRequest({...read,filterMode:'extra'}),false);
 assert.equal(validateFleetAcquisitionRequest({...read,search:'X'.repeat(61)}),false);
 assert.equal(validateFleetAcquisitionRequest(bid),true);
 assert.equal(validateFleetAcquisitionRequest({...bid,bidUsd:'-500'}),false);
 assert.equal(validateFleetAcquisitionRequest({...bid,bidUsd:'1e7'}),false);
 assert.equal(validateFleetAcquisitionRequest({...bid,bidUsd:'220.000'}),false);
 assert.equal(validateFleetAcquisitionRequest({...bid,cashUsd:0}),false);
 let readCount=0;
 const api=setup((sql,args)=>{
  if(sql===FLEET_SQL.owner)return {rowCount:1,rows:[{id:airline}]};
  if(sql===FLEET_SQL.marketState)return {rowCount:1,rows:[{
   worldState:'planned',marketOpen:false,leaseEnabled:false,serverNowUtc:'2026-11-10T14:00:00Z'
  }]};
  if(sql===FLEET_SQL.usedLots){readCount++;assert.deepEqual(args,[airline,'all','Airbus',0,'','','','']);
   return {rowCount:1,rows:[{listingId:offer,offeringType:'purchase',openingBidUsd:'22000000'}]};}
  if(sql===FLEET_SQL.usedCount){assert.deepEqual(args,['all','Airbus','','','','']);return {rowCount:1,rows:[{total:1}]};}
  if(sql===FLEET_SQL.usedCatalog)return {rowCount:1,rows:[{manufacturer:'Airbus',family:'A320',model:'A319neo',configuration:'PASSENGER-BASE'}]};
  throw Error('unexpected query');
 });
 const response=await api.handler(request(read));
 assert.equal(response.status,200);
 const result=await response.json();
 assert.equal(result.total,1);
 assert.equal(result.marketOpen,false);
 assert.equal(result.offers.length,1);
 assert.equal(result.catalog[0].manufacturer,'Airbus');
 assert.equal(readCount,1);
 const foreign=setup(sql=>{
  if(sql===FLEET_SQL.owner)return {rowCount:0,rows:[]};
  throw Error('Foreign market must not be queried');
 });
 assert.equal((await foreign.handler(request(read))).status,403);
 const submit=setup((sql,args)=>{
  if(sql===FLEET_SQL.usedBid){
   assert.deepEqual(args,[user,airline,offer,'22000000.00','D-AUCT',requestId]);
   return {rowCount:1,rows:[{result:{status:'bid_accepted',
    listingId:offer,bidId:requestId,deadlineUtc:'2026-11-10T14:15:00Z'}}]};
  }
  throw Error('Only the trusted server auction function can execute');
 });
 const receipt=await submit.handler(request(bid));
 assert.equal(receipt.status,200);
 assert.equal((await receipt.json()).status,'bid_accepted');
});
test('market selectors are owner-verified and all financing drafts fail closed',async()=>{
 const filter={action:'list-used',airlineId:airline,page:0,filterMode:'purchase',
  search:'',manufacturer:'Boeing',family:'737',model:'737 MAX 8',configuration:'PASSENGER-BASE'};
 assert.equal(validateFleetAcquisitionRequest(filter),true);
 for(const invalid of [{manufacturer:'X'.repeat(101)},{family:'Bad\nFamily'},
  {configuration:5},{extraField:'ignore'}])
   assert.equal(validateFleetAcquisitionRequest({...filter,...invalid}),false);
 const app=await readFile(new URL('../website/airline-workspace.mjs',import.meta.url),'utf8');
 for(const id of ['new-maker','new-family','new-model','new-configuration','new-payment',
   'used-maker','used-family','used-model','used-configuration','used-market-payment'])
  assert.ok(app.includes('id=\\"'+id+'\\"')||app.includes('id="'+id+'"'),id);
 assert.match(app,/payment==='cash'&&isReleasedFactoryOffer\(offer\)/);
 assert.match(app,/usedMarketChoice.payment==='cash'/);
 assert.match(app,/currentFactoryOffer/);
 assert.match(app,/sellerName/);
 assert.match(app,/estimatedDeliveryUtc/);
});
test('auth, same-origin route, and safe payload validation run before opening a database connection',async()=>{
 let used=false;
 const {handler}=setup(()=>{used=true;throw Error('Unexpected query')},
  async()=>({user:{id:user},error:null}));
 assert.equal((await handler(request(base,{authorization:''}))).status,401);
 assert.equal((await handler(request(base,{origin:'https://evil.example'}))).status,403);
 assert.equal((await handler(request({...base,priceUsd:1}))).status,400);
 assert.equal((await handler(request({action:'activate',airlineId:airline}))).status,400);
 assert.equal(used,false);
});
test('fleet Edge accepts Supabase-internal URL rewrites, while origin, route and user ownership stay enforced',async()=>{
 const {handler}=setup((sql,args)=>{
  if(sql===FLEET_SQL.owner)return {rowCount:1,rows:[{id:airline,cashUsd:'5000000.00'}]};
  if(sql===FLEET_SQL.offers)return {rowCount:0,rows:[]};
  if(sql===FLEET_SQL.fleet)return {rowCount:1,rows:[{
   id:aircraft,registration:'YU-PAN01',ownershipType:'owned',fleetStatus:'in_service'
  }]};
  throw Error('Unexpected read');
 });
 const makeInternal=(headers={})=>new Request('http://internal-edge-runtime/airlinerra-fleet-acquisition',{
  method:'POST',headers:{
   origin:'https://airlinerra.com',
   'x-airlinerra-route':FLEET_ACQUISITION_API_ROUTE,
   authorization:'Bearer '+TOKEN,'content-type':'application/json',...headers
  },body:JSON.stringify({action:'list',airlineId:airline})
 });
 const ok=await handler(makeInternal());
 assert.equal(ok.status,200);
 assert.equal((await ok.json()).fleet[0].registration,'YU-PAN01');
 const wrongRoute=makeInternal({'x-airlinerra-route':'/api/v1/player/overview'});
 assert.equal((await handler(wrongRoute)).status,403);
 const wrongOrigin=makeInternal({origin:'https://attacker.example'});
 assert.equal((await handler(wrongOrigin)).status,403);
 const other=setup((sql,args)=>{
  if(sql===FLEET_SQL.owner)return {rowCount:0,rows:[]};
  throw Error('No foreign fleet access');
 });
 assert.equal((await other.handler(makeInternal())).status,403);
});
test('list is scoped to verified airline owner and returns only approved offers and real inventory',async()=>{
 const {handler,statements,releases}=setup((sql,args)=>{
  if(sql===FLEET_SQL.owner){
   assert.deepEqual(args,[airline,user]);
   return {rowCount:1,rows:[{id:airline,cashUsd:'5000000.00'}]};
  }
  if(sql===FLEET_SQL.offers)return {rowCount:1,rows:[{
   offerId:offer,configurationId:3,transactionType:'purchase',
   upfrontPriceUsd:'250000.00',model:'A320-200'}]};
  if(sql===FLEET_SQL.fleet){
   assert.deepEqual(args,[airline]);
   return {rowCount:1,rows:[{id:aircraft,registration:'D-ABCD',
    fleetStatus:'stored',ownershipType:'owned',deliveryStatus:'awaiting_delivery'}]};
  }
  throw Error('Unexpected SQL');
 });
 const response=await handler(request({action:'list',airlineId:airline}));
 const payload=await response.json();
 assert.equal(response.status,200);
 assert.equal(payload.liveFlightActivation,false);
 assert.equal(payload.offers.length,1);
 assert.equal(payload.fleet[0].fleetStatus,'stored');
 assert.equal(payload.cashUsd,'5000000.00');
 assert.equal(statements.length,3);
 assert.equal(releases(),1);
});
test('foreign account cannot even list market data',async()=>{
 const {handler,statements}=setup(sql=>{
  assert.equal(sql,FLEET_SQL.owner);return {rowCount:0,rows:[]};
 });
 assert.equal((await handler(request({action:'list',airlineId:airline}))).status,403);
 assert.equal(statements.length,1);
});
test('acquire injects fresh server identity; browser never supplies a price or fleet status',async()=>{
 const {handler,statements}=setup((sql,args)=>{
  assert.equal(sql,FLEET_SQL.acquire);
  assert.deepEqual(args,[user,airline,offer,'D-ABCD',requestId]);
  return {rowCount:1,rows:[{result:receipt}]};
 });
 const result=await handler(request({...base,registration:'d-abcd'}));
 assert.equal(result.status,200);
 assert.deepEqual(await result.json(),receipt);
 assert.equal(statements.length,1);
});
test('insufficient cash or retired offers return conflicts; no purchase can activate flights',async()=>{
 for(const code of ['INSUFFICIENT_AIRLINE_CASH','AIRCRAFT_OFFER_NOT_AVAILABLE',
  'ACQUISITION_IDEMPOTENCY_KEY_REUSED']){
  const {handler}=setup(()=>{throw Object.assign(Error(code),{code:'P0001'});});
  const res=await handler(request(base));
  assert.equal(res.status,409);
  assert.equal((await res.json()).reason,code);
 }
 assert.equal(validateFleetAcquisitionRequest({...base,action:'activate'}),false);
});
test('player browser talks to pinned same-origin fleet route with access token only',async()=>{
 const calls=[];
 const client=createFleetAcquisitionClient({auth:{getAccessToken:async()=>TOKEN},
  origin:'https://airlinerra.com',fetchImpl:async(url,options)=>{
   calls.push({url,options});return Response.json(receipt);
  }});
 const result=await client.acquire({...base});
 assert.equal(result.canScheduleFlight,false);
 assert.equal(calls.length,1);
 assert.equal(calls[0].url,'https://airlinerra.com'+FLEET_ACQUISITION_API_ROUTE);
 assert.equal(calls[0].options.credentials,'omit');
 assert.equal(calls[0].options.headers.authorization,'Bearer '+TOKEN);
 assert.equal(JSON.parse(calls[0].options.body).playerId,undefined);
 assert.equal(JSON.parse(calls[0].options.body).priceUsd,undefined);
 assert.equal(JSON.parse(calls[0].options.body).requestId,requestId);
});
test('Netlify proxy forwards fleet requests only to the dedicated pinned Supabase Edge function',async()=>{
 const hits=[];const app=createProductionGameApi({fetchImpl:async(url,options)=>{
  hits.push({url,options});return Response.json({fleet:[],offers:[]});
 }});
 const res=await app(new Request('https://airlinerra.com'+FLEET_ROUTE,{
  method:'POST',headers:{authorization:'Bearer '+TOKEN,origin:'https://airlinerra.com'},
  body:JSON.stringify({action:'list',airlineId:airline})
 }));
 assert.equal(res.status,200);
 assert.equal(hits.length,1);
 assert.equal(hits[0].url,FLEET_EDGE_URL);
 assert.equal(hits[0].options.headers['x-airlinerra-route'],FLEET_ROUTE);
});
test('market and owned fleet pages use authenticated data without fabricated prices',async()=>{
 const read=p=>readFile(new URL(p,import.meta.url),'utf8');
 const [workspace,app,overlay]=await Promise.all([
  read('../website/airline-workspace.mjs'),
  read('../website/player-app.mjs'),
  read('../website/dev-scripts/invited-overlay.mjs')
 ]);
 for(const id of ['fleet-owned-aircraft','fleet-owned-count','fleet-leased-count',
  'market-offers','market-offer-select','market-acquire'])
  assert.ok(workspace.includes(id),'Missing fleet or market control: '+id);
 assert.doesNotMatch(workspace,/market-aircraft-registration/);
 assert.match(workspace,/data\.fleetClient\.acquireAutomatic\(/);
 assert.match(workspace,/client\.list\(airlineId\)/);
 assert.match(app,/createFleetAcquisitionClient/);
 assert.match(overlay,/'fleet-acquisition-client.mjs'/);
 assert.doesNotMatch(workspace,/sb_secret_|service_role/);
});


test('delivery requests require exact owner-scoped IDs and cannot claim inspection approvals',()=>{
 assert.equal(validateFleetAcquisitionRequest({
  action:'check-delivery',airlineId:airline,orderId:requestId}),true);
 assert.equal(validateFleetAcquisitionRequest({
  action:'check-delivery',airlineId:airline,orderId:requestId,approved:true}),false);
 assert.equal(validateFleetAcquisitionRequest({
  action:'check-delivery',airlineId:airline,orderId:'not-an-id'}),false);
 assert.equal(validateFleetAcquisitionRequest({
  action:'inspect',airlineId:airline,orderId:requestId}),false);
});
test('delivery uses database owner-verified transition, not browser-supplied state or time',async()=>{
 const expected={orderId:requestId,aircraftInventoryId:aircraft,
  deliveryStatus:'delivered_pending_inspection',
  inspectionStatus:'pending_inspection',fleetStatus:'stored',
  canScheduleFlight:false,canActivateFlight:false};
 const {handler,statements,releases}=setup((sql,args)=>{
  assert.equal(sql,FLEET_SQL.delivery);
  assert.deepEqual(args,[user,airline,requestId]);
  return {rowCount:1,rows:[{result:expected}]};
 });
 const res=await handler(request({
  action:'check-delivery',airlineId:airline,orderId:requestId}));
 assert.equal(res.status,200);
 assert.deepEqual(await res.json(),expected);
 assert.equal(statements.length,1);
 assert.equal(releases(),1);
});
test('browser delivery lookup passes just order ID, never approval or game-time values',async()=>{
 const calls=[];
 const client=createFleetAcquisitionClient({
  auth:{getAccessToken:async()=>TOKEN},
  origin:'https://airlinerra.com',
  fetchImpl:async(url,options)=>{
   calls.push({url,options});
   return Response.json({orderId:requestId,deliveryStatus:'awaiting_delivery',
     fleetStatus:'stored',canActivateFlight:false});
  }
 });
 const data=await client.checkDelivery({airlineId:airline,orderId:requestId});
 assert.equal(data.canActivateFlight,false);
 assert.equal(calls.length,1);
 assert.deepEqual(JSON.parse(calls[0].options.body),
  {action:'check-delivery',airlineId:airline,orderId:requestId});
});
test('fleet page exposes owner delivery check while leaving actual flight release locked',async()=>{
 const workspace=await readFile(new URL('../website/airline-workspace.mjs',import.meta.url),'utf8');
 assert.match(workspace,/data\.fleetClient\.checkDelivery\(/);
 assert.match(workspace,/data-aircraft-delivery/);
 assert.match(workspace,/inspection is required before it can be scheduled/i);
 assert.match(workspace,/fleet-delivery-feedback/);
});


test('protected cabin refit quote is owner-only, price-free, and never a booking',async()=>{
 const payload={action:'cabin-prepare-quote',airlineId:airline,
  aircraftInventoryId:aircraft,airportKey:'OURAIRPORTS:26887',
  providerKey:'lht-sofia',requestId};
 assert.equal(validateFleetAcquisitionRequest(payload),true);
 for(const malicious of [{priceUsd:1},{playerId:user},{moneyCharged:true},
   {approved:true},{providerKey:'provider; DROP TABLE'},
   {airportKey:'a/b'},{requestId:'invalid'},{aircraftInventoryId:'invalid'}])
  assert.equal(validateFleetAcquisitionRequest({...payload,...malicious}),false);
 const serverResponse={status:'prepared_not_booked',
  moneyCharged:false,aircraftGrounded:false,installedSeatsChanged:false,
  appointmentBooked:false,estimatedTotalUsd:'125900.00'};
 const owner=setup((sql,args)=>{
  if(sql===FLEET_SQL.owner)return {rowCount:1,rows:[{id:airline}]};
  if(sql===FLEET_SQL.cabinPrepareQuote){
   assert.deepEqual(args,[user,airline,aircraft,'OURAIRPORTS:26887',
    'lht-sofia',requestId]);
   return {rowCount:1,rows:[{result:serverResponse}]};
  }
  throw Error('Unexpected cabin refit query');
 });
 const response=await owner.handler(request(payload));
 assert.equal(response.status,200);
 const result=await response.json();
 assert.equal(result.status,'prepared_not_booked');
 assert.equal(result.moneyCharged,false);
 assert.equal(result.appointmentBooked,false);
 const foreign=setup(sql=>{
  if(sql===FLEET_SQL.owner)return {rowCount:0,rows:[]};
  throw Error('Cannot prepare quote for foreign airline');
 });
 assert.equal((await foreign.handler(request(payload))).status,403);
 const refused=setup(sql=>{
  if(sql===FLEET_SQL.owner)return {rowCount:1,rows:[{id:airline}]};
  if(sql===FLEET_SQL.cabinPrepareQuote)
   throw Object.assign(Error('CABIN_REFIT_SAVE_DESIGN_FIRST'),{code:'P0001'});
  throw Error('Unexpected SQL');
 });
 const blocked=await refused.handler(request(payload));
 assert.equal(blocked.status,409);
 assert.equal((await blocked.json()).reason,'CABIN_REFIT_SAVE_DESIGN_FIRST');
});
test('refit SQL only prepares snapshots; cannot post payments or install seats',async()=>{
 const sql=await readFile(new URL('../supabase/migrations/20261110200712_airlinerra_refit_preparation_quotes_v1.sql',import.meta.url),'utf8');
 assert.match(sql,/CREATE FUNCTION airlinerra_game.prepare_owned_cabin_refit_quote_v1/);
 assert.match(sql,/SECURITY INVOKER/);
 assert.match(sql,/UNIQUE \(airline_id,request_id\)/);
 assert.match(sql,/prepared_not_booked/);
 assert.match(sql,/REVOKE EXECUTE ON FUNCTION/);
 assert.doesNotMatch(sql,/UPDATE airlinerra_game.airlines/i);
 assert.doesNotMatch(sql,/UPDATE airlinerra_game.aircraft_installed_cabins_v1/i);
 assert.doesNotMatch(sql,/INSERT INTO airlinerra_game.airline_ledger/i);
});

test('saved refit quote status is owner-only and never claims a live booking',async()=>{
 const body={action:'cabin-quote-status',airlineId:airline,aircraftInventoryId:aircraft};
 assert.equal(validateFleetAcquisitionRequest(body),true);
 for(const bad of [{quoteId:requestId},{priceUsd:0},{playerId:user},
  {aircraftInventoryId:'invalid'},{approve:true}])
  assert.equal(validateFleetAcquisitionRequest({...body,...bad}),false);
 const oldQuote={quoteId:requestId,status:'prepared_not_booked',
  estimatedTotalUsd:'125900.00',equipmentUsd:'85800.00',
  removalInstallationUsd:'40100.00',estimatedDowntimeHours:48,
  airportKey:'AIRPORT:1',providerKey:'lht-sofia',
  preparedAt:'2026-11-10T18:00:00Z',matchesCurrentDraft:false,
  providerStillEligible:true,confirmedAtRefitSite:false,
  clockConnected:false,flightEngineReleased:false,financialSystemReleased:false};
 const query=setup((sql,args)=>{
  if(sql===FLEET_SQL.owner)return {rowCount:1,rows:[{id:airline}]};
  if(sql===FLEET_SQL.cabinLatestQuote){
   assert.deepEqual(args,[airline,aircraft]);
   return {rowCount:1,rows:[oldQuote]};
  }
  throw Error('Unexpected quote SQL');
 });
 const response=await query.handler(request(body));
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.quoteId,requestId);
 assert.equal(data.canBookRefit,false);
 assert.equal(data.moneyCharged,false);
 assert.equal(data.appointmentBooked,false);
 assert.ok(data.blockers.includes('GAME_DAY_CLOCK_NOT_CONNECTED'));
 assert.ok(data.blockers.includes('SAVED_DESIGN_CHANGED'));
 assert.ok(data.blockers.includes('AIRCRAFT_NOT_CONFIRMED_AT_FACILITY'));
 const foreign=setup(sql=>{
  if(sql===FLEET_SQL.owner)return {rowCount:0,rows:[]};
  throw Error('Cannot read refit quote for foreign airline');
 });
 assert.equal((await foreign.handler(request(body))).status,403);
 const empty=setup(sql=>{
  if(sql===FLEET_SQL.owner)return {rowCount:1,rows:[{}]};
  if(sql===FLEET_SQL.cabinLatestQuote)return {rowCount:0,rows:[]};
  throw Error('Unexpected query');
 });
 const blank=await empty.handler(request(body));
 assert.equal(blank.status,200);
 assert.equal((await blank.json()).status,'no_quote');
});
test('single saved-configuration refit request validates date, quote and ownership',async()=>{
 const client=await readFile(new URL('../website/fleet-acquisition-client.mjs',import.meta.url),'utf8');
 const ui=await readFile(new URL('../website/aircraft-configuration-dialog.mjs',import.meta.url),'utf8');
 assert.match(client,/bookCabinRefit/);
 assert.match(ui,/client\.bookCabinRefit\(/);
 assert.doesNotMatch(ui,/client\.saveCabinDraft\(|client\.prepareCabinRefitQuote\(/);
 const body={action:'cabin-refit-book',airlineId:airline,aircraftInventoryId:aircraft,layoutSource:'model',layoutKey:offer,airportKey:'OURAIRPORTS:26887',providerKey:'lht-sofia',startUtc:'2026-12-05T10:00:00.000Z',expectedCostUsd:119600,requestId};
 assert.equal(validateFleetAcquisitionRequest(body),true);
 assert.equal(validateFleetAcquisitionRequest({...body,confirmHealthyReplacement:true}),true);
 assert.equal(validateFleetAcquisitionRequest({...body,confirmHealthyReplacement:'yes'}),false);
 for(const bad of [{playerId:user},{expectedCostUsd:-1},{startUtc:'2026-12-05'},{layoutSource:'unknown'},{layoutKey:'default'},{requestId:'invalid'}])assert.equal(validateFleetAcquisitionRequest({...body,...bad}),false);
 const foreign=setup(sql=>{if(sql===FLEET_SQL.owner)return {rowCount:0,rows:[]};throw Error('Foreign owner must not book');});
 assert.equal((await foreign.handler(request(body))).status,403);
 const result={status:'scheduled',created:true,airlineId:airline,aircraftInventoryId:aircraft,jobId:requestId,startUtc:body.startUtc,endUtc:'2026-12-07T10:00:00.000Z'};
 const own=setup((sql,args)=>{if(sql===FLEET_SQL.owner)return {rowCount:1,rows:[{}]};if(sql===FLEET_SQL.cabinRefitRelease)return {rowCount:1,rows:[{enabled:true}]};if(sql===FLEET_SQL.cabinRefitBook){assert.deepEqual(args,[user,airline,aircraft,'model',offer,body.airportKey,body.providerKey,body.startUtc,body.expectedCostUsd,requestId,false]);return {rowCount:1,rows:[{result}]};}throw Error('Unexpected query');});
 const response=await own.handler(request(body));assert.equal(response.status,200);assert.equal((await response.json()).created,true);
});


test('single used-airframe profile is a fresh protected, read-only DB lookup by listing UUID',async()=>{
 const detail={action:'used-detail',airlineId:airline,listingId:offer};
 assert.equal(validateFleetAcquisitionRequest(detail),true);
 for(const bad of [
  {...detail,listingId:'1'}, {...detail,playerId:user},
  {...detail,sourceInventoryId:aircraft}, {...detail,priceUsd:0}
 ]) assert.equal(validateFleetAcquisitionRequest(bad),false);
 const aircraftDetail={listingId:offer,manufacturer:'Airbus',model:'A300-600R',
  manufactureYear:1998,conditionPct:'82.00',useType:'passenger',
  nextCCheckInHours:'1222',cabinSnapshot:{economy:232,premium:18,business:8,first:0}};
 const queries=[];
 const handler=setup((sql,args)=>{
  queries.push(sql);
  if(sql===FLEET_SQL.owner){assert.deepEqual(args,[airline,user]);return {rowCount:1,rows:[{id:airline}]};}
  if(sql===FLEET_SQL.usedDetail){assert.deepEqual(args,[airline,offer]);
   return {rowCount:1,rows:[aircraftDetail]};}
  if(sql===FLEET_SQL.marketState)return {rowCount:1,rows:[{marketOpen:false,leaseEnabled:false}]};
  throw Error('Unexpected used details SQL');
 });
 const result=await handler.handler(request(detail));
 assert.equal(result.status,200);
 const payload=await result.json();
 assert.equal(payload.readOnly,true);
 assert.equal(payload.marketOpen,false);
 assert.deepEqual(payload.offer,aircraftDetail);
 assert.ok(queries.includes(FLEET_SQL.usedDetail));
 assert.match(FLEET_SQL.usedDetail,/l\.listing_id=\$2::uuid/);
 assert.match(FLEET_SQL.usedDetail,/l\.world_id=1/);
 assert.match(FLEET_SQL.usedDetail,/cabin_snapshot/);
 assert.match(FLEET_SQL.usedDetail,/t\.id=c\.selected_technical_spec_id/);
 const foreign=setup(sql=>{
  if(sql===FLEET_SQL.owner)return {rowCount:0,rows:[]};
  throw Error('No private used aircraft data before owner verification');
 });
 assert.equal((await foreign.handler(request(detail))).status,403);
 const missing=setup(sql=>{
  if(sql===FLEET_SQL.owner)return {rowCount:1,rows:[{id:airline}]};
  if(sql===FLEET_SQL.usedDetail)return {rowCount:0,rows:[]};
  if(sql===FLEET_SQL.marketState)return {rowCount:1,rows:[{}]};
  throw Error('Unexpected missing listing SQL');
 });
 assert.equal((await missing.handler(request(detail))).status,404);
});

test('storage overview verifies session owner and tail; rejects writes and spoofed player identity',async()=>{
 const body={action:'storage-overview',airlineId:airline,aircraftInventoryId:aircraft};
 const value={status:'storage_overview_verified',airlineId:airline,aircraftId:aircraft,ownershipType:'owned',fleetStatus:'stored',readOnly:true,actionsReleased:false,history:[],session:null,pendingRequest:null};
 assert.equal(validateFleetAcquisitionRequest(body),true);
 for(const extra of [{playerId:user},{actionsReleased:true},{aircraftInventoryId:'invalid'},{action:'storage-book'},{action:'storage-reactivate'}])
  assert.equal(validateFleetAcquisitionRequest({...body,...extra}),false);
 const ok=setup((sql,args)=>{
  if(sql===FLEET_SQL.owner){assert.deepEqual(args,[airline,user]);return {rowCount:1,rows:[{id:airline}]};}
  assert.equal(sql,FLEET_SQL.storageOverview);assert.deepEqual(args,[user,airline,aircraft]);
  return {rowCount:1,rows:[{result:value}]};
 });
 const response=await ok.handler(request(body));assert.equal(response.status,200);assert.deepEqual(await response.json(),value);
 assert.equal(ok.statements.length,2);assert.equal(ok.releases(),1);
 const denied=setup(sql=>{assert.equal(sql,FLEET_SQL.owner);return {rowCount:0,rows:[]};});
 assert.equal((await denied.handler(request(body))).status,403);assert.equal(denied.statements.length,1);
 const foreignTail=setup(sql=>{if(sql===FLEET_SQL.owner)return {rowCount:1,rows:[{id:airline}]};throw Object.assign(Error('not owned'),{code:'42501'});});
 assert.equal((await foreignTail.handler(request(body))).status,403);
 for(const invalid of [{...value,aircraftId:offer},{...value,actionsReleased:true},{...value,readOnly:false}]){
  const bad=setup(sql=>sql===FLEET_SQL.owner?{rowCount:1,rows:[{id:airline}]}:{rowCount:1,rows:[{result:invalid}]});
  assert.equal((await bad.handler(request(body))).status,503);
 }
 const client=createFleetAcquisitionClient({auth:{getAccessToken:async()=>TOKEN},origin:'https://airlinerra.com',fetchImpl:async(url,options)=>{
  assert.equal(url,'https://airlinerra.com'+FLEET_ACQUISITION_API_ROUTE);
  assert.equal(options.headers.authorization,'Bearer '+TOKEN);
  assert.deepEqual(JSON.parse(options.body),body);
  return Response.json(value);
 }});
 assert.deepEqual(await client.storageOverview(airline,aircraft),value);
});

test('storage planning preview accepts only read requests and verifies response scope',async()=>{
 const body={action:'storage-cost-preview',airlineId:airline,aircraftInventoryId:aircraft,purpose:'storage_reactivation',destinationAirportKey:'OURAIRPORTS:999',departureUtc:'2026-11-27T10:00:00Z'};
 const search={action:'storage-destinations',airlineId:airline,aircraftInventoryId:aircraft,purpose:'storage_reactivation',search:'TEST'};
 assert.equal(validateFleetAcquisitionRequest(body),true);
 assert.equal(validateFleetAcquisitionRequest(search),true);
 for(const extra of [{playerId:user},{priceUsd:0},{departureUtc:'2026-11-31T10:00:00Z'},{purpose:'commercial'},{action:'storage-book'}])assert.equal(validateFleetAcquisitionRequest({...body,...extra}),false);
 const quote={status:'storage_cost_preview_verified',airlineId:airline,aircraftId:aircraft,purpose:body.purpose,destinationAirportKey:body.destinationAirportKey,departureUtc:body.departureUtc,readOnly:true,actionsReleased:false,bookable:false,relocationUsd:2688.13};
 const ok=setup((sql,args)=>{
  if(sql===FLEET_SQL.owner)return {rowCount:1,rows:[{id:airline}]};
  assert.equal(sql,FLEET_SQL.storageCostPreview);assert.deepEqual(args,[user,airline,aircraft,body.purpose,body.destinationAirportKey,body.departureUtc]);return {rowCount:1,rows:[{result:quote}]};
 });
 const response=await ok.handler(request(body));assert.equal(response.status,200);assert.deepEqual(await response.json(),quote);
 const denied=setup(sql=>{assert.equal(sql,FLEET_SQL.owner);return {rowCount:0,rows:[]};});assert.equal((await denied.handler(request(search))).status,403);
 for(const value of [{...quote,bookable:true},{...quote,aircraftId:offer},{...quote,departureUtc:'2026-11-28T10:00:00Z'}]){
  const bad=setup(sql=>sql===FLEET_SQL.owner?{rowCount:1,rows:[{id:airline}]}:{rowCount:1,rows:[{result:value}]});assert.equal((await bad.handler(request(body))).status,503);
 }
 const client=createFleetAcquisitionClient({auth:{getAccessToken:async()=>TOKEN},origin:'https://airlinerra.com',fetchImpl:async(url,options)=>{assert.deepEqual(JSON.parse(options.body),body);return Response.json(quote);}});
 assert.deepEqual(await client.storageCostPreview(body),quote);
});

test('storage booking actions verify owner and use exact request key and quote amount',async()=>{
 assert.match(FLEET_SQL.storageBookConfirm,/airlinerra_game\.confirm_player_automatic_storage_booking_v1\(/u);
 assert.match(FLEET_SQL.storageCostPreview,/airlinerra_game\.owned_aircraft_storage_automatic_booking_preview_v1\(/u);
 const booking={action:'storage-book-confirm',airlineId:airline,aircraftInventoryId:aircraft,purpose:'storage_inbound',destinationAirportKey:'OURAIRPORTS:316427',departureUtc:'2026-11-27T10:00:00Z',expectedCostUsd:'2698.13',requestId};
 const cancel={action:'storage-book-cancel',airlineId:airline,aircraftInventoryId:aircraft,requestId};
 assert.equal(validateFleetAcquisitionRequest(booking),true);
 assert.equal(validateFleetAcquisitionRequest(cancel),true);
 for(const extra of [{expectedCostUsd:'0.00'},{expectedCostUsd:2698.13},{expectedCostUsd:'1.234'},{requestId:'bad'},{playerId:user},{approved:true}])assert.equal(validateFleetAcquisitionRequest({...booking,...extra}),false);
 const reserved={status:'storage_booking_reserved',booked:true,requestId,slotsReserved:2,fundsHeld:true};
 const ok=setup((sql,args)=>{
  if(sql===FLEET_SQL.owner)return {rowCount:1,rows:[{id:airline}]};
  if(sql===FLEET_SQL.storageBookConfirm){assert.deepEqual(args,[user,airline,aircraft,booking.purpose,booking.destinationAirportKey,booking.departureUtc,booking.expectedCostUsd,requestId]);return {rowCount:1,rows:[{result:reserved}]};}
  assert.equal(sql,FLEET_SQL.storageBookCancel);assert.deepEqual(args,[user,airline,aircraft,requestId]);return {rowCount:1,rows:[{result:{status:'cancelled',cancelled:true,requestId}}]};
 });
 const a=await ok.handler(request(booking));assert.equal(a.status,200);assert.deepEqual(await a.json(),{...reserved,airlineId:airline,aircraftId:aircraft});
 const b=await ok.handler(request(cancel));assert.equal(b.status,200);assert.equal((await b.json()).cancelled,true);
 const foreign=setup(sql=>{assert.equal(sql,FLEET_SQL.owner);return {rowCount:0,rows:[]};});assert.equal((await foreign.handler(request(booking))).status,403);
 const blocked=setup(sql=>sql===FLEET_SQL.owner?{rowCount:1,rows:[{id:airline}]}:{rowCount:1,rows:[{result:{status:'storage_booking_not_released',booked:false}}]});
 const c=await blocked.handler(request(booking));assert.equal(c.status,200);assert.equal((await c.json()).booked,false);
 const client=createFleetAcquisitionClient({auth:{getAccessToken:async()=>TOKEN},origin:'https://airlinerra.com',fetchImpl:async(url,options)=>{assert.deepEqual(JSON.parse(options.body),booking);return Response.json(reserved);}});
 assert.deepEqual(await client.confirmStorageBooking(booking),reserved);
});

test('refit availability is owner-scoped, read-only and reports conflicts without booking',async()=>{
 const body={action:'cabin-refit-availability',airlineId:airline,aircraftInventoryId:aircraft,startUtc:'2026-12-09T09:00:00.000Z'};
 assert.equal(validateFleetAcquisitionRequest(body),true);
 assert.equal(validateFleetAcquisitionRequest({...body,confirm:true}),false);
 assert.equal(validateFleetAcquisitionRequest({...body,startUtc:'invalid'}),false);
 const evidence={airlineId:airline,aircraftInventoryId:aircraft,startUtc:body.startUtc,endUtc:'2026-12-11T09:00:00.000Z',readOnly:true,available:false,activeRoutes:[{flightNumber:'PA101'}],status:'maintenance_flight_conflict',slotEvidence:{slotClear:false}};
 const own=setup((sql,args)=>{if(sql===FLEET_SQL.owner)return {rowCount:1,rows:[{}]};assert.equal(sql,FLEET_SQL.cabinRefitAvailability);assert.deepEqual(args,[user,airline,aircraft,body.startUtc]);return {rowCount:1,rows:[{result:evidence}]};});
 const response=await own.handler(request(body));assert.equal(response.status,200);assert.deepEqual(await response.json(),evidence);assert.equal(own.statements.length,2);
 const foreign=setup(sql=>{assert.equal(sql,FLEET_SQL.owner);return {rowCount:0,rows:[]};});assert.equal((await foreign.handler(request(body))).status,403);
});

test('automatic purchase validates exact payload and rejects caller registration',()=>{
 const payload={action:'acquire-auto',airlineId:airline,offerId:requestId,requestId};
 assert.equal(validateFleetAcquisitionRequest(payload),true);
 assert.equal(validateFleetAcquisitionRequest({...payload,registration:'YU-AAA'}),false);
 assert.equal(validateFleetAcquisitionRequest({...payload,playerId:user}),false);
});
test('automatic purchase uses verified server identity and returns assigned registration',async()=>{
 const expected={registration:'YU-AAA',aircraftInventoryId:aircraft,deliveryStatus:'awaiting_delivery'};
 const {handler}=setup((sql,args)=>{
  assert.equal(sql,FLEET_SQL.acquireAuto);
  assert.deepEqual(args,[user,airline,requestId,requestId]);
  return {rowCount:1,rows:[{result:expected}]};
 });
 const res=await handler(request({action:'acquire-auto',airlineId:airline,offerId:requestId,requestId}));
 assert.equal(res.status,200);
 assert.deepEqual(await res.json(),expected);
});
