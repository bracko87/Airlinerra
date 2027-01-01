/** Safe localhost preview reader for actual company-owned/leased fleet.
 * This uses the signed-in session and the protected same-origin proxy.
 * The proxy forwards reads, owner-verified planning drafts and non-binding refit quotes.
 * All acquisition, cancellation, delivery, slot reservation, flight activation and payments
 * remain unavailable in localhost preview.
 */
const LOCAL_ORIGIN='http://localhost:5188';
const FLEET_PATH='/api/v1/player/fleet-acquisition';
const CREDIT_PATH='/api/v1/player/factory-credit';
const SCHEDULE_PATH='/api/v1/player/flight-schedule-drafts';
export function createLocalOwnerFleetReaders({auth,origin,fetchImpl=globalThis.fetch}={}){
 if(origin!==LOCAL_ORIGIN||typeof auth?.getAccessToken!=='function'||
    typeof fetchImpl!=='function')throw Error('Verified localhost session required');
 async function read(path,body){
  const token=await auth.getAccessToken();
  if(typeof token!=='string'||token.length<16)throw Error('Verified session required');
  const response=await fetchImpl(LOCAL_ORIGIN+path,{
   method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
   body:JSON.stringify(body),mode:'same-origin',credentials:'omit',
   cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'
  });
  if(path===FLEET_PATH&&['acquire-auto','acquire-bulk','acquire-lease','bid-used'].includes(body?.action)){
   if(response.status===403){
    const denial=await response.json().catch(()=>null);
    if(denial?.error==='LOCAL_PRIVATE_FACTORY_LEASE_DISABLED'||denial?.reason==='PRIVATE_FACTORY_LEASE_NOT_AUTHORIZED')throw Error('PRIVATE_FACTORY_LEASE_NOT_AUTHORIZED');
    if(denial?.error==='LOCAL_PRIVATE_FACTORY_PURCHASE_DISABLED')throw Error('LOCAL_PRIVATE_FACTORY_PURCHASE_DISABLED');
    if(denial?.reason==='PRIVATE_FACTORY_PURCHASE_NOT_AUTHORIZED')throw Error('PRIVATE_FACTORY_PURCHASE_NOT_AUTHORIZED');
    throw Error('LOCAL_FACTORY_PURCHASE_FORBIDDEN');
   }
   if(response.status===409){
    const conflict=await response.json().catch(()=>null);
    const reason=typeof conflict?.reason==='string'&&/^[A-Z][A-Z0-9_]{2,100}$/.test(conflict.reason)?conflict.reason:'ORDER_UNAVAILABLE';
    throw Error('FLEET_CONFLICT_'+reason);
   }
  }
  if(response.status===403&&body?.action==='maintenance-provider-book'){
   const denial=await response.json().catch(()=>null);
   if(denial?.error==='LOCAL_MAINTENANCE_BOOKINGS_DISABLED')throw Error('LOCAL_MAINTENANCE_BOOKINGS_DISABLED');
   throw Error('LOCAL_MAINTENANCE_BOOKING_FORBIDDEN');
  }
  if(response.status===409&&path===SCHEDULE_PATH){
   const error=await response.json().catch(()=>null);
   const reason=typeof error?.reason==='string'&&
    /^[A-Z][A-Z0-9_]{2,100}$/.test(error.reason)?
     error.reason:'SCHEDULE_RESTRICTION_BLOCKED';
   const conflict=Error('SCHEDULE_CONFLICT_'+reason);
   if(body?.action==='operational-create'&&Array.isArray(error?.blockingRequirements))
    conflict.operationalBlockers=error.blockingRequirements.filter(x=>
     typeof x==='string'&&/^[A-Z][A-Z0-9_]{3,100}$/.test(x)).slice(0,16);
   throw conflict;
  }
  if(path===CREDIT_PATH&&!response.ok){const denial=await response.json().catch(()=>null);throw Error(String(denial?.reason||denial?.status||'CREDIT_UNAVAILABLE'));}
  if(!response.ok)throw Error('LOCAL_AIRLINERRA_API_HTTP_'+response.status);
  const result=await response.json();
  if(!result||typeof result!=='object'||Array.isArray(result))
   throw Error('Invalid airline aircraft response');
  return result;
 }
 const pendingAutomaticOrders=new Map();
 const fleetClient=Object.freeze({
  creditAvailability:async airlineId=>{
   if(typeof airlineId!=='string'||!airlineId)return false;
   try{const r=await read(CREDIT_PATH,{action:'credit-availability',airlineId});return r?.available===true&&r.airlineId===airlineId;}catch{return false;}
  },
  acquireCredit:async({airlineId,offerId,months,expectedPriceCents})=>{
   const key='credit|'+airlineId+'|'+offerId+'|'+months+'|'+expectedPriceCents;
   const requestId=pendingAutomaticOrders.get(key)||globalThis.crypto?.randomUUID?.();
   if(!requestId)throw Error('Secure request ID unavailable');
   pendingAutomaticOrders.set(key,requestId);
   const r=await read(CREDIT_PATH,{action:'acquire-credit',airlineId,offerId,months,expectedPriceCents,requestId});
   if(r.transactionType!=='credit'||!r.orderId||!r.registration||!r.aircraftInventoryId)throw Error('Invalid credit receipt');
   pendingAutomaticOrders.delete(key);return r;
  },
  quoteCreditPayoff:({airlineId,orderId})=>read(CREDIT_PATH,{action:'quote-payoff',airlineId,orderId}),
  settleCredit:async({airlineId,orderId,expectedPaymentCents,expectedPaidMonths})=>{
   const key='payoff|'+airlineId+'|'+orderId+'|'+expectedPaymentCents+'|'+expectedPaidMonths;
   const requestId=pendingAutomaticOrders.get(key)||globalThis.crypto?.randomUUID?.();
   if(!requestId)throw Error('Secure request ID unavailable');
   pendingAutomaticOrders.set(key,requestId);
   const r=await read(CREDIT_PATH,{action:'settle-credit',airlineId,orderId,expectedPaymentCents,expectedPaidMonths,requestId});
   if(!['settled','already_settled'].includes(r.status))throw Error('Payoff not confirmed');
   pendingAutomaticOrders.delete(key);return r;
  },
  leaseAvailability:async airlineId=>{
   if(typeof airlineId!=='string'||!airlineId)return false;
   try{const result=await read(FLEET_PATH,{action:'lease-availability',airlineId});return result?.available===true&&result.airlineId===airlineId;}catch{return false;}
  },
  acquireLease:async({airlineId,offerId,requestId})=>{
   if(typeof airlineId!=='string'||!airlineId)throw Error('PRIVATE_FACTORY_LEASE_NOT_AUTHORIZED');
   const key='lease|'+airlineId+'|'+offerId;
   const id=requestId||pendingAutomaticOrders.get(key)||globalThis.crypto?.randomUUID?.();
   if(!id)throw Error('Secure request ID unavailable');
   pendingAutomaticOrders.set(key,id);
   const result=await read(FLEET_PATH,{action:'acquire-lease',airlineId,offerId,requestId:id});
   if(result?.transactionType!=='lease'||!result.aircraftInventoryId||!result.registration)throw Error('Invalid lease receipt');
   pendingAutomaticOrders.delete(key);
   return result;
  },
  acquireBulk:async({airlineId,offerId,quantity,requestId})=>{
   if(!Number.isInteger(quantity)||quantity<1||quantity>10)throw Error('Invalid quantity');
   if(typeof airlineId!=='string'||!airlineId)throw Error('PRIVATE_FACTORY_PURCHASE_NOT_AUTHORIZED');
   const key='bulk|'+airlineId+'|'+offerId+'|'+quantity;
   const id=requestId||pendingAutomaticOrders.get(key)||globalThis.crypto?.randomUUID?.();
   if(!id)throw Error('Secure request ID unavailable');
   pendingAutomaticOrders.set(key,id);
   const result=await read(FLEET_PATH,{action:'acquire-bulk',airlineId,offerId,quantity,requestId:id});
   pendingAutomaticOrders.delete(key);
   return result;
  },
  acquireAutomatic:async({airlineId,offerId,requestId})=>{
   if(typeof airlineId!=='string'||!airlineId)throw Error('PRIVATE_FACTORY_PURCHASE_NOT_AUTHORIZED');
   const key=airlineId+'|'+offerId;
   const id=requestId||pendingAutomaticOrders.get(key)||globalThis.crypto?.randomUUID?.();
   if(!id)throw Error('Secure request ID unavailable');
   pendingAutomaticOrders.set(key,id);
   const result=await read(FLEET_PATH,{action:'acquire-auto',airlineId,offerId,requestId:id});
   pendingAutomaticOrders.delete(key);
   return result;
  },
  list:airlineId=>read(FLEET_PATH,{action:'list',airlineId}),
  transferDestinations:({airlineId,orderId,search})=>read(FLEET_PATH,{action:'transfer-destinations',airlineId,orderId,search}),
  selectTransferDestination:({airlineId,orderId,destinationAirportKey})=>read(FLEET_PATH,{action:'transfer-select',airlineId,orderId,destinationAirportKey}),
  confirmTransfer:({airlineId,orderId,destinationAirportKey})=>read(FLEET_PATH,{action:'transfer-confirm',airlineId,orderId,destinationAirportKey}),

  listUsed:({airlineId,page=0,filterMode='all',search='',manufacturer='',family='',model='',configuration=''})=>
   read(FLEET_PATH,{action:'list-used',airlineId,page,filterMode,search,manufacturer,family,model,configuration}),
  // Same owner-verified individual-airframe detail as the production client.
  // The market release and transactional ownership checks remain authoritative.
  usedDetail:({airlineId,listingId})=>read(FLEET_PATH,{action:'used-detail',airlineId,listingId}),
  bidUsed:({airlineId,listingId,bidUsd,registration,requestId})=>
   read(FLEET_PATH,{action:'bid-used',airlineId,listingId,bidUsd,registration,requestId}),
  storageDestinations:({airlineId,aircraftInventoryId,purpose,search=''})=>read(FLEET_PATH,{action:'storage-destinations',airlineId,aircraftInventoryId,purpose,search}),
  storageCostPreview:({airlineId,aircraftInventoryId,purpose,destinationAirportKey,departureUtc})=>read(FLEET_PATH,{action:'storage-cost-preview',airlineId,aircraftInventoryId,purpose,destinationAirportKey,departureUtc}),
  storageOverview:(airlineId,aircraftInventoryId)=>read(FLEET_PATH,{action:'storage-overview',airlineId,aircraftInventoryId}),
  cabinOverview:airlineId=>read(FLEET_PATH,{action:'cabin-overview',airlineId}),
  cabinRefitAvailability:({airlineId,aircraftInventoryId,startUtc})=>read(FLEET_PATH,{action:'cabin-refit-availability',airlineId,aircraftInventoryId,startUtc}),
  saveCabinDraft:layout=>read(FLEET_PATH,{action:'cabin-save-draft',...layout}),
  prepareCabinRefitQuote:details=>read(FLEET_PATH,{action:'cabin-prepare-quote',...details}),
  cabinRefitQuoteStatus:({airlineId,aircraftInventoryId})=>
   read(FLEET_PATH,{action:'cabin-quote-status',airlineId,aircraftInventoryId}),
  maintenancePreview:({airlineId,aircraftInventoryId})=>
   read(FLEET_PATH,{action:'maintenance-preview',airlineId,aircraftInventoryId}),
  updateNickname:({airlineId,aircraftInventoryId,nickname})=>
   read(FLEET_PATH,{action:'update-nickname',airlineId,aircraftInventoryId,nickname})
 });
 const scheduler=Object.freeze({
  list:airlineId=>read(SCHEDULE_PATH,{action:'list',airlineId}),
  aircraftCalendar:airlineId=>read(SCHEDULE_PATH,{action:'aircraft-calendar',airlineId}),
  operationalBookings:({airlineId,scheduleId})=>read(SCHEDULE_PATH,{action:'operational-bookings',airlineId,scheduleId}),
  bookingWindowPreview:({airlineId,scheduleId})=>read(SCHEDULE_PATH,{action:'booking-window-preview',airlineId,scheduleId}),
  routeMaintenanceReadiness:({airlineId,scheduleId})=>read(SCHEDULE_PATH,{action:'route-maintenance-readiness',airlineId,scheduleId}),
  routeRightsStatus:({airlineId,originAirportKey,destinationAirportKey})=>read(SCHEDULE_PATH,{action:'route-rights-status',airlineId,originAirportKey,destinationAirportKey}),
  routeConnections:({airlineId,scheduleId})=>read(SCHEDULE_PATH,{action:'route-connections',airlineId,scheduleId}),
  demandPreview:({airlineId,scheduleId,month})=>read(SCHEDULE_PATH,{action:'demand-preview',airlineId,scheduleId,month}),
  routeFinancials:({airlineId,scheduleId,loadPercent=100,parkingMinutes=180})=>read(SCHEDULE_PATH,{action:'route-financials',airlineId,scheduleId,loadPercent,parkingMinutes}),
  routeForecast:({airlineId,aircraftInventoryId,originAirportKey,destinationAirportKey,departureStand,arrivalStand,parkingMinutes,loadPercent=50,economyFareUsd=null})=>
   read(SCHEDULE_PATH,{action:'route-forecast',airlineId,aircraftInventoryId,originAirportKey,destinationAirportKey,departureStand,arrivalStand,parkingMinutes,loadPercent,economyFareUsd}),
  routeCancellationPreview:({airlineId,scheduleId,mode,occurrenceId=null})=>read(SCHEDULE_PATH,{action:'route-cancellation-preview',airlineId,scheduleId,mode,occurrenceId}),
  routeCancellationConfirm:({airlineId,scheduleId,mode,occurrenceId=null,effectiveUtc,quote,requestId})=>
   read(SCHEDULE_PATH,{action:'route-cancellation-confirm',airlineId,scheduleId,mode,occurrenceId,effectiveUtc,quote,requestId}),
  aircraftReliability:({airlineId,aircraftInventoryId})=>read(SCHEDULE_PATH,{action:'aircraft-reliability',airlineId,aircraftInventoryId}),
  aircraftHistory:({airlineId,aircraftInventoryId})=>read(SCHEDULE_PATH,{action:'aircraft-history',airlineId,aircraftInventoryId}),
  maintenanceProviderQuotes:({airlineId,aircraftInventoryId,checkCode,airportKey=null})=>read(SCHEDULE_PATH,{action:'maintenance-provider-quotes',airlineId,aircraftInventoryId,checkCode,airportKey}),
  maintenanceJobStatus:({airlineId,aircraftInventoryId})=>read(SCHEDULE_PATH,{action:'maintenance-job-status',airlineId,aircraftInventoryId}),
  // Explicit manual confirmation; the local gateway forwards ONLY daily/weekly
  // reservations when the developer has opted into actual live-game changes.
  maintenanceProviderBook:({airlineId,aircraftInventoryId,checkCode,airportKey,providerKey,startUtc})=>read(SCHEDULE_PATH,{action:'maintenance-provider-book',airlineId,aircraftInventoryId,checkCode,airportKey,providerKey,startUtc}),
  operationalCreate:({airlineId,aircraftInventoryId,flightNumber,originAirportKey,
   destinationAirportKey,weeklySchedule,departureStand=null,arrivalStand='terminal',
   turnaroundMinutes,fares,service,launchDelayDays=0,
   referenceDepartureUtc=null,referenceArrivalUtc=null})=>
    read(SCHEDULE_PATH,{action:'operational-create',airlineId,aircraftInventoryId,
     flightNumber,originAirportKey,destinationAirportKey,weeklySchedule,
     departureStand,arrivalStand,turnaroundMinutes,fares,service,launchDelayDays,
     referenceDepartureUtc,referenceArrivalUtc}),
  planSave:({airlineId,aircraftInventoryId,flightNumber,originAirportKey,
   destinationAirportKey,weeklySchedule,departureStand=null,arrivalStand='terminal',
   turnaroundMinutes,fares,service,launchDelayDays=0,
   referenceDepartureUtc=null,referenceArrivalUtc=null})=>
    read(SCHEDULE_PATH,{action:'plan-save',airlineId,aircraftInventoryId,
     flightNumber,originAirportKey,destinationAirportKey,weeklySchedule,
     departureStand,arrivalStand,turnaroundMinutes,fares,service,launchDelayDays,
     referenceDepartureUtc,referenceArrivalUtc}),
  feePreview:({airlineId,aircraftInventoryId,originAirportKey,destinationAirportKey,
   departureStand='terminal',arrivalStand='terminal',parkingMinutes=60})=>
    read(SCHEDULE_PATH,{action:'fee-preview',airlineId,aircraftInventoryId,
     originAirportKey,destinationAirportKey,departureStand,arrivalStand,parkingMinutes}),
  slotCheck:args=>read(SCHEDULE_PATH,{action:'slot-check',
   airlineId:args?.airlineId,aircraftInventoryId:args?.aircraftInventoryId,
   originAirportKey:args?.originAirportKey,
   destinationAirportKey:args?.destinationAirportKey,
   referenceDepartureUtc:args?.referenceDepartureUtc,
   referenceArrivalUtc:args?.referenceArrivalUtc,
   weeklySchedule:args?.weeklySchedule,
   departureStand:args?.departureStand||'terminal',
   arrivalStand:args?.arrivalStand||'terminal',
   ...(args?.existingId?{existingId:args.existingId}:{})
  })
 });
 return Object.freeze({fleetClient,scheduler});
}

