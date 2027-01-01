import test from 'node:test';
import assert from 'node:assert/strict';
import {validWorld1LocalDatabaseUrl,WORLD1_LOCAL_PROOF_SQL} from '../server/local-world1-acquisition-proof.mjs';
import {createPrivateFactoryLeaseHandler} from '../server/private-factory-lease-service.mjs';
import {createLocalFactoryCreditHandler} from '../server/private-factory-credit-service.mjs';
import {createLiveReadOnlyPreviewHandler} from '../website/dev-scripts/real-player-read-gateway.mjs';
const a='00000000-0000-4000-8000-000000000003', p='00000000-0000-4000-8000-000000000004', o='00000000-0000-4000-8000-000000000005', token='verified-test-token-1234567';
const origin='http://localhost:5188',fleet='/api/v1/player/fleet-acquisition',credit='/api/v1/player/factory-credit';
const req=(path,body,external=false)=>new Request(origin+path,{method:'POST',headers:{origin:external?'https://airlinerra.com':origin,'x-airlinerra-route':path,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
const verifyUserToken=async()=>({user:{id:p}});
test('isolated URL rejects hosted project, wrong database and query overrides',()=>{
 assert.equal(validWorld1LocalDatabaseUrl('postgresql://postgres:pw@127.0.0.1:5432/airlinerra_world1_local'),true);
 for(const u of ['postgresql://postgres:pw@db.example.org:5432/airlinerra_world1_local','postgresql://postgres:pw@127.0.0.1:5432/postgres','postgresql://postgres:pw@127.0.0.1:5432/airlinerra_world1_local?host=example.org'])assert.equal(validWorld1LocalDatabaseUrl(u),false);
});
function mockDb(local=true){
 const calls=[];const database={connect:async()=>({query:async(sql,args)=>{
  calls.push({sql,args});
  if(sql===WORLD1_LOCAL_PROOF_SQL)return {rows:[{local}]};
  if(sql.includes('assert_private_factory')){assert.deepEqual(args,[p,a]);return {rows:[{}]};}
  if(sql.includes('AS ready'))return {rows:[{ready:true}]};
  throw Error('Unexpected SQL '+sql);
 },release(){}})};
 return {database,calls};
}
test('ordinary local airline can check both contract types, but a hosted proof cannot',async()=>{
 for(const local of [true,false]){
  const {database,calls}=mockDb(local);
  const lease=createPrivateFactoryLeaseHandler({verifyUserToken,database,enabled:true,generalLocal:true});
  const loan=createLocalFactoryCreditHandler({verifyUserToken,database,enabled:true,generalLocal:true});
  const l=await lease(req(fleet,{action:'lease-availability',airlineId:a},true));
  const c=await loan(req(credit,{action:'credit-availability',airlineId:a}));
  assert.equal(l.status,local?200:403);assert.equal(c.status,local?200:403);
  if(local){assert.deepEqual(await l.json(),{airlineId:a,available:true});assert.deepEqual(await c.json(),{airlineId:a,available:true});assert.ok(calls.every(x=>!x.sql.includes('count(*)')&&!x.sql.includes('NOT EXISTS(SELECT 1 FROM airlinerra_game.private_factory_credit_contracts')));}
  else assert.equal(calls.length,2);
 }
});
test('existing localhost routes dispatch cash, lease, credit to local handlers without hosted Edge fallback',async()=>{
 const seen=[];const receive=name=>async r=>{seen.push([name,(await r.json()).action]);return Response.json({ok:true});};
 const h=createLiveReadOnlyPreviewHandler({allowPrivateFactoryPurchase:true,allowPrivateFactoryLease:true,allowPrivateFactoryCredit:true,localWorld1Handler:receive('canonical'),localFleetHandler:receive('fleet'),localLeaseHandler:receive('lease'),localCreditHandler:receive('credit'),fetchImpl:()=>{throw Error('Hosted fallback forbidden');}});
 for(const [path,body] of [[fleet,{action:'acquire-auto',airlineId:a,offerId:o,requestId:p}],[fleet,{action:'lease-availability',airlineId:a}],[credit,{action:'credit-availability',airlineId:a}],[fleet,{action:'list',airlineId:a}]]){
  assert.equal((await h(req(path,body))).status,200);
 }
 assert.deepEqual(seen,[['fleet','acquire-auto'],['lease','lease-availability'],['credit','credit-availability'],['fleet','list']]);
});
test('local lifecycle timer takes database proof before invoking the clock-driven cycle',async()=>{
 const {startLocalWorld1AcquisitionCycle}=await import('../server/local-world1-acquisition-cycle.mjs');
 for(const local of [false,true]){
  const calls=[];
  let resolve;const done=new Promise(r=>resolve=r);
  const stop=startLocalWorld1AcquisitionCycle({database:{connect:async()=>({query:async sql=>{
   calls.push(sql);return sql===WORLD1_LOCAL_PROOF_SQL?{rows:[{local}]}:{rows:[{result:{status:'cycle_checked'}}]};
  },release(){}})},onResult:resolve});
  const result=await done;stop();
  assert.equal(result.status,local?'cycle_checked':'local_cycle_unavailable');
  assert.equal(calls.length,local?2:1);
 }
});
