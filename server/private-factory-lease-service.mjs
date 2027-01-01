import {assertWorld1LocalDatabase} from './local-world1-acquisition-proof.mjs';
/** Dedicated private lease endpoint. Cash purchase, catalog and fleet reads stay on their existing service. */
const AIRLINE='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1';
const ROUTE='/api/v1/player/fleet-acquisition';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validUuid=x=>typeof x==='string'&&UUID.test(x);
const reply=(status,body)=>Response.json(body,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
export function createPrivateFactoryLeaseHandler({verifyUserToken,database,enabled=false,generalLocal=false}={}){
 if(typeof verifyUserToken!=='function'||typeof database?.connect!=='function')throw Error('Protected lease dependencies required');
 return async request=>{
  if(request.method!=='POST'||request.headers.get('origin')!=='https://airlinerra.com'||request.headers.get('x-airlinerra-route')!==ROUTE)return reply(403,{error:'Forbidden'});
  if(!enabled)return reply(403,{reason:'PRIVATE_FACTORY_LEASE_NOT_AUTHORIZED'});
  const token=/^Bearer ([A-Za-z0-9._~-]{16,8192})$/.exec(request.headers.get('authorization')||'')?.[1];
  if(!token)return reply(401,{error:'Verified session required'});
  if(request.headers.get('content-type')!=='application/json')return reply(415,{error:'JSON required'});
  let body;
  try{const raw=await request.arrayBuffer();if(raw.byteLength>1024)return reply(413,{error:'Request too large'});body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));}catch{return reply(400,{error:'Invalid JSON'});}
  if(!body||typeof body!=='object'||Array.isArray(body)||!['lease-availability','acquire-lease'].includes(body.action))return reply(400,{error:'Invalid lease action'});
  if(generalLocal?!validUuid(body.airlineId):body.airlineId!==AIRLINE)return reply(403,{reason:'PRIVATE_FACTORY_LEASE_NOT_AUTHORIZED'});
  const order=body.action==='acquire-lease', keys=order?['action','airlineId','offerId','requestId']:['action','airlineId'];
  if(Object.keys(body).length!==keys.length||!Object.keys(body).every(k=>keys.includes(k))||(order&&(!validUuid(body.offerId)||!validUuid(body.requestId))))return reply(400,{error:'Invalid lease request'});
  let client;
  try{
   const verified=await verifyUserToken(token),playerId=verified?.user?.id;
   if(verified?.error||!validUuid(playerId))return reply(401,{error:'Verified session required'});
   client=await database.connect();
   if(generalLocal)await assertWorld1LocalDatabase(client);
   const airlineId=generalLocal?body.airlineId:AIRLINE;
   await client.query('SELECT airlinerra_game.assert_private_factory_lease_owner_v1($1::uuid,$2::uuid)',[playerId,airlineId]);
   if(!order){
    const ready=generalLocal?await client.query("SELECT coalesce((SELECT m.release_state='live' AND m.lease_enabled AND w.state='active' AND w.opens_at<=clock_timestamp() FROM airlinerra_game.aircraft_market_control_v1 m JOIN public.airlinerra_game_worlds w ON w.id=m.world_id WHERE m.world_id=1),false) AS ready"):await client.query("SELECT to_regprocedure('airlinerra_game.order_private_factory_lease_v1(uuid,uuid,uuid,uuid)') IS NOT NULL AND (SELECT count(*) FROM airlinerra_game.private_factory_lease_contracts_v1 WHERE airline_id=$1::uuid)<2 AS ready",[airlineId]);
    return reply(200,{airlineId,available:ready.rows?.[0]?.ready===true});
   }
   const result=await client.query('SELECT airlinerra_game.order_private_factory_lease_v1($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result',[playerId,airlineId,body.offerId,body.requestId]);
   const receipt=result.rows?.[0]?.result;
   if(result.rowCount!==1||receipt?.transactionType!=='lease'||!validUuid(receipt.aircraftInventoryId)||typeof receipt.registration!=='string')return reply(503,{error:'Lease not confirmed'});
   return reply(200,receipt);
  }catch(err){
   if(err?.code==='42501')return reply(403,{reason:err.message==='PRIVATE_FACTORY_LEASE_TEST_LIMIT_REACHED'?err.message:'PRIVATE_FACTORY_LEASE_NOT_AUTHORIZED'});
   if(err?.code==='23505')return reply(409,{reason:'AIRCRAFT_REGISTRATION_ALREADY_TAKEN'});
   if(err?.code==='P0001'){
    const known=['INSUFFICIENT_AIRLINE_CASH','ACQUISITION_IDEMPOTENCY_KEY_REUSED','NEW_AIRCRAFT_MODEL_NOT_ELIGIBLE','AIRCRAFT_MARKET_NOT_OPEN','FACTORY_STOCK_UNAVAILABLE','FACTORY_CAPACITY_UNAVAILABLE','INVALID_FACTORY_LEASE_TERMS','AIRCRAFT_REGISTRATION_EXHAUSTED'];
    return reply(409,{reason:known.includes(err.message)?err.message:'ORDER_UNAVAILABLE'});
   }
   return reply(503,{error:'Private leasing unavailable'});
  }finally{try{client?.release()}catch{}}
 };
}

