import test from 'node:test';
import assert from 'node:assert/strict';
import {createPrivateFactoryLeaseHandler} from '../server/private-factory-lease-service.mjs';
import {createLocalOwnerFleetReaders} from '../website/local-owner-fleet-reader.mjs';
const airlineId='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1', playerId='11111111-1111-4111-8111-111111111111', offerId='22222222-2222-4222-8222-222222222222', requestId='33333333-3333-4333-8333-333333333333';
const order={action:'acquire-lease',airlineId,offerId,requestId};
const receipt={transactionType:'lease',aircraftInventoryId:offerId,registration:'YU-AAZ'};
const request=body=>new Request('https://example.test',{method:'POST',headers:{origin:'https://airlinerra.com','x-airlinerra-route':'/api/v1/player/fleet-acquisition',authorization:'Bearer verified-token-123456789','content-type':'application/json'},body:JSON.stringify(body)});
function fixture({enabled=true,deny=false,ready=true}={}){
 const calls=[];
 const handler=createPrivateFactoryLeaseHandler({enabled,verifyUserToken:async()=>({user:{id:playerId}}),database:{connect:async()=>({query:async(sql,params)=>{
  calls.push([sql,params]);if(deny)throw Object.assign(Error('denied'),{code:'42501'});
  if(sql.includes('to_regprocedure'))return {rows:[{ready}]};
  if(sql.includes('order_private_factory_lease'))return {rowCount:1,rows:[{result:receipt}]};
  return {rowCount:1};},release(){}})}});
 return {calls,handler};
}
test('disabled, wrong airline and extra request fields cannot perform SQL',async()=>{
 const off=fixture({enabled:false});assert.equal((await off.handler(request(order))).status,403);assert.equal(off.calls.length,0);
 const on=fixture();assert.equal((await on.handler(request({...order,airlineId:playerId}))).status,403);assert.equal((await on.handler(request({...order,quantity:2}))).status,400);assert.equal(on.calls.length,0);
});
test('availability is owner-checked and never orders',async()=>{
 const f=fixture();const r=await f.handler(request({action:'lease-availability',airlineId}));assert.deepEqual(await r.json(),{airlineId,available:true});assert.match(f.calls[0][0],/assert_private_factory_lease_owner/);assert.match(f.calls[1][0],/to_regprocedure/);assert.match(f.calls[1][0],/count\(\*\).*<2/);
 const full=fixture({ready:false});assert.equal((await (await full.handler(request({action:'lease-availability',airlineId}))).json()).available,false);
 const denied=fixture({deny:true});assert.equal((await denied.handler(request(order))).status,403);assert.equal(denied.calls.length,1);
});
test('order uses verified identity, server function, single aircraft and client retry id',async()=>{
 const f=fixture();const r=await f.handler(request(order));assert.deepEqual(await r.json(),receipt);assert.deepEqual(f.calls[1][1],[playerId,airlineId,offerId,requestId]);
 const payloads=[];const {fleetClient}=createLocalOwnerFleetReaders({origin:'http://localhost:5188',auth:{getAccessToken:async()=>'verified-token-123456789'},fetchImpl:async(_url,init)=>{payloads.push(JSON.parse(init.body));return payloads.length===1?Response.json({}, {status:503}):Response.json(receipt);}});
 await assert.rejects(fleetClient.acquireLease({airlineId,offerId}));assert.deepEqual(await fleetClient.acquireLease({airlineId,offerId}),receipt);assert.equal(payloads[0].requestId,payloads[1].requestId);assert.equal(payloads[0].action,'acquire-lease');
});

import {createLiveReadOnlyPreviewHandler} from '../website/dev-scripts/real-player-read-gateway.mjs';
import {factoryLeaseBudget} from '../website/airline-workspace.mjs';
test('lease proxy uses separate endpoint; cash, used market and fleet reads stay on existing endpoint',async()=>{
 const paths=[],proxy=createLiveReadOnlyPreviewHandler({allowPrivateFactoryPurchase:true,allowPrivateFactoryLease:true,fetchImpl:async(url,init)=>{paths.push([url,JSON.parse(init.body)]);return Response.json({ok:true});}});
 const call=body=>proxy(new Request('http://localhost:5188/api/v1/player/fleet-acquisition',{method:'POST',headers:{origin:'http://localhost:5188',authorization:'Bearer verified-token-123456789','content-type':'application/json'},body:JSON.stringify(body)}));
 assert.equal((await call({action:'list',airlineId})).status,200);
 assert.equal((await call({...order,action:'acquire-auto'})).status,200);
 assert.equal((await call({...order,action:'acquire-bulk',quantity:2})).status,200);
 assert.equal((await call({action:'lease-availability',airlineId})).status,200);
 assert.equal((await call(order)).status,200);
 assert.equal((await call({...order,quantity:2})).status,400);
 assert.ok(paths.slice(0,3).every(x=>x[0].endsWith('/airlinerra-fleet-acquisition')));
 assert.ok(paths.slice(3).every(x=>x[0].endsWith('/airlinerra-private-factory-lease')));
 const closed=createLiveReadOnlyPreviewHandler({allowPrivateFactoryPurchase:true,fetchImpl:async()=>{throw Error('must not fetch')}});
 assert.equal((await closed(new Request('http://localhost:5188/api/v1/player/fleet-acquisition',{method:'POST',headers:{origin:'http://localhost:5188',authorization:'Bearer verified-token-123456789','content-type':'application/json'},body:JSON.stringify(order)}))).status,403);
});
test('lease budget charges upfront only, exposes full contract costs, and rejects invalid quantities',()=>{
 const offer={transactionType:'lease',upfrontPriceUsd:'100.00',recurringMonthlyUsd:'10.00',contractMonths:12};
 const budget=factoryLeaseBudget(offer,'100.00',1);
 assert.equal(budget.cashAfterOrderUsd,0);assert.equal(budget.affordableUpfront,true);assert.equal(budget.affordableFirstMonth,false);assert.equal(budget.totalRentUsd,120);assert.equal(factoryLeaseBudget(offer,'100.00',0),null);
});

test('lease-only source gateway leaves hosted fleet, cash and credit unchanged and never falls back',async()=>{
 const paths=[],local=[];
 const proxy=createLiveReadOnlyPreviewHandler({allowPrivateFactoryPurchase:true,allowPrivateFactoryLease:true,allowPrivateFactoryCredit:true,
  localLeaseHandler:async req=>{local.push(await req.json());return Response.json({reason:'local-test'}, {status:503});},
  fetchImpl:async(url)=>{paths.push(url);return Response.json({ok:true});}});
 const call=(body,path='/api/v1/player/fleet-acquisition')=>proxy(new Request('http://localhost:5188'+path,{method:'POST',headers:{origin:'http://localhost:5188',authorization:'Bearer verified-token-123456789','content-type':'application/json'},body:JSON.stringify(body)}));
 assert.equal((await call({action:'list',airlineId})).status,200);
 assert.equal((await call({...order,action:'acquire-auto'})).status,200);
 assert.equal((await call({action:'credit-availability',airlineId},'/api/v1/player/factory-credit')).status,200);
 assert.equal((await call({action:'lease-availability',airlineId})).status,503);
 assert.equal((await call(order)).status,503);
 assert.equal(local.length,2);assert.equal(paths.length,3);
 assert.ok(paths[0].endsWith('/airlinerra-fleet-acquisition'));assert.ok(paths[1].endsWith('/airlinerra-fleet-acquisition'));assert.ok(paths[2].endsWith('/airlinerra-private-factory-credit'));
});

test('lease-only startup creates a protected local handler without moving fleet or credit',async()=>{
 const {makeRealLocalPlayerHandler}=await import('../website/dev-scripts/real-player-read-gateway.mjs');
 const urls=[],queries=[],pools=[];
 class Pool{
  constructor(options){pools.push(options);}
  async connect(){return {query:async(sql)=>{queries.push(sql);return {rows:[{ready:true}]};},release(){}};}
 }
 const handler=await makeRealLocalPlayerHandler({env:{
  AIRLINERRA_LOCAL_FLEET_BACKEND:'0',AIRLINERRA_LOCAL_LEASE_BACKEND:'1',
  AIRLINERRA_LOCAL_PRIVATE_FACTORY_LEASE:'1',AIRLINERRA_LOCAL_PRIVATE_FACTORY_PURCHASE:'1',AIRLINERRA_LOCAL_PRIVATE_FACTORY_CREDIT:'1',
  AIRLINERRA_LOCAL_DATABASE_URL:'postgresql://postgres.hwllkabgzaynalahvkpz:example-only@aws-1-eu-central-1.pooler.supabase.com:5432/postgres'
 },loadPg:async()=>({Pool}),fetchImpl:async(url)=>{urls.push(url);return url.endsWith('/auth/v1/user')?Response.json({id:playerId,email_confirmed_at:'2027-01-01'}):Response.json({ok:true});}});
 const call=(body,path='/api/v1/player/fleet-acquisition')=>handler(new Request('http://localhost:5188'+path,{method:'POST',headers:{origin:'http://localhost:5188',authorization:'Bearer verified-token-123456789','content-type':'application/json'},body:JSON.stringify(body)}));
 assert.equal((await (await call({action:'lease-availability',airlineId})).json()).available,true);
 assert.equal(queries.length,2);assert.equal(pools.length,1);assert.equal(pools[0].ssl.rejectUnauthorized,true);
 assert.equal((await call({action:'list',airlineId})).status,200);
 assert.equal((await call({...order,action:'acquire-auto'})).status,200);
 assert.equal((await call({action:'credit-availability',airlineId},'/api/v1/player/factory-credit')).status,200);
 assert.equal(queries.length,2);
 assert.ok(urls[0].endsWith('/auth/v1/user'));assert.ok(urls[1].endsWith('/airlinerra-fleet-acquisition'));assert.ok(urls[2].endsWith('/airlinerra-fleet-acquisition'));assert.ok(urls[3].endsWith('/airlinerra-private-factory-credit'));
});

test('hosted second-lease preview requires live authorization and the exact held first aircraft; writes stay hosted',async()=>{
 const first={id:'d0f38c5a-2b36-4754-b278-7c2b3b57b1c9',ownershipType:'leased',acquisitionType:'lease',fleetStatus:'stored',deliveryStatus:'awaiting_delivery'};
 const second={...first,id:'11111111-2222-4333-8444-555555555555'};
 let status=200,available=false,fleetStatus=200,records=[first],accessAirline=airlineId,fleetAirline=airlineId;
 const calls=[];
 const proxy=createLiveReadOnlyPreviewHandler({allowPrivateFactoryPurchase:true,allowPrivateFactoryLease:true,allowPrivateFactoryCredit:true,fetchImpl:async(url,init)=>{
  const payload=JSON.parse(init.body);calls.push({url,payload,authorization:init.headers.authorization});
  if(payload.action==='lease-availability')return Response.json({airlineId:accessAirline,available},{status});
  if(payload.action==='list')return Response.json({airlineId:fleetAirline,fleet:records},{status:fleetStatus});
  if(payload.action==='acquire-lease')return records.length===2?Response.json({reason:'PRIVATE_FACTORY_LEASE_NOT_AUTHORIZED'},{status:403}):Response.json(receipt);
  return Response.json({ok:true});
 }});
 const call=(body,path='/api/v1/player/fleet-acquisition')=>proxy(new Request('http://localhost:5188'+path,{method:'POST',headers:{origin:'http://localhost:5188',authorization:'Bearer verified-token-123456789','content-type':'application/json'},body:JSON.stringify(body)}));
 const check=async()=>await (await call({action:'lease-availability',airlineId})).json();
 assert.equal((await check()).available,true);
 assert.equal(calls.length,2);assert.ok(calls[0].url.endsWith('/airlinerra-private-factory-lease'));assert.ok(calls[1].url.endsWith('/airlinerra-fleet-acquisition'));
 assert.ok(calls.every(c=>c.authorization==='Bearer verified-token-123456789'));
 assert.deepEqual(await (await call(order)).json(),receipt);
 assert.equal(calls.length,3);assert.ok(calls[2].url.endsWith('/airlinerra-private-factory-lease'));
 records=[first,second];assert.equal((await check()).available,false);assert.equal((await call(order)).status,403);
 records=[];assert.equal((await check()).available,false);
 records=[{...first,fleetStatus:'in_service'}];assert.equal((await check()).available,false);
 records=[{...first,id:second.id}];assert.equal((await check()).available,false);
 records=Array(250).fill(first);assert.equal((await check()).available,false);
 records=[first];fleetAirline=playerId;assert.equal((await check()).available,false);
 fleetAirline=airlineId;fleetStatus=503;assert.equal((await check()).available,false);
 fleetStatus=200;accessAirline=playerId;assert.equal((await check()).available,false);
 accessAirline=airlineId;status=403;const before=calls.length;assert.equal((await call({action:'lease-availability',airlineId})).status,403);assert.equal(calls.length,before+1);
 status=503;assert.equal((await call({action:'lease-availability',airlineId})).status,503);
 status=200;available=true;assert.equal((await check()).available,true);
 const last=calls.length;await call({...order,action:'acquire-auto'});await call({action:'credit-availability',airlineId},'/api/v1/player/factory-credit');
 assert.equal(calls.length,last+2);assert.ok(calls[last].url.endsWith('/airlinerra-fleet-acquisition'));assert.ok(calls[last+1].url.endsWith('/airlinerra-private-factory-credit'));
});
