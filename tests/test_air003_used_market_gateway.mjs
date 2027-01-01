import test from 'node:test';
import assert from 'node:assert/strict';
import {createLiveReadOnlyPreviewHandler,allowedLocalOwnerRead} from '../website/dev-scripts/real-player-read-gateway.mjs';
import {createLocalOwnerFleetReaders} from '../website/local-owner-fleet-reader.mjs';
const a='b4524f20-b24f-4225-b475-5db2042f7bf7',l='bed327cd-98b5-4b4f-97de-1057f45cc341',r='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1';
const path='/api/v1/player/fleet-acquisition',origin='http://localhost:5188',token='test_token_123456789';
const bid={action:'bid-used',airlineId:a,listingId:l,bidUsd:'200000.00',registration:'D-AAA',requestId:r};
const req=body=>new Request(origin+path,{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
test('localhost uses existing authenticated market route, with no special airline or unvalidated writes',async()=>{
 const calls=[];const proxy=createLiveReadOnlyPreviewHandler({fetchImpl:async(url,init)=>{calls.push({url,body:JSON.parse(init.body)});return Response.json({status:'bid_accepted',listingId:l,bidId:r});}});
 assert.equal(allowedLocalOwnerRead(path,bid),false);
 assert.equal((await proxy(req({...bid,cashUsd:0}))).status,403);assert.equal(calls.length,0);
 assert.equal((await proxy(req(bid))).status,200);
 assert.equal(calls.length,1);assert.deepEqual(calls[0].body,bid);assert.ok(calls[0].url.endsWith('/airlinerra-fleet-acquisition'));
 assert.equal((await proxy(req({...bid,action:'settle-auction'}))).status,403);
});
test('local browser forwards bid and surfaces authoritative closed-market conflict',async()=>{
 const {fleetClient}=createLocalOwnerFleetReaders({origin,auth:{getAccessToken:async()=>token},fetchImpl:async(url,init)=>{
  assert.equal(url,origin+path);assert.deepEqual(JSON.parse(init.body),bid);
  return Response.json({reason:'AIRCRAFT_MARKET_NOT_OPEN'},{status:409});
 }});
 await assert.rejects(fleetClient.bidUsed(bid),/AIRCRAFT_MARKET_NOT_OPEN/);
});
