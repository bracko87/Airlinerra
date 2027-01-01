/** Localhost-only Airlinerra bridge. Normal built-site preview uses the same
 * authenticated Supabase game API as production, but ONLY for allowed reads and limited owner-checked edits.
 * A direct PostgreSQL adapter requires an explicit developer opt-in and private
 * credentials in the server environment; never expose either to the browser.
 */
import {createCanonicalGameApi,CANONICAL_GAME_API_PATHS} from '../../server/canonical-game-api.mjs';
import {validateFlightSchedulePayload,createFlightScheduleHandler} from '../../server/flight-schedule-service.mjs';
import {validCabinRequest} from '../../server/cabin-services-service.mjs';
import {validatePlayerDraftRequest} from '../../server/player-drafts-service.mjs';
import {createLocalFactoryCreditHandler} from '../../server/private-factory-credit-service.mjs';
import {startLocalWorld1AcquisitionCycle} from '../../server/local-world1-acquisition-cycle.mjs';
import {assertWorld1LocalDatabase,validWorld1LocalDatabaseUrl} from '../../server/local-world1-acquisition-proof.mjs';
import {createPrivateFactoryLeaseHandler} from '../../server/private-factory-lease-service.mjs';
import {createHostedAuthVerifier} from '../../server/hosted-auth-verifier.mjs';
import {createFleetAcquisitionHandler,validateFleetAcquisitionRequest} from '../../server/fleet-acquisition-service.mjs';
import {parseOfficeRequest,AIRPORT_OFFICE_API_PATH} from '../../server/airport-office-http-handler.mjs';
import {AIRLINERRA_INVITED_TESTER_PUBLIC_SETTINGS} from '../invited-tester-public-settings.mjs';
export const REAL_PLAYER_PATHS=CANONICAL_GAME_API_PATHS;
const REF='hwllkabgzaynalahvkpz';
const ORIGIN='http://localhost:5188';
const AUTH_URL='https://'+REF+'.supabase.co';
const AIRLINE_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CREDIT_PATH='/api/v1/player/factory-credit';
const FLEET_READ_PATH='/api/v1/player/fleet-acquisition';
const SCHEDULE_READ_PATH='/api/v1/player/flight-schedule-drafts';
const CABIN_SETTINGS_PATH='/api/v1/player/cabin-services';
const WORKSPACE_DRAFTS_PATH='/api/v1/player/workspace-drafts';
const GROUP2_LOCATION_PATH='/api/v1/player/group2-location-plans';
// The HTTP server must route these dedicated read-only proxy endpoints before
// it tries the static dist/ directory. Canonical game API paths alone do not
// contain the two dedicated Edge APIs.
export const LOCAL_PLAYER_API_PATHS=Object.freeze([
 ...CANONICAL_GAME_API_PATHS,CREDIT_PATH,FLEET_READ_PATH,SCHEDULE_READ_PATH,CABIN_SETTINGS_PATH,
 WORKSPACE_DRAFTS_PATH
]);
/** The local gateway never forwards payment, schedule reservation,
 * delivery update, payments or operational state-changing command.
 */
export function allowedLocalOwnerRead(pathname,payload){
 if(pathname===CABIN_SETTINGS_PATH)return validCabinRequest(payload);
 if(pathname===WORKSPACE_DRAFTS_PATH)return validatePlayerDraftRequest(payload);
 if(pathname!==FLEET_READ_PATH&&pathname!==SCHEDULE_READ_PATH)return false;
 if(!payload||typeof payload!=='object'||Array.isArray(payload)||
    typeof payload.action!=='string'||!AIRLINE_ID.test(payload.airlineId||''))return false;
 if(payload.action==='list'||(pathname===SCHEDULE_READ_PATH&&payload.action==='aircraft-calendar'))
  return Object.keys(payload).length===2 &&
   Object.keys(payload).every(x=>x==='action'||x==='airlineId');
 if(pathname===SCHEDULE_READ_PATH&&payload.action==='route-cancellation-preview')
  return validateFlightSchedulePayload(payload);
 if(pathname===SCHEDULE_READ_PATH&&['aircraft-reliability','aircraft-history','maintenance-provider-quotes','maintenance-job-status'].includes(payload.action))
  return validateFlightSchedulePayload(payload);
 // New and used marketplace discovery and individual aircraft details are read-only.
 // The deployed Edge service independently validates airline ownership and the
 // selected listing ID. Bid writes are validated separately from this read allowlist.
 if(pathname===FLEET_READ_PATH&&
    ['list-used','used-detail'].includes(payload.action))
  return validateFleetAcquisitionRequest(payload);
 // Cabin layouts are owner-only reads, saved planning drafts or non-binding
 // refit quotes; none can install seats, book maintenance or debit funds.
 if(pathname===FLEET_READ_PATH&&['cabin-overview','cabin-save-draft','cabin-save-model-design',
  'cabin-prepare-quote','cabin-quote-status','cabin-refit-availability'].includes(payload.action))
  return validateFleetAcquisitionRequest(payload);
 // Maintenance preview is read-only. Never accept a client-selected cost or site.
 if(pathname===FLEET_READ_PATH&&['maintenance-preview','storage-overview','storage-destinations','storage-cost-preview'].includes(payload.action))
  return validateFleetAcquisitionRequest(payload);
 // Nickname edits are harmless owner-verified metadata updates; never allow
 // purchase, delivery, schedule activation or any other fleet write here.
 if(pathname===FLEET_READ_PATH&&payload.action==='update-nickname')
  return validateFleetAcquisitionRequest(payload);
 // Explicitly allow ONLY an authenticated, owner-checked, pre-operational
 // planning-draft save. The deployed Edge function revalidates everything.
 // Slot reservations, normal schedule writes and commercial operations
 // remain forbidden through localhost.
 // Owner-checked, read-only route details: no activation, sales or ledger writes.
 if(pathname===SCHEDULE_READ_PATH&&['fee-preview','operational-bookings','booking-window-preview',
  'demand-preview','route-connections','route-rights-status','route-maintenance-readiness','route-financials','route-forecast'].includes(payload.action))
  return validateFlightSchedulePayload(payload);
 if(pathname===SCHEDULE_READ_PATH&&
    ['plan-save','operational-create'].includes(payload.action))
  return validateFlightSchedulePayload(payload);
 if(pathname===SCHEDULE_READ_PATH&&payload.action==='slot-check'){
  // Server input is validated again. The only non-list action allowed here
  // uses a STABLE, read-only database preflight function.
  const names=['action','airlineId','aircraftInventoryId','originAirportKey',
   'destinationAirportKey','referenceDepartureUtc','referenceArrivalUtc',
   'weeklySchedule','departureStand','arrivalStand','existingId'];
  return Object.keys(payload).every(k=>names.includes(k)) &&
   AIRLINE_ID.test(payload.aircraftInventoryId||'') &&
   Array.isArray(payload.weeklySchedule) && payload.weeklySchedule.length<=7 &&
   typeof payload.originAirportKey==='string' &&
   typeof payload.destinationAirportKey==='string' &&
   typeof payload.referenceDepartureUtc==='string' &&
   typeof payload.referenceArrivalUtc==='string';
 }
 return false;
}
/** Validate private, owner-resolved Group 2 planned location requests, never active offices. */
export function validGroup2LocationPlanRequest(payload){
 if(!payload||typeof payload!=='object'||Array.isArray(payload)||
    payload.worldId!==1||!['list','save','remove'].includes(payload.action))
  return false;
 const keys=Object.keys(payload);
 if(payload.action==='list')return keys.length===2 &&
  keys.every(k=>k==='action'||k==='worldId');
 const airport=typeof payload.airportKey==='string'&&
  /^OURAIRPORTS:[1-9][0-9]{0,18}$/.test(payload.airportKey);
 if(!airport)return false;
 if(payload.action==='remove')return keys.length===3 &&
  keys.every(k=>['action','worldId','airportKey'].includes(k));
 return keys.length===4 && keys.every(k=>['action','worldId','airportKey','type'].includes(k))&&
  ['future_hq','hub','station'].includes(payload.type);
}
export function validLocalAirportOfficeRequest(payload){
 try{
  if(!payload||typeof payload!=='object'||Array.isArray(payload))return false;
  const value=parseOfficeRequest(JSON.stringify(payload));
  return value.worldId===1&&Object.keys(value).length===Object.keys(payload).length;
 }catch{return false;}
}
export function validConnectionUrl(value){
 try{
  const u=new URL(value);
  if(!['postgres:','postgresql:'].includes(u.protocol)||!u.password||
     u.pathname!=='/postgres')return false;
  if(u.hostname==='db.'+REF+'.supabase.co')return u.username==='postgres';
  return u.hostname.endsWith('.pooler.supabase.com')&&
     u.username.endsWith('.'+REF);
 }catch{return false;}
}
// Opt-in localhost-only proxy to authenticated Edge readers and planning drafts.
// No DB password, fake catalog, payment or operational activation.
export function allowedLocalRoutineMaintenanceBooking(pathname,payload){
 return pathname===SCHEDULE_READ_PATH&&payload?.action==='maintenance-provider-book'&&['daily','weekly'].includes(payload.checkCode)&&typeof payload.startUtc==='string'&&validateFlightSchedulePayload(payload);
}
export function createLiveReadOnlyPreviewHandler({fetchImpl=globalThis.fetch,allowRoutineMaintenanceBookings=false,allowPrivateFactoryPurchase=false,allowPrivateFactoryLease=false,allowPrivateFactoryCredit=false,allowRouteCancellation=false,localFleetHandler=null,localLeaseHandler=null,localCreditHandler=null,localWorld1Handler=null,localScheduleHandler=null}={}){
 const allowed=new Set([
  '/api/v1/player/overview',
  '/api/v1/player/airports',
  '/api/v1/player/prepared-airports',
  GROUP2_LOCATION_PATH,
  AIRPORT_OFFICE_API_PATH,
  '/api/v1/player/airport-profile',
  '/api/v1/player/aircraft-library',
  '/api/v1/player/noise-curfew-check',
  '/api/v1/player/licenses',
  '/api/v1/player/holding-status',
  FLEET_READ_PATH,
  CREDIT_PATH,
  SCHEDULE_READ_PATH,
  CABIN_SETTINGS_PATH,
  WORKSPACE_DRAFTS_PATH,
  '/api/v1/onboarding/context'
 ]);
 const error=(status,why)=>{
  console.warn('Airlinerra local protected gateway:',status,why);
  return new Response(JSON.stringify({error:why}),{
   status,headers:{'content-type':'application/json','cache-control':'no-store'}
  });
 };
 return async request=>{
  if(!(request instanceof Request))return error(400,'Invalid request');
  const url=new URL(request.url);
  if(url.origin!==ORIGIN||request.headers.get('origin')!==ORIGIN)
   return error(403,'Local browser required');
  if(!allowed.has(url.pathname)||url.search||request.method!=='POST')
   return error(403,'Local preview operation not allowed');
  const token=request.headers.get('authorization')||'';
  if(!/^Bearer [A-Za-z0-9._~-]{16,8192}$/.test(token))
   return error(401,'Verified session required');
  if(request.headers.get('content-type')!=='application/json')
   return error(415,'JSON only');
  let body;
  try{
   body=await request.text();
   if(new TextEncoder().encode(body).length>(url.pathname===WORKSPACE_DRAFTS_PATH?32768:url.pathname===CABIN_SETTINGS_PATH?16384:2048))
    return error(413,'Request too large');
  }catch{return error(400,'Invalid body')}
  if(url.pathname===CREDIT_PATH){
   if(!allowPrivateFactoryCredit)return error(403,'LOCAL_PRIVATE_FACTORY_CREDIT_DISABLED');
   let x;try{x=JSON.parse(body)}catch{return error(400,'Invalid credit request');}
   if(!x||typeof x!=='object'||Array.isArray(x)||(localWorld1Handler?!AIRLINE_ID.test(x.airlineId||''):x.airlineId!=='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1')||!(localWorld1Handler?['credit-availability','acquire-credit','quote-payoff','settle-credit']:['credit-availability','acquire-credit']).includes(x.action))return error(403,'Private credit only');
   // The dedicated hosted endpoint validates exact keys, UUIDs, terms and owner.
  }
  let privateLease=false;
  if([FLEET_READ_PATH,SCHEDULE_READ_PATH,CABIN_SETTINGS_PATH,WORKSPACE_DRAFTS_PATH,GROUP2_LOCATION_PATH,
   AIRPORT_OFFICE_API_PATH].includes(url.pathname)){
   let payload;
   try{payload=JSON.parse(body);}catch{return error(400,'Invalid JSON body')}
   const routeCancellation=url.pathname===SCHEDULE_READ_PATH&&payload?.action==='route-cancellation-confirm';
   if(routeCancellation&&!allowRouteCancellation)
    return error(403,'LOCAL_ROUTE_CANCELLATION_DISABLED');
   const validCancellation=routeCancellation&&allowRouteCancellation&&validateFlightSchedulePayload(payload);
   const routineBooking=allowedLocalRoutineMaintenanceBooking(url.pathname,payload);
   if(url.pathname===FLEET_READ_PATH&&['lease-availability','acquire-lease'].includes(payload?.action)){
    const order=payload.action==='acquire-lease';
    const keys=order?['action','airlineId','offerId','requestId']:['action','airlineId'];
    if(!allowPrivateFactoryLease||(localWorld1Handler?!AIRLINE_ID.test(payload.airlineId||''):payload.airlineId!=='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1'))return error(403,'LOCAL_PRIVATE_FACTORY_LEASE_DISABLED');
    if(Object.keys(payload).length!==keys.length||!Object.keys(payload).every(k=>keys.includes(k))||
       (order&&(!AIRLINE_ID.test(payload.offerId||'')||!AIRLINE_ID.test(payload.requestId||''))))return error(400,'Invalid lease request');
    privateLease=true;
   }
   // No special airline or artificial limit: only exact bid payloads pass.
   // The server independently verifies world release, player ownership and escrow.
   const transferAction=url.pathname===FLEET_READ_PATH&&['transfer-destinations','transfer-select','transfer-confirm'].includes(payload?.action);
   if(transferAction&&(!localWorld1Handler||!localFleetHandler||!validateFleetAcquisitionRequest(payload)))return error(403,'LOCAL_HYBRID_TRANSFER_REQUIRED');
   const usedBid=url.pathname===FLEET_READ_PATH&&payload?.action==='bid-used'&&validateFleetAcquisitionRequest(payload);
   const privatePurchase=url.pathname===FLEET_READ_PATH&&['acquire-auto','acquire-bulk'].includes(payload?.action)&&(localWorld1Handler||payload.airlineId==='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1')&&validateFleetAcquisitionRequest(payload);
   if(privatePurchase&&!allowPrivateFactoryPurchase)return error(403,'LOCAL_PRIVATE_FACTORY_PURCHASE_DISABLED');
   if(routineBooking&&!allowRoutineMaintenanceBookings)return error(403,'LOCAL_MAINTENANCE_BOOKINGS_DISABLED');
   if(!(transferAction||usedBid||privateLease||validCancellation||privatePurchase&&allowPrivateFactoryPurchase||routineBooking&&allowRoutineMaintenanceBookings|| (url.pathname===GROUP2_LOCATION_PATH?validGroup2LocationPlanRequest(payload):
     url.pathname===AIRPORT_OFFICE_API_PATH?validLocalAirportOfficeRequest(payload):
     allowedLocalOwnerRead(url.pathname,payload))))
    return error(403,'Local preview only allows verified reads and pre-operational planning drafts');
   body=JSON.stringify(payload);
  }
  try{
   // Use the checked-out fleet service only AFTER the existing localhost policy
   // has validated the request. Never fall back to hosted on a local failure.
   if(localWorld1Handler&&url.pathname===CREDIT_PATH){
    if(!localCreditHandler)return error(503,'LOCAL_CREDIT_BACKEND_REQUIRED');
    return localCreditHandler(new Request(url,{method:'POST',headers:{origin:ORIGIN,authorization:token,'content-type':'application/json'},body}));
   }
   const localHandler=url.pathname===FLEET_READ_PATH?(privateLease?localLeaseHandler:localFleetHandler):null;
   if(localHandler){
    const result=await localHandler(new Request(ORIGIN+FLEET_READ_PATH,{
     method:'POST',headers:{origin:'https://airlinerra.com','x-airlinerra-route':FLEET_READ_PATH,
      authorization:token,'content-type':'application/json'},body
    }));
    if(!result.ok)console.warn('Airlinerra local fleet backend:',url.pathname,'HTTP',result.status);
    return result;
   }
   if(localWorld1Handler&&url.pathname===SCHEDULE_READ_PATH&&localScheduleHandler){
    const action=JSON.parse(body).action;
    if(['aircraft-calendar','aircraft-history','aircraft-reliability'].includes(action))return localScheduleHandler(new Request(url,{method:'POST',headers:{origin:'https://airlinerra.com','x-airlinerra-route':SCHEDULE_READ_PATH,authorization:token,'content-type':'application/json'},body}));
   }
   if(localWorld1Handler){
    // No requests fall back to hosted Edge in isolated World 1 mode.
    if(url.pathname===FLEET_READ_PATH)return error(503,'LOCAL_FLEET_BACKEND_REQUIRED');
    return localWorld1Handler(new Request(url,{method:'POST',headers:{origin:ORIGIN,authorization:token,'content-type':'application/json'},body}));
   }
   const edge=url.pathname===CREDIT_PATH?'airlinerra-private-factory-credit':privateLease?'airlinerra-private-factory-lease':url.pathname==='/api/v1/player/airport-profile'?'airlinerra-airport-profile':
     url.pathname==='/api/v1/player/aircraft-library'?'airlinerra-aircraft-library':
     url.pathname==='/api/v1/player/noise-curfew-check'?'airlinerra-noise-curfew-check':
     url.pathname===FLEET_READ_PATH?'airlinerra-fleet-acquisition':
     url.pathname===SCHEDULE_READ_PATH?'airlinerra-flight-schedule-drafts':
     url.pathname===CABIN_SETTINGS_PATH?'airlinerra-cabin-services':
     url.pathname===WORKSPACE_DRAFTS_PATH?'airlinerra-player-workspace-drafts':'airlinerra-game';
   const postEdge=(name,payload)=>fetchImpl(AUTH_URL+'/functions/v1/'+name,{
    method:'POST',headers:{
     apikey:AIRLINERRA_INVITED_TESTER_PUBLIC_SETTINGS.publishableKey,
     authorization:token,'x-airlinerra-route':url.pathname,
     origin:'https://airlinerra.com','content-type':'application/json'
    },body:payload,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)
   });
   const response=await postEdge(edge,body);
   if(!response.ok)console.warn('Airlinerra shared game API:',url.pathname,'HTTP',response.status);
   const type=response.headers.get('content-type')||'';
   if(!type.includes('application/json'))return error(503,'Invalid game response');
   const bytes=await response.arrayBuffer();
   if(bytes.byteLength>2000000)return error(503,'Game response too large');
   // The existing hosted lease endpoint authenticates the owner and expiry,
   // but its availability query still uses the former one-contract cap.
   // Only the confirmed Panonian pilot may preview its second slot. Verify the
   // exact held first aircraft against a fresh owner-scoped hosted fleet read.
   // Never override a denial/error, never infer from a partial list, and never
   // retry a write: the hosted order function rechecks the authoritative DB cap.
   if(privateLease&&response.status===200&&JSON.parse(body).action==='lease-availability'){
    const access=JSON.parse(new TextDecoder().decode(bytes));
    const airlineId=JSON.parse(body).airlineId;
    if(access.airlineId===airlineId&&access.available===false){
     const fleetResponse=await postEdge('airlinerra-fleet-acquisition',JSON.stringify({action:'list',airlineId}));
     if(fleetResponse.status===200&&(fleetResponse.headers.get('content-type')||'').includes('application/json')){
      const fleetBytes=await fleetResponse.arrayBuffer();
      if(fleetBytes.byteLength<=2000000){
       const snapshot=JSON.parse(new TextDecoder().decode(fleetBytes));
       const records=snapshot.fleet;
       if(snapshot.airlineId===airlineId&&Array.isArray(records)&&records.length<250&&
          records.every(a=>a&&AIRLINE_ID.test(a.id||'')&&['owned','leased'].includes(a.ownershipType))&&
          new Set(records.map(a=>a.id)).size===records.length){
        const leased=records.filter(a=>a.ownershipType==='leased'||a.acquisitionType==='lease');
        if(leased.length===1&&leased[0].id==='d0f38c5a-2b36-4754-b278-7c2b3b57b1c9'&&
           leased[0].ownershipType==='leased'&&leased[0].acquisitionType==='lease'&&
           leased[0].fleetStatus==='stored'&&leased[0].deliveryStatus==='awaiting_delivery'){
         return Response.json({airlineId,available:true},{headers:{'cache-control':'no-store'}});
        }
       }
      }
     }
    }
   }
   return new Response(bytes,{status:response.status,headers:{
    'content-type':'application/json','cache-control':'no-store'
   }});
  }catch{return error(503,'LOCAL_GAME_API_UNAVAILABLE')}
 };
}
export async function makeRealLocalPlayerHandler({
  env=process.env,loadPg=()=>import('pg'),
  fetchImpl=globalThis.fetch
}={}){
 if(env.AIRLINERRA_LOCAL_WORLD1_DATABASE_URL){
  const url=env.AIRLINERRA_LOCAL_WORLD1_DATABASE_URL;
  if(!validWorld1LocalDatabaseUrl(url))throw Error('World 1 rehearsal requires postgres on 127.0.0.1 and database airlinerra_world1_local');
  const sdk=await loadPg(),Pool=sdk.Pool||sdk.default?.Pool;
  if(typeof Pool!=='function')throw Error('PostgreSQL driver unavailable');
  const database=new Pool({connectionString:url,ssl:false,max:2,connectionTimeoutMillis:5000,idleTimeoutMillis:10000});
  let c;
  try{c=await database.connect();await assertWorld1LocalDatabase(c);}
  catch(error){c?.release();await database.end();throw Error('World 1 local database not prepared');}
  c.release();
  if(env.AIRLINERRA_LOCAL_WORLD1_CYCLE==='1')startLocalWorld1AcquisitionCycle({database,populated:env.AIRLINERRA_LOCAL_WORLD1_POPULATED==='1',onResult:r=>{if(r.status!=='cycle_checked'&&r.status!=='cycle_busy')console.warn('Airlinerra local acquisition cycle:',r.status);}});
  const verifyUserToken=createHostedAuthVerifier({publishableKey:AIRLINERRA_INVITED_TESTER_PUBLIC_SETTINGS.publishableKey,fetchImpl});
  return createLiveReadOnlyPreviewHandler({fetchImpl,allowPrivateFactoryPurchase:true,allowPrivateFactoryLease:true,allowPrivateFactoryCredit:true,
   localFleetHandler:createFleetAcquisitionHandler({verifyUserToken,database,generalLocal:true}),
   localLeaseHandler:createPrivateFactoryLeaseHandler({verifyUserToken,database,enabled:true,generalLocal:true}),
   localCreditHandler:createLocalFactoryCreditHandler({verifyUserToken,database,enabled:true,generalLocal:true}),
   localScheduleHandler:createFlightScheduleHandler({verifyUserToken,database,localWorld1ReadOnly:true}),
   localWorld1Handler:createCanonicalGameApi({enabled:true,origin:ORIGIN,verifyUserToken,database,localWorld1:true})});
 }
 // Read-only Edge proxy is the default, including ordinary npm run preview.
 // Database mode is opt-in and never selected merely because credentials exist.
 if(env.AIRLINERRA_LOCAL_USE_DATABASE!=='1'){
  let localFleetHandler=null,localLeaseHandler=null;
  const localFleet=env.AIRLINERRA_LOCAL_FLEET_BACKEND==='1';
  const localLease=env.AIRLINERRA_LOCAL_LEASE_BACKEND==='1'&&env.AIRLINERRA_LOCAL_PRIVATE_FACTORY_LEASE==='1';
  if(localFleet||localLease){
   const url=env.AIRLINERRA_LOCAL_DATABASE_URL;
   if(!validConnectionUrl(url)||new URL(url).search||new URL(url).hash)
    throw Error('Local fleet backend requires an Airlinerra private database URL without query parameters');
   const sdk=await loadPg();
   const Pool=sdk.Pool||sdk.default?.Pool;
   if(typeof Pool!=='function')throw Error('PostgreSQL driver unavailable');
   const database=new Pool({connectionString:url,ssl:{rejectUnauthorized:true},
    max:2,connectionTimeoutMillis:5000,idleTimeoutMillis:10000});
   const verifyUserToken=createHostedAuthVerifier({
    publishableKey:AIRLINERRA_INVITED_TESTER_PUBLIC_SETTINGS.publishableKey,fetchImpl
   });
   if(localFleet)localFleetHandler=createFleetAcquisitionHandler({verifyUserToken,database});
   if(localLease)localLeaseHandler=createPrivateFactoryLeaseHandler({verifyUserToken,database,enabled:true});
  }
  return createLiveReadOnlyPreviewHandler({fetchImpl,localFleetHandler,localLeaseHandler,allowRoutineMaintenanceBookings:env.AIRLINERRA_LOCAL_MAINTENANCE_BOOKINGS==='1',allowRouteCancellation:env.AIRLINERRA_LOCAL_ROUTE_CANCELLATION==='1',allowPrivateFactoryPurchase:env.AIRLINERRA_LOCAL_PRIVATE_FACTORY_PURCHASE==='1',allowPrivateFactoryLease:env.AIRLINERRA_LOCAL_PRIVATE_FACTORY_LEASE==='1',allowPrivateFactoryCredit:env.AIRLINERRA_LOCAL_PRIVATE_FACTORY_CREDIT==='1'});
 }
 const url=env.AIRLINERRA_LOCAL_DATABASE_URL;
 if(!validConnectionUrl(url))return async()=>new Response(JSON.stringify({
  error:'Authenticated game-data service needs private PostgreSQL configuration.'
 }),{status:503,headers:{'content-type':'application/json','cache-control':'no-store'}});
 const sdk=await loadPg();
 const Pool=sdk.Pool||sdk.default?.Pool;
 if(typeof Pool!=='function')throw Error('PostgreSQL driver unavailable');
 const database=new Pool({
  connectionString:url,ssl:{rejectUnauthorized:true},
  max:2,connectionTimeoutMillis:5000,idleTimeoutMillis:10000
 });
 const verifyUserToken=async token=>{
  const response=await fetchImpl(AUTH_URL+'/auth/v1/user',{
   method:'GET',headers:{
    apikey:AIRLINERRA_INVITED_TESTER_PUBLIC_SETTINGS.publishableKey,
    authorization:'Bearer '+token,accept:'application/json'
   },cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)
  });
  if(!response.ok)throw Error('Hosted identity not verified');
  const user=await response.json();
  return {user,error:null};
 };
 return createCanonicalGameApi({
  enabled:true,airportOfficeDraftsEnabled:true,origin:ORIGIN,verifyUserToken,database,
  documentPaths:{terms:'/terms.html',privacy:'/privacy.html'}
 });
}

