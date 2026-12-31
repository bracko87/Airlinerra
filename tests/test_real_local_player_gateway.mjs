import test from 'node:test';
import assert from 'node:assert/strict';
import {makeRealLocalPlayerHandler,validConnectionUrl,createLiveReadOnlyPreviewHandler,LOCAL_PLAYER_API_PATHS} from '../website/dev-scripts/real-player-read-gateway.mjs';
import {PLAYER_READ_SQL} from '../server/player-read-service.mjs';
import {createCanonicalGameApi,CANONICAL_GAME_API_PATHS} from '../server/canonical-game-api.mjs';
import {createRegistrationReadinessHandler,REGISTRATION_READINESS_SQL} from '../server/registration-readiness.mjs';

const REF='hwllkabgzaynalahvkpz';
const connection='postgresql://postgres.'+REF+':fake-password@aws-0-eu-central-1.pooler.supabase.com:5432/postgres';
const id='550e8400-e29b-41d4-a716-446655440000';
const token='a'.repeat(32);
const base='http://localhost:5188';
const request=(body={},url='/api/v1/player/overview',auth=token,origin=base)=>
 new Request(base+url,{method:'POST',headers:{
  origin,'content-type':'application/json',authorization:'Bearer '+auth
 },body:JSON.stringify(body)});

test('local player gateway rejects absent or unrelated database credentials',async()=>{
 assert.equal(validConnectionUrl(connection),true);
 for(const candidate of ['','postgresql://postgres:password@evil.com/postgres',
 'postgresql://postgres.other:password@aws-0-eu-central-1.pooler.supabase.com:5432/postgres',
 'postgresql://postgres:password@db.other.supabase.co:5432/postgres',
 'postgresql://postgres.'+REF+'@aws-0-eu-central-1.pooler.supabase.com:5432/postgres'])
 assert.equal(validConnectionUrl(candidate),false,candidate);
 let forwarded=0;
 const handler=await makeRealLocalPlayerHandler({
  env:{},loadPg:async()=>{throw Error('PG must not load for ordinary local preview')},
  fetchImpl:async(url,options)=>{
   forwarded++;
   assert.equal(url,'https://'+REF+'.supabase.co/functions/v1/airlinerra-game');
   assert.equal(options.headers['x-airlinerra-route'],'/api/v1/player/overview');
   return new Response(JSON.stringify({worlds:[],countries:[],airlines:[]}),{
    status:200,headers:{'content-type':'application/json'}
   });
  }
 });
 assert.equal((await handler(request())).status,200);
 assert.equal(forwarded,1);
 assert.equal((await handler(request({},'/api/v1/airlines'))).status,403);
 const missingDb=await makeRealLocalPlayerHandler({
  env:{AIRLINERRA_LOCAL_USE_DATABASE:'1'},
  loadPg:async()=>{throw Error('PG must not load without explicit valid connection')}
 });
 assert.equal((await missingDb(request())).status,503);
});
test('localhost Holding and Licences requests are forwarded to the authenticated read-only game API',async()=>{
 const calls=[];
 const holding={
  worlds:[{airlineId:'550e8400-e29b-41d4-a716-446655440000',
   worldId:1,minimumDays:60,remainingDays:49,earliestDate:'2026-12-28',
   registrationOpen:false}],
  holdingFormationAvailable:false,subsidiaryCreationAvailable:false,
  treasuryTransfersAvailable:false,ageBasis:'elapsed_calendar_days_since_airline_registration'
 };
 const handler=await makeRealLocalPlayerHandler({
  env:{},loadPg:async()=>{throw Error('Local database credentials must not be required');},
  fetchImpl:async(url,options)=>{
   calls.push(options.headers['x-airlinerra-route']);
   assert.equal(url,'https://'+REF+'.supabase.co/functions/v1/airlinerra-game');
   assert.equal(options.method,'POST');
   assert.equal(options.headers.origin,'https://airlinerra.com');
   assert.equal(options.headers.authorization,'Bearer '+token);
   assert.ok(['\/api/v1\/player\/holding-status','\/api/v1\/player\/licenses'].includes(options.headers['x-airlinerra-route']));
   return new Response(JSON.stringify(
    options.headers['x-airlinerra-route']==='/api/v1/player/holding-status'
     ?holding:{referenceOnly:true,applicationsAvailable:false,licenses:[]}
   ),{status:200,headers:{'content-type':'application/json'}});
  }
 });
 const holdingResponse=await handler(request({},'/api/v1/player/holding-status'));
 assert.equal(holdingResponse.status,200);
 const holdingData=await holdingResponse.json();
 assert.equal(holdingData.worlds[0].earliestDate,'2026-12-28');
 assert.equal(holdingData.worlds[0].remainingDays,49);
 assert.equal(holdingData.holdingFormationAvailable,false);
 const licensesResponse=await handler(request({},'/api/v1/player/licenses'));
 assert.equal(licensesResponse.status,200);
 assert.equal((await licensesResponse.json()).referenceOnly,true);
 assert.deepEqual(calls,['/api/v1/player/holding-status','/api/v1/player/licenses']);
 for(const blocked of ['/api/v1/airlines','/api/v1/holding/create','/api/v1/player/holding-transfer']){
  assert.equal((await handler(request({},blocked))).status,403,blocked);
 }
 assert.equal((await handler(request({},'/api/v1/player/holding-status',token,'https://evil.example'))).status,403);
 assert.equal((await handler(request({},'/api/v1/player/holding-status','invalid'))).status,401);
 assert.deepEqual(calls,['/api/v1/player/holding-status','/api/v1/player/licenses'],
  'Reject malformed and write calls before forwarding to Supabase');
});

test('live read adapter verifies hosted identity before using private PostgreSQL',async()=>{
 let connected=0,released=0,queries=[],poolOptions,authCalls=0;
 class Pool{
   constructor(options){poolOptions=options;}
   async connect(){
     connected++;
     return {
       query:async(sql,params)=>{
         queries.push([sql,params]);
         if(sql===PLAYER_READ_SQL.worlds)return {rows:[
          {id:1,name:'World 01',state:'planned'},
          {id:2,name:'World 02',state:'planned'},
          {id:3,name:'World 03',state:'planned'}
         ]};
         if(sql===PLAYER_READ_SQL.countries)return {rows:[{country_iso:'DE',airport_count:3140}]};
         if(sql===PLAYER_READ_SQL.airlines)return {rows:[]};
         throw Error('Unexpected SQL');
       },
       release:()=>{released++;}
     };
   }
 }
 const handler=await makeRealLocalPlayerHandler({
  env:{AIRLINERRA_LOCAL_USE_DATABASE:'1',AIRLINERRA_LOCAL_DATABASE_URL:connection},
  loadPg:async()=>({Pool}),
  fetchImpl:async(url,options)=>{
   authCalls++;
   assert.equal(url,'https://'+REF+'.supabase.co/auth/v1/user');
   assert.equal(options.headers.authorization,'Bearer '+token);
   return new Response(JSON.stringify({id,email:'owner@example.com',
      email_confirmed_at:'2026-10-28T10:00:00Z'}),{
      status:200,headers:{'content-type':'application/json'}});
  }
 });
 assert.equal(poolOptions.max,2);
 assert.equal(poolOptions.ssl.rejectUnauthorized,true);
 const response=await handler(request());
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.worlds.length,3);
 assert.equal(data.airportsTotal,3140);
 assert.deepEqual(data.airlines,[]);
 assert.equal(data.gameplayAvailable,false);
 assert.deepEqual(queries[2][1],[id]);
 assert.equal(authCalls,1);
 assert.equal(connected,1);
 assert.equal(released,1);
 assert.equal((await handler(request({},'/api/v1/player/overview',token,'http://evil.example'))).status,403);
 assert.equal(connected,1);
});
test('unverified hosted identity fails before database connection',async()=>{
 let connected=0;
 const handler=await makeRealLocalPlayerHandler({
  env:{AIRLINERRA_LOCAL_USE_DATABASE:'1',AIRLINERRA_LOCAL_DATABASE_URL:connection},
  loadPg:async()=>({Pool:class {
   async connect(){connected++;throw Error('should not connect');}
  }}),
  fetchImpl:async()=>new Response('Unauthorized',{status:401})
 });
 assert.equal((await handler(request())).status,401);
 assert.equal(connected,0);
});

test('real signup preflight refuses until ALL four independent release conditions hold',async()=>{
 for(const which of ['gate_on','legal_on','world_on','airports_on']){
   let connections=0,releases=0;
   const all={gate_on:true,legal_on:true,world_on:true,airports_on:true};
   all[which]=false;
   const handler=createRegistrationReadinessHandler({database:{connect:async()=>{
     connections++;
     return {query:async sql=>{
       assert.equal(sql,REGISTRATION_READINESS_SQL);
       return {rows:[all]};
     },release:()=>{releases++;}};
   }}});
   const response=await handler(new Request(base+'/api/v1/registration/readiness'));
   assert.equal(response.status,200);
   const data=await response.json();
   assert.equal(data.registrationReady,false,which);
   assert.equal(data.flightsEnabled,false);
   assert.equal(connections,1);
   assert.equal(releases,1);
 }
});
test('release preflight reports ready only when the real database says so',async()=>{
 const handler=createRegistrationReadinessHandler({database:{
  connect:async()=>({query:async()=>({rows:[{
   gate_on:true,legal_on:true,world_on:true,airports_on:true
  }]}),release:()=>{}})
 }});
 const good=await handler(new Request(base+'/api/v1/registration/readiness'));
 assert.equal((await good.json()).registrationReady,true);
 assert.equal((await handler(new Request('http://attacker.test/api/v1/registration/readiness'))).status,403);
 assert.equal((await handler(new Request(base+'/api/v1/registration/readiness?debug=1'))).status,404);
 assert.equal((await handler(request({},'/api/v1/registration/readiness'))).status,405);
});

test('one canonical real API composes the same protected services for localhost and future official host',async()=>{
 assert.ok(CANONICAL_GAME_API_PATHS.includes('/api/v1/airlines'));
 assert.ok(CANONICAL_GAME_API_PATHS.includes('/api/v1/player/overview'));
 assert.ok(CANONICAL_GAME_API_PATHS.includes('/api/v1/player/prepared-airports'));
 assert.ok(LOCAL_PLAYER_API_PATHS.includes('/api/v1/player/prepared-airports'));
 assert.ok(CANONICAL_GAME_API_PATHS.includes('/api/v1/registration/readiness'));
 assert.equal((await createCanonicalGameApi({enabled:false})(request())).status,503);
 const db={connect:async()=>({
  query:async()=>({rows:[]}),release:()=>{}
 })};
 const auth=async()=>({user:{id,email_confirmed_at:'2026-10-28T12:00:00Z'}});
 for(const origin of [base,'https://airlinerra.com']){
  const api=createCanonicalGameApi({enabled:true,origin,
    verifyUserToken:auth,database:db});
  const unknown=await api(new Request(origin+'/api/v1/not-a-route'));
  assert.equal(unknown.status,404);
  const cross=await api(new Request('https://attacker.example/api/v1/airlines'));
  assert.equal(cross.status,403);
  const noToken=await api(new Request(origin+'/api/v1/airlines',{
   method:'POST',headers:{origin,'content-type':'application/json'},body:'{}'
  }));
  assert.equal(noToken.status,401);
 }
 assert.throws(()=>createCanonicalGameApi({
  enabled:true,origin:'https://attacker.example',verifyUserToken:auth,database:db
 }),/Trusted game API config/);
});

test('registered owner can proceed through the same real signup form when the private pilot is ready',async()=>{
 const handler=createRegistrationReadinessHandler({database:{connect:async()=>({
  query:async()=>({rows:[{gate_on:false,legal_on:false,world_on:false,airports_on:true,owner_pilot_on:true}]}),
  release:()=>{}
 })}});
 const result=await handler(new Request(base+'/api/v1/registration/readiness'));
 const payload=await result.json();
 assert.equal(result.status,200);
 assert.equal(payload.registrationReady,false);
 assert.equal(payload.privateOwnerPilotAvailable,true);
 assert.equal(payload.world1RegistrationOpen,false);
});

test('opt-in local World 1 preview proxies only authenticated read requests',async()=>{
 let calls=0;
 const handler=await makeRealLocalPlayerHandler({
  env:{AIRLINERRA_LOCAL_EDGE_READONLY:'1'},
  loadPg:async()=>{throw Error('No private PostgreSQL driver in read-only mode')},
  fetchImpl:async(url,options)=>{
   calls++;
   assert.equal(url,'https://'+REF+'.supabase.co/functions/v1/airlinerra-game');
   assert.equal(options.method,'POST');
   assert.equal(options.headers.authorization,'Bearer '+token);
   assert.equal(options.headers.origin,'https://airlinerra.com');
   assert.ok(['\/api/v1\/onboarding\/context','\/api/v1\/player\/overview'].includes(options.headers['x-airlinerra-route']));
   return new Response(JSON.stringify({worlds:[{worldId:1,name:'Founding World',airports:[]}]}),{
    status:200,headers:{'content-type':'application/json'}
   });
  }
 });
 assert.equal((await handler(request({},'/api/v1/onboarding/context'))).status,200);
 assert.equal((await handler(request({},'/api/v1/player/overview'))).status,200);
 assert.equal((await handler(request({},'/api/v1/airlines'))).status,403);
 assert.equal((await handler(request({},'/api/v1/legal/consents'))).status,403);
 assert.equal((await handler(request({},'/api/v1/player/overview',token,'https://evil.example'))).status,403);
 assert.equal((await handler(request({},'/api/v1/player/overview','bad'))).status,401);
 assert.equal(calls,2);
});

test('normal localhost preview returns the previously registered owner airline from the shared game API',async()=>{
 const airline={
  id:'550e8400-e29b-41d4-a716-446655440000',
  worldId:1,name:'Existing airline',cashUsd:'5000000.00',
  homeAirportKey:'OURAIRPORTS:4610',
  homeAirportName:'Belgrade Nikola Tesla Airport',homeAirportCode:'LYBE'
 };
 let forwarded=0;
 const handler=await makeRealLocalPlayerHandler({
  env:{},loadPg:async()=>{throw Error('Direct database should never be needed')},
  fetchImpl:async(url,options)=>{
   forwarded++;
   assert.equal(options.headers.origin,'https://airlinerra.com');
   assert.equal(options.headers.authorization,'Bearer '+token);
   assert.equal(options.headers['x-airlinerra-route'],'/api/v1/player/overview');
   return new Response(JSON.stringify({worlds:[{id:1,name:'Founding World',state:'planned'}],countries:[],airlines:[airline]}),{
    status:200,headers:{'content-type':'application/json'}
   });
  }
 });
 const response=await handler(request());
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.airlines.length,1);
 assert.equal(data.airlines[0].name,'Existing airline');
 assert.equal(data.airlines[0].homeAirportCode,'LYBE');
 assert.equal(data.airlines[0].cashUsd,'5000000.00');
 assert.equal(forwarded,1);
 assert.equal((await handler(request({},'/api/v1/airlines'))).status,403);
 assert.equal(forwarded,1,'No write may be forwarded through the local read-only preview');
});

test('localhost proxy forwards deployed prepared-airport read only with verified session',async()=>{
 const calls=[];
 const proxy=createLiveReadOnlyPreviewHandler({fetchImpl:async(url,options)=>{
  calls.push({url,route:options.headers['x-airlinerra-route'],body:options.body});
  return new Response(JSON.stringify({
   airports:[{key:'OURAIRPORTS:20581',sourceGroup:'GROUP_2',bookable:false}],
   scope:'prepared_information_only',bookable:false,canActivateFlights:false
  }),{status:200,headers:{'content-type':'application/json'}});
 }});
 const result=await proxy(request({countryIso:'US',search:'Grant',offset:0},'/api/v1/player/prepared-airports'));
 assert.equal(result.status,200);
 const data=await result.json();
 assert.equal(data.scope,'prepared_information_only');
 assert.equal(data.bookable,false);
 assert.equal(data.canActivateFlights,false);
 assert.equal(calls.length,1);
 assert.equal(calls[0].route,'/api/v1/player/prepared-airports');
 assert.equal(calls[0].url,'https://'+REF+'.supabase.co/functions/v1/airlinerra-game');
 assert.ok(LOCAL_PLAYER_API_PATHS.includes('/api/v1/player/prepared-airports'));
 const bad=await proxy(request({},'/api/v1/player/prepared-airports','bad'));
 assert.equal(bad.status,401);
 assert.equal(calls.length,1);
});


test('localhost forwards authenticated aircraft calendar reads only to the schedule Edge service',async()=>{
 const calls=[];
 const path='/api/v1/player/flight-schedule-drafts';
 const calendar={status:'verified_aircraft_calendar',readOnly:true,
  fleet:[{id,registration:'TEST-001'}],events:[{id:'test-flight',aircraftInventoryId:id,kind:'flight',label:'TE101'}]};
 const handler=await makeRealLocalPlayerHandler({env:{},
  loadPg:async()=>{throw Error('Calendar read must not require private local database credentials')},
  fetchImpl:async(url,options)=>{
   calls.push(JSON.parse(options.body));
   assert.equal(url,'https://'+REF+'.supabase.co/functions/v1/airlinerra-flight-schedule-drafts');
   assert.equal(options.headers['x-airlinerra-route'],path);
   assert.equal(options.headers.authorization,'Bearer '+token);
   assert.equal(options.headers.origin,'https://airlinerra.com');
   return new Response(JSON.stringify(calendar),{status:200,headers:{'content-type':'application/json'}});
  }});
 const payload={action:'aircraft-calendar',airlineId:id};
 const response=await handler(request(payload,path));
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),calendar);
 assert.deepEqual(calls,[payload]);
 assert.equal((await handler(request({...payload,extra:true},path))).status,403);
 assert.equal((await handler(request({...payload,airlineId:'invalid'},path))).status,403);
 assert.equal((await handler(request(payload,path,'bad'))).status,401);
 assert.equal((await handler(request(payload,path,token,'https://evil.example'))).status,403);
 assert.equal((await handler(request(payload,'/api/v1/player/fleet-acquisition'))).status,403);
 assert.equal((await handler(request({action:'cancel',airlineId:id},path))).status,403);
 assert.deepEqual(calls,[payload],'Rejected requests must not reach the Edge service');
});

test('owner cash purchase remains scoped and uses the selected local backend, not deployed Edge',async()=>{
 const airlineId='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1';
 const payload={action:'acquire-auto',airlineId,offerId:id,requestId:id};
 let local=0,remote=0;
 const options={localFleetHandler:async req=>{
  local++;
  assert.equal(req.headers.get('origin'),'https://airlinerra.com');
  assert.equal(req.headers.get('x-airlinerra-route'),'/api/v1/player/fleet-acquisition');
  assert.deepEqual(await req.json(),payload);
  return Response.json({registration:'TEST-001'});
 },fetchImpl:async()=>{remote++;throw Error('must not fall back')}};
 const route='/api/v1/player/fleet-acquisition';
 const disabled=createLiveReadOnlyPreviewHandler(options);
 assert.equal((await disabled(request(payload,route))).status,403);
 const enabled=createLiveReadOnlyPreviewHandler({...options,allowPrivateFactoryPurchase:true});
 assert.equal((await enabled(request({...payload,airlineId:id},route))).status,403);
 assert.equal((await enabled(request({...payload,priceUsd:0},route))).status,403);
 assert.equal((await enabled(request(payload,route,token,'https://evil.example'))).status,403);
 assert.equal((await enabled(request(payload,route))).status,200);
 assert.equal(local,1);assert.equal(remote,0);
 const failure=createLiveReadOnlyPreviewHandler({...options,allowPrivateFactoryPurchase:true,
  localFleetHandler:async()=>{throw Error('local database unavailable')}});
 assert.equal((await failure(request(payload,route))).status,503);
 assert.equal(remote,0);
});
test('local source fleet uses real service and fresh confirmed hosted Auth before SQL',async()=>{
 const airlineId='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1';
 const payload={action:'acquire-auto',airlineId,offerId:id,requestId:id};
 const route='/api/v1/player/fleet-acquisition';
 let auth=0,sql=0;
 const env={AIRLINERRA_LOCAL_FLEET_BACKEND:'1',AIRLINERRA_LOCAL_PRIVATE_FACTORY_PURCHASE:'1',AIRLINERRA_LOCAL_DATABASE_URL:connection};
 const handler=await makeRealLocalPlayerHandler({env,loadPg:async()=>({Pool:class{
  constructor(options){assert.equal(options.ssl.rejectUnauthorized,true);}
  async connect(){return {query:async(statement,args)=>{
   sql++;assert.match(statement,/order_new_factory_aircraft_auto_v3/);
   assert.deepEqual(args,[id,airlineId,id,id]);
   throw Object.assign(Error('PRIVATE_FACTORY_PURCHASE_NOT_AUTHORIZED'),{code:'42501'});
  },release(){}};}
 }}),fetchImpl:async(url)=>{
  auth++;assert.equal(url,'https://'+REF+'.supabase.co/auth/v1/user');
  return Response.json({id,email_confirmed_at:'2026-01-01T00:00:00Z',is_anonymous:false});
 }});
 const response=await handler(request(payload,route));
 assert.equal(response.status,403);
 assert.equal((await response.json()).reason,'PRIVATE_FACTORY_PURCHASE_NOT_AUTHORIZED');
 assert.equal(auth,1);assert.equal(sql,1);
 await assert.rejects(makeRealLocalPlayerHandler({env:{...env,AIRLINERRA_LOCAL_DATABASE_URL:''}}),/private database URL/);
});
test('local purchase client preserves actionable authorization and cash errors',async()=>{
 const {createLocalOwnerFleetReaders}=await import('../website/local-owner-fleet-reader.mjs');
 const airlineId='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1';
 for(const [status,body,expected] of [
  [403,{error:'LOCAL_PRIVATE_FACTORY_PURCHASE_DISABLED'},'LOCAL_PRIVATE_FACTORY_PURCHASE_DISABLED'],
  [403,{reason:'PRIVATE_FACTORY_PURCHASE_NOT_AUTHORIZED'},'PRIVATE_FACTORY_PURCHASE_NOT_AUTHORIZED'],
  [403,{error:'Airline not owned by verified player'},'LOCAL_FACTORY_PURCHASE_FORBIDDEN'],
  [409,{reason:'INSUFFICIENT_AIRLINE_CASH'},'FLEET_CONFLICT_INSUFFICIENT_AIRLINE_CASH']
 ]){
  const {fleetClient}=createLocalOwnerFleetReaders({origin:base,auth:{getAccessToken:async()=>token},
   fetchImpl:async()=>Response.json(body,{status})});
  await assert.rejects(fleetClient.acquireAutomatic({airlineId,offerId:id,requestId:id}),new RegExp(expected));
 }
});
