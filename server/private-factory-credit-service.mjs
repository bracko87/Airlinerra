import {assertWorld1LocalDatabase} from './local-world1-acquisition-proof.mjs';
/** AIR-002 private localhost acquisition API. No hosted route or production registration. */
const AIRLINE='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1';
export const LOCAL_CREDIT_PATH='/api/v1/player/factory-credit';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validUuid=x=>typeof x==='string'&&UUID.test(x);
const reply=(status,body)=>Response.json(body,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
export function createLocalFactoryCreditHandler({verifyUserToken,database,enabled=false,hostedPilot=false,generalLocal=false}={}){
 if(generalLocal&&hostedPilot)throw Error('Local World 1 cannot use hosted pilot mode');
 if(typeof verifyUserToken!=='function'||typeof database?.connect!=='function')throw Error('Protected credit dependencies required');
 return async request=>{
  const url=new URL(request.url);
  const validRoute=hostedPilot?request.headers.get('origin')==='https://airlinerra.com'&&request.headers.get('x-airlinerra-route')===LOCAL_CREDIT_PATH:['http://127.0.0.1:5188','http://localhost:5188','http://127.0.0.1:5189'].includes(url.origin)&&url.pathname===LOCAL_CREDIT_PATH&&request.headers.get('origin')===url.origin;
  if(!validRoute||request.method!=='POST')return reply(403,{error:'Forbidden'});
  if(!enabled)return reply(403,{reason:'PRIVATE_FACTORY_CREDIT_NOT_AUTHORIZED'});
  const token=/^Bearer ([A-Za-z0-9._~-]{16,8192})$/.exec(request.headers.get('authorization')||'')?.[1];
  if(!token)return reply(401,{error:'Verified session required'});
  if(request.headers.get('content-type')!=='application/json')return reply(415,{error:'JSON required'});
  let body;
  try{const raw=await request.arrayBuffer();if(raw.byteLength>1024)return reply(413,{error:'Request too large'});body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));}catch{return reply(400,{error:'Invalid JSON'});}
  if(!body||typeof body!=='object'||Array.isArray(body)||!['credit-availability','acquire-credit','quote-payoff','settle-credit'].includes(body.action))return reply(400,{error:'Invalid credit action'});
  if(generalLocal?!validUuid(body.airlineId):body.airlineId!==AIRLINE)return reply(403,{reason:'PRIVATE_FACTORY_CREDIT_NOT_AUTHORIZED'});
  const availability=body.action==='credit-availability',acquire=body.action==='acquire-credit',settle=body.action==='settle-credit';
  if(hostedPilot&&!acquire&&!availability)return reply(403,{reason:'PRIVATE_CREDIT_DELIVERY_TEST_HOLD'});
  const keys=availability?['action','airlineId']:acquire?['action','airlineId','offerId','requestId','months','expectedPriceCents']:settle?['action','airlineId','orderId','requestId','expectedPaymentCents','expectedPaidMonths']:['action','airlineId','orderId'];
  if(Object.keys(body).length!==keys.length||!Object.keys(body).every(k=>keys.includes(k))||
   (acquire&&(!validUuid(body.offerId)||!validUuid(body.requestId)||![12,24,36,60,120].includes(body.months)||!Number.isSafeInteger(body.expectedPriceCents)||body.expectedPriceCents<10000||body.expectedPriceCents>99999999999999))||
   (!availability&&!acquire&&!validUuid(body.orderId))||(settle&&(!validUuid(body.requestId)||!Number.isSafeInteger(body.expectedPaymentCents)||body.expectedPaymentCents<=0||!Number.isInteger(body.expectedPaidMonths)||body.expectedPaidMonths<0||body.expectedPaidMonths>119)))return reply(400,{error:'Invalid credit request'});
  let client;
  try{
   const verified=await verifyUserToken(token),playerId=verified?.user?.id;
   if(verified?.error||!validUuid(playerId))return reply(401,{error:'Verified session required'});
   client=await database.connect();
   const airlineId=generalLocal?body.airlineId:AIRLINE;
   if(generalLocal)await assertWorld1LocalDatabase(client);
   else if(!hostedPilot){const local=await client.query("SELECT inet_server_addr()='127.0.0.1'::inet AND current_database()='airlinerra_air002_test' AS local");
   if(local.rows?.[0]?.local!==true)return reply(403,{reason:'LOCAL_CREDIT_DATABASE_REQUIRED'});}
   if(availability){
    await client.query('SELECT airlinerra_game.assert_private_factory_credit_owner_v1($1::uuid,$2::uuid)',[playerId,airlineId]);
    const ready=generalLocal?await client.query("SELECT coalesce((SELECT m.release_state='live' AND w.state='active' AND w.opens_at<=clock_timestamp() FROM airlinerra_game.aircraft_market_control_v1 m JOIN public.airlinerra_game_worlds w ON w.id=m.world_id WHERE m.world_id=1),false) AS ready"):await client.query('SELECT NOT EXISTS(SELECT 1 FROM airlinerra_game.private_factory_credit_contracts_v1 WHERE airline_id=$1::uuid) AS ready',[airlineId]);
    return reply(200,{airlineId,available:ready.rows?.[0]?.ready===true});
   }
   if(!acquire){
    const result=settle?await client.query('SELECT airlinerra_game.settle_private_factory_credit_v1($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6::integer) AS result',[playerId,airlineId,body.orderId,body.requestId,body.expectedPaymentCents,body.expectedPaidMonths]):await client.query('SELECT airlinerra_game.quote_private_factory_credit_payoff_v1($1::uuid,$2::uuid,$3::uuid) AS result',[playerId,airlineId,body.orderId]);
    const receipt=result.rows?.[0]?.result;
    if(result.rowCount!==1||typeof receipt?.status!=='string')return reply(503,{error:'Payoff not confirmed'});
    return reply(['quoted','settled','already_settled'].includes(receipt.status)?200:409,receipt);
   }
   const result=await client.query('SELECT airlinerra_game.order_private_factory_credit_v1($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::bigint) AS result',[playerId,airlineId,body.offerId,body.requestId,body.months,body.expectedPriceCents]);
   const receipt=result.rows?.[0]?.result;
   if(result.rowCount!==1||receipt?.transactionType!=='credit'||!validUuid(receipt.orderId)||!validUuid(receipt.aircraftInventoryId)||typeof receipt.registration!=='string'||receipt.contractMonths!==body.months||receipt.canActivateFlight!==false)return reply(503,{error:'Credit not confirmed'});
   return reply(200,receipt);
  }catch(err){
   if(err?.code==='42501')return reply(403,{reason:'PRIVATE_FACTORY_CREDIT_NOT_AUTHORIZED'});
   if(err?.code==='22023')return reply(400,{reason:'INVALID_FACTORY_CREDIT_TERMS'});
   if(err?.code==='23505')return reply(409,{reason:'ACQUISITION_CONFLICT'});
   if(err?.code==='P0001'){
    const known=['INSUFFICIENT_AIRLINE_CASH','ACQUISITION_IDEMPOTENCY_KEY_REUSED','NEW_AIRCRAFT_MODEL_NOT_ELIGIBLE','AIRCRAFT_MARKET_NOT_OPEN','FACTORY_STOCK_UNAVAILABLE','FACTORY_CAPACITY_UNAVAILABLE','FACTORY_CREDIT_PRICE_CHANGED','INVALID_FACTORY_CREDIT_TERMS'];
    return reply(409,{reason:known.includes(err.message)?err.message:'ORDER_UNAVAILABLE'});
   }
   return reply(503,{error:'Private credit unavailable'});
  }finally{try{client?.release()}catch{}}
 };
}

