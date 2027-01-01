import test from 'node:test';
import assert from 'node:assert/strict';
import {PLAYER_READ_SQL,LOCAL_WORLD1_AIRLINES_SQL,LOCAL_DASHBOARD_SQL,createPlayerReadHandler} from '../server/player-read-service.mjs';
import {makeRealLocalPlayerHandler} from '../website/dev-scripts/real-player-read-gateway.mjs';
import {WORLD1_LOCAL_PROOF_SQL} from '../server/local-world1-acquisition-proof.mjs';

const origin='http://localhost:5188';
const player='00000000-0000-4000-8000-000000000003';
const airline='00000000-0000-4000-8000-000000000004';
const token='verified-test-token-1234567';
const user={id:player,email_confirmed_at:'2026-01-01T00:00:00Z'};
const request=()=>new Request(origin+'/api/v1/player/overview',{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},body:'{}'});
function database(local){
 const calls=[];
 return {calls,connect:async()=>({query:async(sql,args)=>{
  calls.push(sql);
  if(sql===WORLD1_LOCAL_PROOF_SQL)return {rows:[{local:true}]};
  if(sql===PLAYER_READ_SQL.worlds)return {rows:[1,2,3].map(id=>({id,name:'World '+id,state:'active'}))};
  if(sql===PLAYER_READ_SQL.countries)return {rows:[{country_iso:'RS',airport_count:1}]};
  // Model the actual bootstrap schema: auth.users has only id.
  if(local&&/auth\.users|owner_premium_email_reservations/.test(sql))throw Object.assign(Error('Missing auth columns'),{code:'42703'});
  if(sql===(local?LOCAL_WORLD1_AIRLINES_SQL:PLAYER_READ_SQL.airlines)){
   assert.deepEqual(args,[player]);
   return {rows:[{id:airline,world_id:1,name:'Panonian',cash_usd:'492024688',test_aircraft:[],complimentary_premium:!local}]};
  }
  if(sql===LOCAL_DASHBOARD_SQL){assert.deepEqual(args,[airline]);return {rows:[{aircraftCount:17,activeRoutes:1,airportsServed:2,completedFlights:2,passengersTransported:'77',cargoTonnes:'0'}]};}
  if(sql===PLAYER_READ_SQL.ledger){assert.deepEqual(args,[airline]);return {rows:[]};}
  throw Error('Unexpected SQL');
 },release(){}})};
}
test('isolated World 1 gateway loads owner airline with UUID-only auth snapshot',async()=>{
 const db=database(true);
 const handler=await makeRealLocalPlayerHandler({
  env:{AIRLINERRA_LOCAL_WORLD1_DATABASE_URL:'postgresql://postgres:pw@127.0.0.1:5432/airlinerra_world1_local'},
  loadPg:async()=>({Pool:class {connect(){return db.connect();}}}),
  fetchImpl:async(url,options)=>{
   assert.ok(url.endsWith('/auth/v1/user'));assert.equal(options.headers.authorization,'Bearer '+token);
   return Response.json(user);
  }
 });
 const response=await handler(request());assert.equal(response.status,200);
 const result=await response.json();assert.equal(result.airlines[0].name,'Panonian');assert.equal(result.airlines[0].cashUsd,'492024688');
 assert.equal(result.airlines[0].premiumUnlimited,undefined);assert.equal(result.operationalStats.aircraftCount,17);
 assert.ok(db.calls.includes(LOCAL_WORLD1_AIRLINES_SQL));assert.ok(!db.calls.includes(PLAYER_READ_SQL.airlines));
});
test('existing hosted-style query preserves verified premium entitlement and owner scope',async()=>{
 const db=database(false);
 const handler=createPlayerReadHandler({enabled:true,origin,database:db,verifyUserToken:async()=>({user})});
 const response=await handler(request());assert.equal(response.status,200);
 assert.equal((await response.json()).airlines[0].premiumUnlimited,true);
 assert.ok(db.calls.includes(PLAYER_READ_SQL.airlines));
});
test('invalid Auth remains rejected before accessing player data',async()=>{
 const db=database(true);
 const handler=createPlayerReadHandler({enabled:true,origin,database:db,localWorld1:true,verifyUserToken:async()=>({user:null})});
 assert.equal((await handler(request())).status,401);assert.deepEqual(db.calls,[]);
});
