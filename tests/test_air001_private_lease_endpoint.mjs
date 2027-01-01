import test from 'node:test';
import assert from 'node:assert/strict';
import {createPrivateFactoryLeaseHandler} from '../server/private-factory-lease-service.mjs';
import {createLocalOwnerFleetReaders} from '../website/local-owner-fleet-reader.mjs';
const airlineId='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1', playerId='11111111-1111-4111-8111-111111111111', offerId='22222222-2222-4222-8222-222222222222', requestId='33333333-3333-4333-8333-333333333333';
const order={action:'acquire-lease',airlineId,offerId,requestId};
const receipt={transactionType:'lease',aircraftInventoryId:offerId,registration:'YU-AAZ'};
const request=body=>new Request('https://example.test',{method:'POST',headers:{origin:'https://airlinerra.com','x-airlinerra-route':'/api/v1/player/fleet-acquisition',authorization:'Bearer verified-token-123456789','content-type':'application/json'},body:JSON.stringify(body)});
function fixture({enabled=true,deny=false}={}){
 const calls=[];
 const handler=createPrivateFactoryLeaseHandler({enabled,verifyUserToken:async()=>({user:{id:playerId}}),database:{connect:async()=>({query:async(sql,params)=>{
  calls.push([sql,params]);if(deny)throw Object.assign(Error('denied'),{code:'42501'});
  if(sql.includes('to_regprocedure'))return {rows:[{ready:true}]};
  if(sql.includes('order_private_factory_lease'))return {rowCount:1,rows:[{result:receipt}]};
  return {rowCount:1};},release(){}})}});
 return {calls,handler};
}
test('disabled, wrong airline and extra request fields cannot perform SQL',async()=>{
 const off=fixture({enabled:false});assert.equal((await off.handler(request(order))).status,403);assert.equal(off.calls.length,0);
 const on=fixture();assert.equal((await on.handler(request({...order,airlineId:playerId}))).status,403);assert.equal((await on.handler(request({...order,quantity:2}))).status,400);assert.equal(on.calls.length,0);
});
test('availability is owner-checked and never orders',async()=>{
 const f=fixture();const r=await f.handler(request({action:'lease-availability',airlineId}));assert.deepEqual(await r.json(),{airlineId,available:true});assert.match(f.calls[0][0],/assert_private_factory_lease_owner/);assert.match(f.calls[1][0],/to_regprocedure/);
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
