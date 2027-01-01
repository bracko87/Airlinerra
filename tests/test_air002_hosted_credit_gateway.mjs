import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalFactoryCreditHandler,LOCAL_CREDIT_PATH} from '../server/private-factory-credit-service.mjs';
import {createLiveReadOnlyPreviewHandler,LOCAL_PLAYER_API_PATHS} from '../website/dev-scripts/real-player-read-gateway.mjs';
const a='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1',p='b4524f20-b24f-4225-b475-5db2042f7bf7',token='Bearer test_token_123456789';
const offerId='bed327cd-98b5-4b4f-97de-1057f45cc341',requestId='b4524f20-b24f-4225-b475-5db2042f7bf7';
const availability={action:'credit-availability',airlineId:a};
const order={action:'acquire-credit',airlineId:a,offerId,requestId,months:12,expectedPriceCents:2046000000};
const request=(origin,path,body,extra={})=>new Request(origin+path,{method:'POST',headers:{origin,authorization:token,'content-type':'application/json',...extra},body:JSON.stringify(body)});
test('normal localhost path forwards only opted-in credit and leaves fleet routing unchanged',async()=>{
 assert.ok(LOCAL_PLAYER_API_PATHS.includes(LOCAL_CREDIT_PATH));
 const calls=[];const fetchImpl=async(url,options)=>{calls.push({url,options});return Response.json({available:true,airlineId:a});};
 const disabled=createLiveReadOnlyPreviewHandler({fetchImpl});
 assert.equal((await disabled(request('http://localhost:5188',LOCAL_CREDIT_PATH,availability))).status,403);
 assert.equal(calls.length,0);
 const enabled=createLiveReadOnlyPreviewHandler({fetchImpl,allowPrivateFactoryCredit:true,allowPrivateFactoryLease:true,allowPrivateFactoryPurchase:true});
 assert.equal((await enabled(request('http://localhost:5188',LOCAL_CREDIT_PATH,availability))).status,200);
 assert.ok(calls[0].url.endsWith('/airlinerra-private-factory-credit'));
 assert.equal((await enabled(request('http://localhost:5188',LOCAL_CREDIT_PATH,{...availability,airlineId:p}))).status,403);
 assert.equal((await enabled(request('http://localhost:5188',LOCAL_CREDIT_PATH,{...availability,action:'settle-credit'}))).status,403);
 const fleet='/api/v1/player/fleet-acquisition';
 await enabled(request('http://localhost:5188',fleet,{action:'lease-availability',airlineId:a}));
 assert.ok(calls.at(-1).url.endsWith('/airlinerra-private-factory-lease'));
 await enabled(request('http://localhost:5188',fleet,{action:'list',airlineId:a}));
 assert.ok(calls.at(-1).url.endsWith('/airlinerra-fleet-acquisition'));
});
test('hosted credit endpoint validates authentication, owner, action and exact fields, and separates local DB guard',async()=>{
 const queries=[];let released=0,authorized=true;
 const database={connect:async()=>({release(){released++},query:async(sql,args)=>{
  queries.push({sql,args});if(sql.includes('assert_private')){if(!authorized)throw Object.assign(Error('forbidden'),{code:'42501'});return {rows:[{}]};}
  if(sql.includes('NOT EXISTS'))return {rows:[{ready:true}]};
  if(sql.includes('order_private'))return {rowCount:1,rows:[{result:{transactionType:'credit',orderId:offerId,aircraftInventoryId:requestId,registration:'YU-AAZ',contractMonths:12,canActivateFlight:false}}]};
  throw Error('unexpected query');
 }})};
 const handler=createLocalFactoryCreditHandler({enabled:true,hostedPilot:true,database,verifyUserToken:async()=>({user:{id:p}})});
 const send=body=>handler(request('https://airlinerra.com',LOCAL_CREDIT_PATH,body,{'x-airlinerra-route':LOCAL_CREDIT_PATH}));
 assert.equal((await send(availability)).status,200);
 authorized=false;assert.equal((await send(availability)).status,403);authorized=true;
 assert.equal((await send({...order,extra:1})).status,400);
 assert.equal((await send({...order,months:13})).status,400);
 assert.equal((await send({...availability,action:'settle-credit'})).status,403);
 assert.equal((await send(order)).status,200);
 assert.deepEqual(queries.at(-1).args,[p,a,offerId,requestId,12,2046000000]);
 assert.equal(released,3);
 assert.equal((await handler(request('http://localhost:5188',LOCAL_CREDIT_PATH,order))).status,403);
});
