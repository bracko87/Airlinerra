/** Authenticated purchase / lease market for individual airline-owned aircraft.
 * Prices are only those published on the private server, never client-computed.
 */
export const FLEET_ACQUISITION_API_ROUTE='/api/v1/player/fleet-acquisition';
export function createFleetAcquisitionClient({auth,origin,fetchImpl=(...a)=>fetch(...a)}={}){
 if(origin!=='https://airlinerra.com'||typeof auth?.getAccessToken!=='function'||
   typeof fetchImpl!=='function')throw Error('Verified production fleet client required');
 const pending=new Map();
 async function post(payload){
  const token=await auth.getAccessToken();
  if(typeof token!=='string'||token.length<16)throw Error('Verified session required');
  const response=await fetchImpl(origin+FLEET_ACQUISITION_API_ROUTE,{
   method:'POST',
   headers:{'content-type':'application/json',authorization:'Bearer '+token},
   body:JSON.stringify(payload),cache:'no-store',redirect:'error',
   credentials:'omit',mode:'same-origin',referrerPolicy:'no-referrer'
  });
  if(response.status===401)throw Error('FLEET_AUTH_REQUIRED');
  if(response.status===403)throw Error('FLEET_AIRLINE_NOT_OWNED');
  if(response.status===409){
   const error=await response.json().catch(()=>({}));
   throw Error('FLEET_CONFLICT_'+String(error.reason||'ORDER_UNAVAILABLE').replace(/[^A-Z0-9_]/gi,'_').slice(0,100));
  }
  if(!response.ok)throw Error('FLEET_HTTP_'+response.status);
  const data=await response.json();
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Invalid fleet response');
  return data;
 }
 return Object.freeze({
  crewCapacity:airlineId=>post({action:'crew-capacity',airlineId}),
  managementResponsibilities:airlineId=>post({action:'management-responsibilities',airlineId}),
  saveManagementResponsibilities:({airlineId,version,policies})=>post({action:'management-responsibilities-save',airlineId,version,policies}),
  crewHireOverview:airlineId=>post({action:'crew-hire-overview',airlineId}),
  crewHireQuote:({airlineId,baseAirportKey,qualificationGroup,captains,firstOfficers,cabinCrew})=>post({action:'crew-hire-quote',airlineId,baseAirportKey,qualificationGroup,captains,firstOfficers,cabinCrew}),
  crewHireConfirm:({airlineId,baseAirportKey,qualificationGroup,captains,firstOfficers,cabinCrew,requestId,monthlyLimitUsd})=>post({action:'crew-hire-confirm',airlineId,baseAirportKey,qualificationGroup,captains,firstOfficers,cabinCrew,requestId,monthlyLimitUsd}),
  crewSettings:airlineId=>post({action:'crew-settings',airlineId}),
  saveCrewSettings:({airlineId,mode,reservePercent,monthlyBudgetUsd,version})=>post({action:'crew-settings-save',airlineId,mode,reservePercent,monthlyBudgetUsd,version}),
  acknowledgeCrewNotice:({airlineId,aircraftId})=>post({action:'crew-notice-ack',airlineId,aircraftId}),
  list:airlineId=>post({action:'list',airlineId}),
  listUsed:({airlineId,page=0,filterMode='all',search='',manufacturer='',family='',model='',configuration=''})=>
   post({action:'list-used',airlineId,page,filterMode,search,manufacturer,family,model,configuration}),
  usedDetail:({airlineId,listingId})=>post({action:'used-detail',airlineId,listingId}),
  bidUsed:({airlineId,listingId,bidUsd,registration,requestId})=>
   post({action:'bid-used',airlineId,listingId,bidUsd,registration,requestId}),
  confirmStorageBooking:({airlineId,aircraftInventoryId,purpose,destinationAirportKey,departureUtc,expectedCostUsd,requestId})=>post({action:'storage-book-confirm',airlineId,aircraftInventoryId,purpose,destinationAirportKey,departureUtc,expectedCostUsd,requestId}),
  cancelStorageBooking:({airlineId,aircraftInventoryId,requestId})=>post({action:'storage-book-cancel',airlineId,aircraftInventoryId,requestId}),
  storageDestinations:({airlineId,aircraftInventoryId,purpose,search=''})=>post({action:'storage-destinations',airlineId,aircraftInventoryId,purpose,search}),
  storageCostPreview:({airlineId,aircraftInventoryId,purpose,destinationAirportKey,departureUtc})=>post({action:'storage-cost-preview',airlineId,aircraftInventoryId,purpose,destinationAirportKey,departureUtc}),
  storageOverview:(airlineId,aircraftInventoryId)=>post({action:'storage-overview',airlineId,aircraftInventoryId}),
  cabinOverview:airlineId=>post({action:'cabin-overview',airlineId}),
  saveCabinDraft:layout=>post({action:'cabin-save-draft',...layout}),
  saveCabinModelDesign:design=>post({action:'cabin-save-model-design',...design}),
  cabinRefitAvailability:({airlineId,aircraftInventoryId,startUtc})=>post({action:'cabin-refit-availability',airlineId,aircraftInventoryId,startUtc}),
  bookCabinRefit:details=>post({action:'cabin-refit-book',...details}),
  prepareCabinRefitQuote:details=>post({action:'cabin-prepare-quote',...details}),
  cabinRefitQuoteStatus:({airlineId,aircraftInventoryId})=>
   post({action:'cabin-quote-status',airlineId,aircraftInventoryId}),
  maintenancePreview:({airlineId,aircraftInventoryId})=>
   post({action:'maintenance-preview',airlineId,aircraftInventoryId}),
  updateNickname:({airlineId,aircraftInventoryId,nickname})=>
   post({action:'update-nickname',airlineId,aircraftInventoryId,nickname}),
  checkDelivery:({airlineId,orderId})=>post({action:'check-delivery',airlineId,orderId}),
  acquireBulk:async({airlineId,offerId,quantity,requestId})=>{
   if(!Number.isInteger(quantity)||quantity<1||quantity>10)throw Error('Invalid quantity');
   
   const key='bulk|'+airlineId+'|'+offerId+'|'+quantity;
   const id=requestId||pending.get(key)||globalThis.crypto?.randomUUID?.();
   if(!id)throw Error('Secure request ID unavailable');
   pending.set(key,id);
   const result=await post({action:'acquire-bulk',airlineId,offerId,quantity,requestId:id});
   pending.delete(key);
   return result;
  },
  acquireAutomatic:async({airlineId,offerId,requestId})=>{
   const key='auto|'+airlineId+'|'+offerId;
   const id=requestId||pending.get(key)||globalThis.crypto?.randomUUID?.();
   if(typeof id!=='string')throw Error('Secure request ID unavailable');
   pending.set(key,id);
   const reply=await post({action:'acquire-auto',airlineId,offerId,requestId:id});
   pending.delete(key);
   return reply;
  },
  acquire:async({airlineId,offerId,registration,requestId})=>{
   const normalized=String(registration||'').trim().toUpperCase();
   const key=String(airlineId)+'|'+String(offerId)+'|'+normalized;
   const id=requestId||pending.get(key)||globalThis.crypto?.randomUUID?.();
   if(typeof id!=='string')throw Error('Secure request ID unavailable');
   pending.set(key,id);
   const reply=await post({action:'acquire',airlineId,offerId,registration:normalized,requestId:id});
   pending.delete(key);
   return reply;
  }
 });
}
