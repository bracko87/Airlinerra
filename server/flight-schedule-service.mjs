/**
 * Protected Airlinerra server-owned flight schedule DRAFT API.
 * The owner/aircraft/curfew gate is executed atomically INSIDE PostgreSQL.
 * There is intentionally no flight activation write. Never trust browser owner IDs.
 */
import {SEVEN_DAY_WINDOW_SQL} from './section9-seven-day-window.mjs';
export const FLIGHT_SCHEDULE_API_ROUTE='/api/v1/player/flight-schedule-drafts';
const ORIGIN='https://airlinerra.com';
const TOKEN=/^Bearer ([A-Za-z0-9._~-]{16,8192})$/u;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const AIRPORT=/^(?:OURAIRPORTS:[1-9][0-9]{0,18}|FICTIONAL:fictional:[A-Z]{2}:[A-Z0-9]{2,8})$/u;
const UTC=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u;
const HHMM=/^([01]\d|2[0-3]):[0-5]\d$/u;
const BASE_FIELDS=new Set(['action','airlineId']);
const SAVE_FIELDS=new Set([...BASE_FIELDS,'aircraftInventoryId','flightNumber',
 'originAirportKey','destinationAirportKey','referenceDepartureUtc','referenceArrivalUtc',
 'weeklySchedule','existingId','departureStand','arrivalStand']);
const PLAN_FIELDS=new Set([...BASE_FIELDS,'aircraftInventoryId','flightNumber',
 'originAirportKey','destinationAirportKey','weeklySchedule','departureStand',
 'arrivalStand','turnaroundMinutes','fares','service','launchDelayDays',
 'referenceDepartureUtc','referenceArrivalUtc']);
const PLAN_DELETE_FIELDS=new Set([...BASE_FIELDS,'planId']);
const ROUTE_CANCEL_PREVIEW_FIELDS=new Set([...BASE_FIELDS,'scheduleId','mode','occurrenceId']);
const ROUTE_CANCEL_CONFIRM_FIELDS=new Set([...ROUTE_CANCEL_PREVIEW_FIELDS,'effectiveUtc','quote','requestId']);
const SLOT_FIELDS=new Set([...BASE_FIELDS,'aircraftInventoryId','originAirportKey',
 'destinationAirportKey','referenceDepartureUtc','referenceArrivalUtc','weeklySchedule',
 'existingId','departureStand','arrivalStand']);
const ROUNDTRIP_FIELDS=new Set([...BASE_FIELDS,'aircraftInventoryId',
 'originAirportKey','destinationAirportKey','referenceDepartureUtc','referenceArrivalUtc',
 'returnDepartureUtc','returnArrivalUtc','weeklySchedule','returnWeeklySchedule',
 'departureStand','arrivalStand','returnDepartureStand','returnArrivalStand',
 'turnaroundMinutes']);
const ROUNDTRIP_CREATE_FIELDS=new Set([...ROUNDTRIP_FIELDS,'outboundFlightNumber',
 'returnFlightNumber']);
const ROUNDTRIP_STAGE_FIELDS=new Set([...ROUNDTRIP_CREATE_FIELDS,'requestKey','outboundFareUsd','returnFareUsd']);
const CHECK_FIELDS=new Set([...BASE_FIELDS,'scheduleId']);
const COMMISSIONING_FIELDS=new Set([...BASE_FIELDS,'aircraftInventoryId']);
const MAINTENANCE_JOB_FIELDS=new Set([...COMMISSIONING_FIELDS,'checkCode']);
const MAINTENANCE_QUOTE_FIELDS=new Set([...MAINTENANCE_JOB_FIELDS,'airportKey']);
const MAINTENANCE_PROVIDER_BOOK_FIELDS=new Set([...MAINTENANCE_QUOTE_FIELDS,'providerKey','startUtc']);
const RELOCATION_BOOK_FIELDS=new Set([...MAINTENANCE_PROVIDER_BOOK_FIELDS,'expectedTotalUsd','requestKey']);
const RELOCATION_CANCEL_FIELDS=new Set([...COMMISSIONING_FIELDS,'tripId']);
const RELOCATION_RECOVERY_FIELDS=new Set([...RELOCATION_CANCEL_FIELDS,'startUtc']);
const MAINTENANCE_POLICY_FIELDS=new Set([...MAINTENANCE_QUOTE_FIELDS,'providerKey','enabled','maxCostUsd','allowRelocation','maxTripCostUsd']);
const DEMAND_FIELDS=new Set([...CHECK_FIELDS,'month']);
const FINANCIAL_FIELDS=new Set([...CHECK_FIELDS,'loadPercent','parkingMinutes']);
const FEE_PREVIEW_FIELDS=new Set([...BASE_FIELDS,'aircraftInventoryId','originAirportKey',
 'destinationAirportKey','departureStand','arrivalStand','parkingMinutes']);
const ROUTE_FORECAST_FIELDS=new Set([...FEE_PREVIEW_FIELDS,'loadPercent','economyFareUsd']);
const ROTATION_FIELDS=new Set([...CHECK_FIELDS,'startDate','days']);
const CREW_PLAN_FIELDS=new Set([...CHECK_FIELDS,'crewId','weeklyEntry','decision']);
const CREW_HIRE_FIELDS=new Set([...CHECK_FIELDS,'candidateSlot']);
const FARE_SAVE_FIELDS=new Set([...CHECK_FIELDS,'economyFareUsd',
 'cargoRateUsdPerTonne','marketingBudgetUsdPerDay']);
const PARTNER_PROPOSE_FIELDS=new Set([...BASE_FIELDS,'otherAirlineCode']);
const PARTNER_DECIDE_FIELDS=new Set([...BASE_FIELDS,'agreementId','decision']);
const RHEADERS={'cache-control':'no-store','content-type':'application/json; charset=utf-8',
 'x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const respond=(status,payload)=>Response.json(payload,{status,headers:RHEADERS});
const utc=value=>typeof value==='string'&&UTC.test(value)&&
 Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,19)+'Z'===value;
const uuid=value=>typeof value==='string'&&UUID.test(value);
const withinFields=(body,set)=>Object.keys(body).every(k=>set.has(k));
export function validWeeklyFlightSchedule(value){
 if(!Array.isArray(value)||value.length<1||value.length>7)return false;
 const dates=new Set();
 for(const row of value){
  if(!row||typeof row!=='object'||Array.isArray(row)||
     Object.keys(row).some(k=>!['day','time'].includes(k))||
     !Number.isInteger(row.day)||row.day<0||row.day>6||
     typeof row.time!=='string'||!HHMM.test(row.time)||dates.has(row.day))
   return false;
  dates.add(row.day);
 }
 return true;
}
export function validateFlightSchedulePayload(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||
    !uuid(body.airlineId)||typeof body.action!=='string')return false;
 if(body.action==='plan-save'||body.action==='operational-create'||body.action==='operational-single-create'){
  if(!withinFields(body,PLAN_FIELDS)||!uuid(body.aircraftInventoryId)||
     !/^[A-Z0-9]{2}[0-9]{1,4}$/.test(body.flightNumber||'')||
     !AIRPORT.test(body.originAirportKey||'')||
     !AIRPORT.test(body.destinationAirportKey||'')||
     body.originAirportKey===body.destinationAirportKey||
     !validWeeklyFlightSchedule(body.weeklySchedule)||
     !Number.isInteger(body.turnaroundMinutes)||
     body.turnaroundMinutes<45||body.turnaroundMinutes>360||
     ![undefined,0,3,7].includes(body.launchDelayDays)||
     (body.departureStand!==null&&body.departureStand!==undefined&&
      !['terminal','remote','cargo'].includes(body.departureStand))||
     !['terminal','remote','cargo'].includes(body.arrivalStand)||
     !body.fares||typeof body.fares!=='object'||Array.isArray(body.fares)||
     Object.keys(body.fares).some(k=>!['economy','premium','business','first'].includes(k))||
     !['economy','premium','business','first'].every(k=>
       Object.hasOwn(body.fares,k)&&
       (body.fares[k]===null||
        (Number.isSafeInteger(body.fares[k])&&body.fares[k]>=0&&body.fares[k]<=100000)))||
     !body.service||typeof body.service!=='object'||Array.isArray(body.service)||
     Object.keys(body.service).some(k=>!['onboard','baggage','cargo','cabinPackageId'].includes(k))||
     !['standard','basic','enhanced'].includes(body.service.onboard)||
     !['standard','hand-only','checked'].includes(body.service.baggage)||
     !['none','requested'].includes(body.service.cargo)||
     (body.service.cabinPackageId!==undefined&&
      (typeof body.service.cabinPackageId!=='string'||
       !/^(?:none|basic|pkg-[1-9][0-9]{0,5})$/.test(body.service.cabinPackageId)))||
     (body.referenceDepartureUtc!==null&&body.referenceDepartureUtc!==undefined&&
      !utc(body.referenceDepartureUtc))||
     (body.referenceArrivalUtc!==null&&body.referenceArrivalUtc!==undefined&&
      !utc(body.referenceArrivalUtc)))return false;
  const departure=body.referenceDepartureUtc??null,arrival=body.referenceArrivalUtc??null;
  if((departure===null)!==(arrival===null))return false;
  if(departure!==null){
   const minutes=Date.parse(arrival)-Date.parse(departure);
   if(minutes<=0||minutes>72*3600000)return false;
  }
  return true;
 }
 if(['roundtrip-preview','operational-roundtrip-create','operational-roundtrip-stage'].includes(body.action)){
  const stage=body.action==='operational-roundtrip-stage';
  const create=stage||body.action==='operational-roundtrip-create';
  const fields=stage?ROUNDTRIP_STAGE_FIELDS:create?ROUNDTRIP_CREATE_FIELDS:ROUNDTRIP_FIELDS;
  if(!withinFields(body,fields)||
    Object.keys(body).length!==fields.size||
    (stage&&(!uuid(body.requestKey)||![body.outboundFareUsd,body.returnFareUsd].every(v=>Number.isSafeInteger(v)&&v>=1&&v<=100000)||body.turnaroundMinutes<45))||
    (create&&(!/^[A-Z0-9]{2}[0-9]{1,4}$/.test(body.outboundFlightNumber||'')||
      !/^[A-Z0-9]{2}[0-9]{1,4}$/.test(body.returnFlightNumber||'')||
      body.outboundFlightNumber===body.returnFlightNumber))||
    !uuid(body.aircraftInventoryId)||
    !AIRPORT.test(body.originAirportKey||'')||
    !AIRPORT.test(body.destinationAirportKey||'')||
    body.originAirportKey===body.destinationAirportKey||
    !validWeeklyFlightSchedule(body.weeklySchedule)||
    !validWeeklyFlightSchedule(body.returnWeeklySchedule)||
    ![body.departureStand,body.arrivalStand,body.returnDepartureStand,
      body.returnArrivalStand].every(stand=>['terminal','remote','cargo'].includes(stand))||
    ![body.referenceDepartureUtc,body.referenceArrivalUtc,
      body.returnDepartureUtc,body.returnArrivalUtc].every(utc)||
    !Number.isInteger(body.turnaroundMinutes)||
    body.turnaroundMinutes<15||body.turnaroundMinutes>360)return false;
  const a=Date.parse(body.referenceDepartureUtc);
  const b=Date.parse(body.referenceArrivalUtc);
  const c=Date.parse(body.returnDepartureUtc);
  const d=Date.parse(body.returnArrivalUtc);
  return a<b&&b<c&&c<d&&b-a<=72*3600000&&
    d-c<=72*3600000&&c-a<=72*3600000;
 }
 if(body.action==='list'||body.action==='partner-list'||body.action==='aircraft-calendar')
  return withinFields(body,BASE_FIELDS);
 if(body.action==='commissioning-status'||body.action==='commissioning-request')
  return withinFields(body,COMMISSIONING_FIELDS)&&uuid(body.aircraftInventoryId);
 if(body.action==='maintenance-job-status'||body.action==='maintenance-job-cancel')
  return withinFields(body,COMMISSIONING_FIELDS)&&uuid(body.aircraftInventoryId);
 if(body.action==='maintenance-policy-list')return withinFields(body,COMMISSIONING_FIELDS)&&uuid(body.aircraftInventoryId);
 if(body.action==='maintenance-policy-save')return withinFields(body,MAINTENANCE_POLICY_FIELDS)&&uuid(body.aircraftInventoryId)&&['daily','weekly','a','b','c','d'].includes(body.checkCode)&&typeof body.enabled==='boolean'&&(!body.enabled||(typeof body.airportKey==='string'&&AIRPORT.test(body.airportKey)&&['economy','standard','express'].some(t=>body.providerKey===body.airportKey+':'+t)&&typeof body.maxCostUsd==='number'&&Number.isFinite(body.maxCostUsd)&&body.maxCostUsd>0&&body.maxCostUsd<=10000000&&(body.allowRelocation===undefined||typeof body.allowRelocation==='boolean')&&(!body.allowRelocation||(typeof body.maxTripCostUsd==='number'&&Number.isFinite(body.maxTripCostUsd)&&body.maxTripCostUsd>=body.maxCostUsd&&body.maxTripCostUsd<=10000000))));
 if(['aircraft-reliability','aircraft-history'].includes(body.action))return withinFields(body,COMMISSIONING_FIELDS)&&uuid(body.aircraftInventoryId);
 if(body.action==='maintenance-relocation-status')return withinFields(body,COMMISSIONING_FIELDS)&&uuid(body.aircraftInventoryId);
 if(body.action==='maintenance-relocation-recover')return withinFields(body,RELOCATION_RECOVERY_FIELDS)&&uuid(body.aircraftInventoryId)&&uuid(body.tripId)&&utc(body.startUtc);
 if(body.action==='maintenance-relocation-cancel')return withinFields(body,RELOCATION_CANCEL_FIELDS)&&uuid(body.aircraftInventoryId)&&uuid(body.tripId);
 if(body.action==='maintenance-relocation-reserve')return withinFields(body,RELOCATION_BOOK_FIELDS)&&uuid(body.aircraftInventoryId)&&['daily','weekly','a','b','c','d'].includes(body.checkCode)&&typeof body.airportKey==='string'&&AIRPORT.test(body.airportKey)&&['economy','standard','express'].some(t=>body.providerKey===body.airportKey+':'+t)&&utc(body.startUtc)&&uuid(body.requestKey)&&typeof body.expectedTotalUsd==='number'&&Number.isFinite(body.expectedTotalUsd)&&body.expectedTotalUsd>0&&body.expectedTotalUsd<=10000000;
 if(['maintenance-provider-book','maintenance-relocation-quote'].includes(body.action))return withinFields(body,MAINTENANCE_PROVIDER_BOOK_FIELDS)&&uuid(body.aircraftInventoryId)&&['daily','weekly','a','b','c','d'].includes(body.checkCode)&&typeof body.airportKey==='string'&&AIRPORT.test(body.airportKey)&&['economy','standard','express'].some(t=>body.providerKey===body.airportKey+':'+t)&&(body.startUtc==null||utc(body.startUtc));
 if(body.action==='maintenance-provider-quotes')return withinFields(body,MAINTENANCE_QUOTE_FIELDS)&&uuid(body.aircraftInventoryId)&&['daily','weekly','a','b','c','d'].includes(body.checkCode)&&(body.airportKey==null||AIRPORT.test(body.airportKey));
 if(body.action==='maintenance-job-book')
  return withinFields(body,MAINTENANCE_JOB_FIELDS)&&uuid(body.aircraftInventoryId)&&
   ['daily','weekly','a','b','c','d'].includes(body.checkCode);
 if(['route-cancellation-preview','route-cancellation-confirm'].includes(body.action)){
  const confirm=body.action==='route-cancellation-confirm';
  if(!withinFields(body,confirm?ROUTE_CANCEL_CONFIRM_FIELDS:ROUTE_CANCEL_PREVIEW_FIELDS)||!uuid(body.scheduleId)||!['immediate','notice','notice3','tomorrow','flight','today'].includes(body.mode))return false;
  const single=['flight','today'].includes(body.mode);
  if(body.occurrenceId!=null&&(!single||!uuid(body.occurrenceId)))return false;
  return !confirm||((!single||uuid(body.occurrenceId))&&utc(body.effectiveUtc)&&typeof body.quote==='string'&&/^[a-f0-9]{32}$/.test(body.quote)&&uuid(body.requestId));
 }
 if(body.action==='plan-delete')
  return withinFields(body,PLAN_DELETE_FIELDS)&&uuid(body.planId);
 if(body.action==='partner-propose')return withinFields(body,PARTNER_PROPOSE_FIELDS)&&
   typeof body.otherAirlineCode==='string'&&
   /^[A-Z0-9]{2,3}$/.test(body.otherAirlineCode);
 if(body.action==='partner-decision')return withinFields(body,PARTNER_DECIDE_FIELDS)&&
   Number.isSafeInteger(body.agreementId)&&body.agreementId>0&&
   ['approve','terminate'].includes(body.decision);
 if(body.action==='commercial-save'){
  if(!withinFields(body,FARE_SAVE_FIELDS)||!uuid(body.scheduleId))return false;
  return [[body.economyFareUsd,1,100000],[body.cargoRateUsdPerTonne,0,1000000],
   [body.marketingBudgetUsdPerDay,0,100000]].every(([n,min,max])=>
    typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max&&
    Math.round(n*100)/100===n);
 }
 if(body.action==='crew-offers')
  return withinFields(body,CHECK_FIELDS)&&uuid(body.scheduleId);
 if(body.action==='crew-salary')
  return withinFields(body,BASE_FIELDS);
 if(body.action==='crew-hire')
  return withinFields(body,CREW_HIRE_FIELDS)&&uuid(body.scheduleId)&&
   Number.isInteger(body.candidateSlot)&&body.candidateSlot>=1&&
   body.candidateSlot<=2000;
 if(body.action==='crew-roster')
  return withinFields(body,CHECK_FIELDS)&&uuid(body.scheduleId);
 if(body.action==='crew-plan')
  return withinFields(body,CREW_PLAN_FIELDS)&&uuid(body.scheduleId)&&
   uuid(body.crewId)&&Number.isInteger(body.weeklyEntry)&&
   body.weeklyEntry>=1&&body.weeklyEntry<=7&&
   ['plan','remove'].includes(body.decision);
 if(body.action==='commercial-read')
  return withinFields(body,CHECK_FIELDS)&&uuid(body.scheduleId);
 if(body.action==='route-forecast')return withinFields(body,ROUTE_FORECAST_FIELDS)&&Object.keys(body).length===10&&uuid(body.aircraftInventoryId)&&AIRPORT.test(body.originAirportKey||'')&&AIRPORT.test(body.destinationAirportKey||'')&&body.originAirportKey!==body.destinationAirportKey&&['terminal','remote'].includes(body.departureStand)&&['terminal','remote'].includes(body.arrivalStand)&&Number.isInteger(body.parkingMinutes)&&body.parkingMinutes>=0&&body.parkingMinutes<=10080&&Number.isInteger(body.loadPercent)&&body.loadPercent>=0&&body.loadPercent<=100&&(body.economyFareUsd===null||Number.isInteger(body.economyFareUsd)&&body.economyFareUsd>=0&&body.economyFareUsd<=100000);
 if(body.action==='route-rights-status')return withinFields(body,new Set(['action','airlineId','originAirportKey','destinationAirportKey']))&&Object.keys(body).length===4&&AIRPORT.test(body.originAirportKey||'')&&AIRPORT.test(body.destinationAirportKey||'')&&body.originAirportKey!==body.destinationAirportKey;
 if(['operational-bookings','route-connections','route-maintenance-readiness'].includes(body.action))return withinFields(body,CHECK_FIELDS)&&uuid(body.scheduleId);
 if(body.action==='fee-preview')
  return withinFields(body,FEE_PREVIEW_FIELDS)&&
   Object.keys(body).length===8&&uuid(body.aircraftInventoryId)&&
   AIRPORT.test(body.originAirportKey||'')&&AIRPORT.test(body.destinationAirportKey||'')&&
   body.originAirportKey!==body.destinationAirportKey&&
   ['terminal','remote','cargo'].includes(body.departureStand)&&
   ['terminal','remote','cargo'].includes(body.arrivalStand)&&
   Number.isInteger(body.parkingMinutes)&&body.parkingMinutes>=0&&
   body.parkingMinutes<=10080;
 if(body.action==='route-financials')
  return withinFields(body,FINANCIAL_FIELDS)&&uuid(body.scheduleId)&&
    Number.isInteger(body.loadPercent)&&body.loadPercent>=0&&body.loadPercent<=100&&
    Number.isInteger(body.parkingMinutes)&&body.parkingMinutes>=0&&
    body.parkingMinutes<=10080;
 if(body.action==='delete'||body.action==='activation-check'||
    body.action==='booking-window-preview')
  return withinFields(body,CHECK_FIELDS)&&uuid(body.scheduleId);
 if(body.action==='rotation-preview'||body.action==='operations-preview'){
  if(!withinFields(body,ROTATION_FIELDS)||!uuid(body.scheduleId)||
     !Number.isInteger(body.days)||body.days<7||body.days>42||
     typeof body.startDate!=='string'||
     !/^(20|21)[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(body.startDate))return false;
  const parsed=Date.parse(body.startDate+'T00:00:00Z');
  return Number.isFinite(parsed)&&
   new Date(parsed).toISOString().slice(0,10)===body.startDate;
 }
 if(body.action==='demand-preview')
  return withinFields(body,DEMAND_FIELDS)&&uuid(body.scheduleId)&&
   Number.isInteger(body.month)&&body.month>=1&&body.month<=12;
 if(body.action!=='save'&&body.action!=='slot-check')return false;
 if(!withinFields(body,body.action==='save'?SAVE_FIELDS:SLOT_FIELDS))return false;
 if(!['terminal','remote','cargo'].includes(body.departureStand??'terminal')||
    !['terminal','remote','cargo'].includes(body.arrivalStand??'terminal'))return false;
 if(!uuid(body.aircraftInventoryId)||
   (body.existingId!==undefined&&!uuid(body.existingId))||
   (body.action==='save'&&!/^[A-Z0-9]{2}[0-9]{1,4}$/.test(body.flightNumber||''))||
   typeof body.originAirportKey!=='string'||!AIRPORT.test(body.originAirportKey)||
   typeof body.destinationAirportKey!=='string'||!AIRPORT.test(body.destinationAirportKey)||
   body.originAirportKey===body.destinationAirportKey||
   !utc(body.referenceDepartureUtc)||!utc(body.referenceArrivalUtc)||
   !validWeeklyFlightSchedule(body.weeklySchedule))return false;
 const delta=Date.parse(body.referenceArrivalUtc)-Date.parse(body.referenceDepartureUtc);
 return Number.isFinite(delta)&&delta>0&&delta<=72*3600*1000;
}
/** First requested weekly operating date in the authoritative GAME calendar.
 * Day 0 is Monday. Date-only clock means time-of-day clearance remains blocked.
 */
export function nextWeeklyDepartureGameDate(gameDate,weeklySchedule,launchDelayDays=0){
 const canonical=gameDate instanceof Date&&Number.isFinite(gameDate.getTime())?
  gameDate.toISOString().slice(0,10):gameDate;
 if(typeof canonical!=='string'||!/^(20|21)[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(canonical)||
    !validWeeklyFlightSchedule(weeklySchedule)||
    ![0,3,7].includes(launchDelayDays))return null;
 const first=Date.parse(canonical+'T00:00:00Z');
 if(!Number.isFinite(first)||new Date(first).toISOString().slice(0,10)!==canonical)return null;
 for(let step=launchDelayDays;step<=launchDelayDays+6;step++){
  const day=new Date(first+step*86400000);
  const weekday=(day.getUTCDay()+6)%7;
  if(weeklySchedule.some(row=>row.day===weekday))
   return day.toISOString().slice(0,10);
 }
 return null;
}
export const SCHEDULE_SQL=Object.freeze({
 routeClosureList:`SELECT schedule_id::text AS "scheduleId",effective_utc AS "effectiveUtc",closed_at AS "closedAt",slots_released AS "slotsReleased" FROM airlinerra_game.route_closure_requests_v1 WHERE airline_id=$1::uuid`,
 routeCancellation:`SELECT airlinerra_game.owned_route_cancellation_v1($1::uuid,$2::uuid,$3::uuid,$4::text,$5::uuid,$6::timestamptz,$7::text,$8::uuid) AS result`,
 maintenancePolicy:`SELECT airlinerra_game.section9_owned_auto_maintenance_policy_v2($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::text,$8::boolean,$9::numeric,$10::boolean,$11::numeric) AS result`,
 aircraftHistory:`WITH owned AS (
 SELECT i.id,i.airline_id,a.world_id FROM airlinerra_game.airline_aircraft_inventory i
 JOIN airlinerra_game.airlines a ON a.id=i.airline_id
 JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id AND w.player_id=a.owner_player_id AND w.state='active'
 WHERE a.world_id=1 AND a.owner_player_id=$1::uuid AND a.id=$2::uuid AND i.id=$3::uuid
), completed AS (
 SELECT u.physical_flight_id AS "occurrenceId",s.flight_number AS "flightNumber",m.schedule_id::text AS "scheduleId",
 coalesce(o.game_lookup_code,m.origin_airport_key) AS "fromCode",coalesce(d.game_lookup_code,m.destination_airport_key) AS "toCode",
 p.actual_event_utc AS "departureUtc",m.actual_event_utc AS "arrivalUtc",
 round(extract(epoch FROM m.actual_event_utc-p.actual_event_utc)/60)::int AS "airborneMinutes",
 f.passenger_count AS passengers,f.cargo_tonnes::text AS "cargoTonnes",
 (f.ticket_income_usd+f.cargo_income_usd+f.other_income_usd)::text AS "incomeUsd",
 (f.airport_navigation_cost_usd+f.fuel_cost_usd+f.crew_cost_usd+f.maintenance_cost_usd+f.ownership_cost_usd+f.other_cost_usd)::text AS "costUsd",
 f.fuel_cost_usd::text AS "fuelCostUsd",f.airport_navigation_cost_usd::text AS "airportCostUsd",
 f.other_cost_usd::text AS "otherCostUsd",
 CASE WHEN f.physical_flight_id IS NOT NULL THEN jsonb_build_object(
 'ticketIncomeUsd',f.ticket_income_usd,'cargoIncomeUsd',f.cargo_income_usd,'otherIncomeUsd',f.other_income_usd,
 'revenueUsd',f.ticket_income_usd+f.cargo_income_usd+f.other_income_usd,
 'fees',f.airport_fee_lines,'airportNavigationCostsUsd',f.airport_navigation_cost_usd,
 'fuelCostsUsd',f.fuel_cost_usd,'crewCostsUsd',f.crew_cost_usd,'maintenanceCostsUsd',f.maintenance_cost_usd,
 'ownershipCostsUsd',f.ownership_cost_usd,'otherCostsUsd',f.other_cost_usd,
 'totalCostsUsd',f.airport_navigation_cost_usd+f.fuel_cost_usd+f.crew_cost_usd+f.maintenance_cost_usd+f.ownership_cost_usd+f.other_cost_usd,
 'profitLossUsd',f.ticket_income_usd+f.cargo_income_usd+f.other_income_usd-f.airport_navigation_cost_usd-f.fuel_cost_usd-f.crew_cost_usd-f.maintenance_cost_usd-f.ownership_cost_usd-f.other_cost_usd
 ) ELSE NULL END AS "financialDetails"
 FROM owned i JOIN airlinerra_game.section9_arrived_aircraft_usage_receipts_v1 u ON u.aircraft_inventory_id=i.id AND u.airline_id=i.airline_id
 JOIN airlinerra_game.section9_operated_flight_movements_v1 m ON m.engine_event_id=u.arrived_engine_event_id AND m.aircraft_inventory_id=i.id AND m.airline_id=i.airline_id AND m.world_id=i.world_id AND m.phase='arrived' AND m.flight_occurrence_id=u.physical_flight_id
 JOIN airlinerra_game.section9_operated_flight_movements_v1 p ON p.engine_event_id=u.departed_engine_event_id AND p.aircraft_inventory_id=i.id AND p.airline_id=i.airline_id AND p.world_id=i.world_id AND p.phase='departed' AND p.flight_occurrence_id=m.flight_occurrence_id AND p.schedule_id IS NOT DISTINCT FROM m.schedule_id
 LEFT JOIN airlinerra_game.airline_flight_schedule_drafts_v1 s ON s.id=m.schedule_id AND s.airline_id=i.airline_id
 LEFT JOIN airlinerra_game.airport_unified_operations_v1 o ON o.world_id=i.world_id AND o.airport_key=m.origin_airport_key
 LEFT JOIN airlinerra_game.airport_unified_operations_v1 d ON d.world_id=i.world_id AND d.airport_key=m.destination_airport_key
 LEFT JOIN airlinerra_game.section9_route_posted_flight_financials_v1 f ON f.physical_flight_id=u.physical_flight_id AND f.airline_id=i.airline_id AND f.arrived_event_id=m.engine_event_id AND f.schedule_id=m.schedule_id AND f.record_status='posted_complete'
 WHERE p.actual_event_utc<m.actual_event_utc
), recent AS (
 SELECT * FROM completed ORDER BY "arrivalUtc" DESC,"occurrenceId" DESC LIMIT 10
)
SELECT i.id::text AS "aircraftInventoryId",
 (SELECT count(*)::int FROM completed) AS "completedCount",
 (SELECT count("costUsd")::int FROM completed) AS "settledCount",
 (SELECT round(avg("costUsd"::numeric),2)::text FROM completed) AS "averageCostUsd",
 coalesce((SELECT jsonb_agg(to_jsonb(recent) ORDER BY "arrivalUtc" DESC,"occurrenceId" DESC) FROM recent),'[]'::jsonb) AS flights,
 (SELECT jsonb_build_object('assignedAt',x.assigned_at,'kind',x.source_kind) FROM airlinerra_game.initial_aircraft_allocations_v1 x WHERE x.aircraft_inventory_id=i.id AND x.airline_id=i.airline_id AND x.source_kind='original_airline_starter_allocation') AS "starterAllocation"
FROM owned i`,
 aircraftReliability:`SELECT airlinerra_game.section9_owned_aircraft_reliability_v1($1::uuid,$2::uuid,$3::uuid) AS result`,
 relocationStatus:`SELECT airlinerra_game.section9_owned_relocation_status_v1($1::uuid,$2::uuid,$3::uuid) AS result`,
 relocationReserve:`SELECT airlinerra_game.section9_reserve_maintenance_relocation_v1($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::timestamptz,$8::numeric,$9::uuid) AS result`,
 relocationRecover:`SELECT airlinerra_game.section9_reschedule_relocation_return_v1($1::uuid,$2::uuid,$3::uuid,$4::timestamptz) AS result WHERE EXISTS(SELECT 1 FROM airlinerra_game.section9_maintenance_relocation_trips_v1 WHERE id=$3::uuid AND aircraft_inventory_id=$5::uuid AND airline_id=$2::uuid)`,
 relocationCancel:`SELECT airlinerra_game.section9_cancel_reserved_relocation_v1($1::uuid,$2::uuid,$3::uuid) AS result WHERE EXISTS(SELECT 1 FROM airlinerra_game.section9_maintenance_relocation_trips_v1 WHERE id=$3::uuid AND aircraft_inventory_id=$4::uuid AND airline_id=$2::uuid)`,
 maintenanceRelocationQuote:`SELECT airlinerra_game.section9_owned_maintenance_relocation_quote_v1($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::timestamptz) AS result`,
 maintenanceProviderBook:`SELECT airlinerra_game.section9_book_ai_maintenance_v1($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::timestamptz) AS result`,
 maintenanceProviderQuotes:`SELECT airlinerra_game.section9_owned_ai_maintenance_quotes_v1($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text) AS result`,
 aircraftCalendar:`WITH owner AS (
 SELECT a.id FROM airlinerra_game.airlines a JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id AND w.player_id=a.owner_player_id AND w.state='active'
 WHERE a.id=$1::uuid AND a.owner_player_id=$2::uuid AND a.world_id=1
), bounds AS (
 SELECT (airlinerra_game.section9_verified_berlin_game_hour_v1()->>'gameDate')::date::timestamp AT TIME ZONE 'UTC' AS start_utc
), events AS (
 SELECT o.id::text AS id,o.aircraft_inventory_id::text AS "aircraftInventoryId",'flight'::text AS kind,s.flight_number AS label,
 o.departure_utc AS "startUtc",o.arrival_utc AS "arrivalUtc",o.arrival_utc+make_interval(mins=>o.turnaround_minutes) AS "endUtc",
 o.turnaround_minutes AS "turnaroundMinutes",o.booking_status AS status,
 coalesce(a.game_lookup_code,o.origin_airport_key) AS "fromCode",coalesce(b.game_lookup_code,o.destination_airport_key) AS "toCode",
 NULL::numeric AS "costUsd"
 FROM owner JOIN airlinerra_game.section9_dated_flight_occurrences_v1 o ON o.airline_id=owner.id
 JOIN airlinerra_game.airline_flight_schedule_drafts_v1 s ON s.id=o.schedule_id AND s.airline_id=o.airline_id AND s.version=o.schedule_version AND s.status='active' AND s.operationally_verified
 LEFT JOIN airlinerra_game.airport_unified_operations_v1 a ON a.world_id=1 AND a.airport_key=o.origin_airport_key
 LEFT JOIN airlinerra_game.airport_unified_operations_v1 b ON b.world_id=1 AND b.airport_key=o.destination_airport_key
 CROSS JOIN bounds t
 WHERE o.world_id=1 AND o.source_kind='game_verified_saleable_schedule_v1' AND o.departure_utc<t.start_utc+interval '7 days' AND o.arrival_utc+make_interval(mins=>o.turnaround_minutes)>t.start_utc-interval '1 day'
 UNION ALL
 SELECT j.job_id::text,j.aircraft_inventory_id::text,'maintenance',(CASE WHEN j.check_code='cabin_refit' THEN 'Cabin refit' ELSE upper(j.check_code)||' check' END)||CASE WHEN j.provider_name IS NOT NULL THEN ' - '||j.provider_name ELSE '' END,
 j.game_start_utc,NULL::timestamptz,CASE WHEN j.status='payment_required' THEN greatest(j.game_end_utc,t.start_utc+interval '7 days') ELSE j.game_end_utc END,
 0,j.status,coalesce(a.game_lookup_code,j.airport_key),NULL::text,j.quoted_cost_usd
 FROM owner JOIN airlinerra_game.section9_game_maintenance_jobs_v1 j ON j.airline_id=owner.id
 LEFT JOIN airlinerra_game.airport_unified_operations_v1 a ON a.world_id=1 AND a.airport_key=j.airport_key
 CROSS JOIN bounds t
 WHERE j.world_id=1 AND j.status IN ('scheduled','in_progress','payment_required','completed') AND j.game_start_utc<t.start_utc+interval '7 days'
 AND (j.game_end_utc>t.start_utc-interval '1 day' OR j.status='payment_required')
 UNION ALL
 SELECT r.id::text||':'||l.leg,r.aircraft_inventory_id::text,'relocation','Maintenance relocation ('||l.leg||')',
 (r.quote->l.leg->>'departureUtc')::timestamptz,(r.quote->l.leg->>'arrivalUtc')::timestamptz,(r.quote->l.leg->>'availableUtc')::timestamptz,
 (r.quote->>'turnaroundMinutes')::int,
 CASE WHEN EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 m WHERE m.relocation_trip_id=r.id AND m.weekly_entry=l.n AND m.phase='arrived') THEN 'arrived'
 WHEN EXISTS(SELECT 1 FROM airlinerra_game.section9_operated_flight_movements_v1 m WHERE m.relocation_trip_id=r.id AND m.weekly_entry=l.n AND m.phase='departed') THEN 'in_flight'
 ELSE coalesce(r.last_result,'reserved') END,
 coalesce(a.game_lookup_code,a.airport_key),coalesce(b.game_lookup_code,b.airport_key),(r.quote->l.leg->>'totalUsd')::numeric
 FROM owner JOIN airlinerra_game.section9_maintenance_relocation_trips_v1 r ON r.airline_id=owner.id
 CROSS JOIN (VALUES('outbound',1),('return',2)) l(leg,n)
 JOIN airlinerra_game.airport_unified_operations_v1 a ON a.world_id=1 AND a.airport_key=CASE WHEN l.n=1 THEN r.origin_airport_key ELSE r.provider_airport_key END
 JOIN airlinerra_game.airport_unified_operations_v1 b ON b.world_id=1 AND b.airport_key=CASE WHEN l.n=1 THEN r.provider_airport_key ELSE r.origin_airport_key END
 CROSS JOIN bounds t
 WHERE r.world_id=1 AND r.status IN ('reserved','completed') AND (r.quote->l.leg->>'departureUtc')::timestamptz<t.start_utc+interval '7 days' AND (r.quote->l.leg->>'availableUtc')::timestamptz>t.start_utc-interval '1 day'
 UNION ALL
 SELECT r.id::text||':maintenance',r.aircraft_inventory_id::text,'maintenance',upper(r.check_code)||' check - '||(r.quote#>>'{provider,providerName}'),
 (r.quote#>>'{maintenance,startUtc}')::timestamptz,NULL::timestamptz,(r.quote#>>'{maintenance,endUtc}')::timestamptz,0,'reserved',
 coalesce(a.game_lookup_code,r.provider_airport_key),NULL::text,(r.quote#>>'{maintenance,priceUsd}')::numeric
 FROM owner JOIN airlinerra_game.section9_maintenance_relocation_trips_v1 r ON r.airline_id=owner.id
 LEFT JOIN airlinerra_game.airport_unified_operations_v1 a ON a.world_id=1 AND a.airport_key=r.provider_airport_key
 CROSS JOIN bounds t
 WHERE r.world_id=1 AND r.status='reserved' AND r.maintenance_job_id IS NULL
 AND (r.quote#>>'{maintenance,startUtc}')::timestamptz<t.start_utc+interval '7 days' AND (r.quote#>>'{maintenance,endUtc}')::timestamptz>t.start_utc-interval '1 day'
)
SELECT * FROM events ORDER BY "startUtc",id`,
 routeForecast:`SELECT airlinerra_game.section9_owned_route_commercial_forecast_v1($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::text,$8::int,$9::int,$10::numeric) AS result`,
 routeMaintenanceReadiness:`WITH clock AS (
 SELECT (proof->>'gameHourUtc')::timestamptz AS game_now,(proof->>'gameDate')::date AS game_day
 FROM (SELECT airlinerra_game.section9_verified_berlin_game_hour_v1() AS proof) x
 WHERE proof->>'authoritativeGameHourAvailable'='true'
), next_flight AS (
 SELECT o.aircraft_inventory_id,o.departure_utc,o.arrival_utc,clock.game_day
 FROM airlinerra_game.section9_dated_flight_occurrences_v1 o
 JOIN airlinerra_game.airline_flight_schedule_drafts_v1 s ON s.id=o.schedule_id AND s.airline_id=o.airline_id AND s.version=o.schedule_version AND s.status='active' AND s.operationally_verified
 JOIN airlinerra_game.airlines a ON a.id=o.airline_id AND a.owner_player_id=$1::uuid
 JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id AND w.player_id=a.owner_player_id AND w.state='active'
 CROSS JOIN clock
 WHERE o.world_id=1 AND o.airline_id=$2::uuid AND o.schedule_id=$3::uuid AND o.source_kind='game_verified_saleable_schedule_v1'
 AND o.booking_status='open' AND o.departure_utc>=clock.game_now AND o.departure_utc<clock.game_now+interval '7 days'
 ORDER BY o.departure_utc LIMIT 1
)
SELECT jsonb_build_object('status','route_maintenance_readiness','readOnly',true,'scheduleId',$3::uuid,
 'aircraftInventoryId',aircraft_inventory_id,'departureUtc',departure_utc,'arrivalUtc',arrival_utc,
 'today',airlinerra_game.section9_owned_game_maintenance_due_v1($1::uuid,$2::uuid,aircraft_inventory_id,game_day),
 'flightWindow',airlinerra_game.section9_owned_game_maintenance_flight_window_v1($1::uuid,$2::uuid,aircraft_inventory_id,departure_utc,arrival_utc),
 'flightActivated',false) AS result FROM next_flight`,
 routeRightsStatus:`WITH clock AS (
 SELECT (proof->>'gameDate')::date AS game_day
 FROM (SELECT airlinerra_game.section9_verified_berlin_game_hour_v1() AS proof) x
 WHERE proof->>'authoritativeGameHourAvailable'='true'
), owned AS (
 SELECT a.id,a.world_id,h.country_iso AS home_iso,o.country_iso AS origin_iso,d.country_iso AS destination_iso
 FROM airlinerra_game.airlines a
 JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id AND w.player_id=a.owner_player_id AND w.state='active'
 JOIN airlinerra_game.airport_unified_operations_v1 h ON h.world_id=a.world_id AND h.airport_key=a.home_airport_key
 JOIN airlinerra_game.airport_unified_operations_v1 o ON o.world_id=a.world_id AND o.airport_key=$3::text
 JOIN airlinerra_game.airport_unified_operations_v1 d ON d.world_id=a.world_id AND d.airport_key=$4::text
 WHERE a.owner_player_id=$1::uuid AND a.id=$2::uuid AND a.world_id=1
), scopes AS (
 SELECT owned.*,clock.game_day,
 airlinerra_game.section9_game_route_licence_scope_v1(id,$3::text,$4::text,game_day,28) AS passenger,
 airlinerra_game.licence3_cargo_flight_scope_v1(id) AS cargo
 FROM owned CROSS JOIN clock
)
SELECT jsonb_build_object('status','verified_route_rights_scope','readOnly',true,
 'airlineId',s.id,'originAirportKey',$3::text,'destinationAirportKey',$4::text,
 'homeIso',s.home_iso,'originIso',s.origin_iso,'destinationIso',s.destination_iso,
 'gameDate',s.game_day,'passengerAllowed',(s.passenger->>'allowed')::boolean,
 'passengerDecision',s.passenger->>'decision','licence',s.passenger->'licence',
 'market',s.passenger->>'market','cargoLicenceAuthorized',(s.cargo->>'authorized')::boolean,
 'cargoDecision',s.cargo->>'status',
 'competingAirlines',(SELECT count(DISTINCT r.airline_id)::int FROM airlinerra_game.airline_flight_schedule_drafts_v1 r WHERE r.world_id=s.world_id AND r.airline_id<>s.id AND r.origin_airport_key=$3::text AND r.destination_airport_key=$4::text AND r.status='active' AND r.operationally_verified),
 'competingRoutes',(SELECT count(*)::int FROM airlinerra_game.airline_flight_schedule_drafts_v1 r WHERE r.world_id=s.world_id AND r.airline_id<>s.id AND r.origin_airport_key=$3::text AND r.destination_airport_key=$4::text AND r.status='active' AND r.operationally_verified),
 'flightActivated',false) AS result FROM scopes s`,
 routeConnections:`WITH clock AS (
 SELECT (proof->>'gameHourUtc')::timestamptz AS now_utc
 FROM (SELECT airlinerra_game.section9_verified_berlin_game_hour_v1() AS proof) x
 WHERE proof->>'authoritativeGameHourAvailable'='true'
), owned AS (
 SELECT s.id,s.airline_id,s.world_id,s.origin_airport_key,s.destination_airport_key,
 po.minimum_transfer_minutes AS inbound_mct,pd.minimum_transfer_minutes AS outbound_mct
 FROM airlinerra_game.airline_flight_schedule_drafts_v1 s
 JOIN airlinerra_game.airlines a ON a.id=s.airline_id AND a.world_id=s.world_id
 JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id AND w.player_id=a.owner_player_id AND w.state='active'
 LEFT JOIN airlinerra_game.section9_airport_transfer_policy_v1 po ON po.world_id=s.world_id AND po.airport_key=s.origin_airport_key
 LEFT JOIN airlinerra_game.section9_airport_transfer_policy_v1 pd ON pd.world_id=s.world_id AND pd.airport_key=s.destination_airport_key
 WHERE a.owner_player_id=$1::uuid AND s.airline_id=$2::uuid AND s.id=$3::uuid
 AND s.world_id=1 AND s.status='active' AND s.operationally_verified
), target AS (
 SELECT o.departure_utc,o.arrival_utc,t.*
 FROM owned t JOIN airlinerra_game.section9_dated_flight_occurrences_v1 o ON o.schedule_id=t.id AND o.airline_id=t.airline_id AND o.world_id=t.world_id
 JOIN airlinerra_game.airline_flight_schedule_drafts_v1 s ON s.id=o.schedule_id AND s.version=o.schedule_version
 CROSS JOIN clock
 WHERE o.source_kind='game_verified_saleable_schedule_v1' AND o.booking_status='open'
 AND o.departure_utc>=clock.now_utc AND o.departure_utc<clock.now_utc+interval '7 days'
 AND o.origin_airport_key=t.origin_airport_key AND o.destination_airport_key=t.destination_airport_key
 AND NOT EXISTS(SELECT 1 FROM airlinerra_game.route_closure_requests_v1 cl WHERE cl.schedule_id=o.schedule_id AND cl.effective_utc<=o.departure_utc)
), matched AS (
 SELECT t.departure_utc AS target_departure,t.arrival_utc AS target_arrival,
 'inbound'::text AS direction,c.id AS candidate_id,c.airline_id,c.schedule_id,c.origin_airport_key,c.destination_airport_key,c.departure_utc,c.arrival_utc,
 floor(extract(epoch FROM (t.departure_utc-c.arrival_utc))/60)::int AS transfer_minutes,t.airline_id AS target_airline
 FROM target t JOIN airlinerra_game.section9_dated_flight_occurrences_v1 c ON c.world_id=t.world_id
 AND c.destination_airport_key=t.origin_airport_key AND c.origin_airport_key<>t.destination_airport_key
 AND c.arrival_utc BETWEEN t.departure_utc-interval '8 hours' AND t.departure_utc-make_interval(mins=>t.inbound_mct)
 WHERE t.inbound_mct IS NOT NULL AND c.source_kind='game_verified_saleable_schedule_v1' AND c.booking_status='open' AND c.schedule_id<>$3::uuid
 UNION ALL
 SELECT t.departure_utc,t.arrival_utc,'outbound',c.id,c.airline_id,c.schedule_id,c.origin_airport_key,c.destination_airport_key,c.departure_utc,c.arrival_utc,
 floor(extract(epoch FROM (c.departure_utc-t.arrival_utc))/60)::int,t.airline_id
 FROM target t JOIN airlinerra_game.section9_dated_flight_occurrences_v1 c ON c.world_id=t.world_id
 AND c.origin_airport_key=t.destination_airport_key AND c.destination_airport_key<>t.origin_airport_key
 AND c.departure_utc BETWEEN t.arrival_utc+make_interval(mins=>t.outbound_mct) AND t.arrival_utc+interval '8 hours'
 WHERE t.outbound_mct IS NOT NULL AND c.source_kind='game_verified_saleable_schedule_v1' AND c.booking_status='open' AND c.schedule_id<>$3::uuid
), eligible AS (
 SELECT m.*,s.flight_number,a.name AS airline_name,
 coalesce(orig.game_lookup_code,m.origin_airport_key) AS origin_code,coalesce(dest.game_lookup_code,m.destination_airport_key) AS destination_code
 FROM matched m JOIN airlinerra_game.section9_dated_flight_occurrences_v1 c ON c.id=m.candidate_id
 JOIN airlinerra_game.airline_flight_schedule_drafts_v1 s ON s.id=c.schedule_id AND s.airline_id=c.airline_id AND s.world_id=c.world_id AND s.version=c.schedule_version AND s.status='active' AND s.operationally_verified
 JOIN airlinerra_game.airlines a ON a.id=c.airline_id AND a.world_id=c.world_id
 LEFT JOIN airlinerra_game.airport_unified_operations_v1 orig ON orig.world_id=c.world_id AND orig.airport_key=m.origin_airport_key
 LEFT JOIN airlinerra_game.airport_unified_operations_v1 dest ON dest.world_id=c.world_id AND dest.airport_key=m.destination_airport_key
 WHERE c.verified_passenger_seats>0 AND c.arrival_utc>c.departure_utc
 AND NOT EXISTS(SELECT 1 FROM airlinerra_game.route_closure_requests_v1 cl WHERE cl.schedule_id=c.schedule_id AND cl.effective_utc<=c.departure_utc)
 AND (m.airline_id=m.target_airline OR EXISTS(
 SELECT 1 FROM airlinerra_game.section9_interline_agreements_v1 ag WHERE ag.world_id=c.world_id AND ag.agreement_status='active'
 AND ag.left_approved_at IS NOT NULL AND ag.right_approved_at IS NOT NULL
 AND ((ag.left_airline_id=m.target_airline AND ag.right_airline_id=m.airline_id) OR (ag.right_airline_id=m.target_airline AND ag.left_airline_id=m.airline_id))
 AND ag.valid_from<=least(m.departure_utc,m.target_departure)
 AND (ag.valid_until IS NULL OR ag.valid_until>=greatest(m.arrival_utc,m.target_arrival))))
)
SELECT jsonb_build_object('status','verified_route_connections','readOnly',true,'scheduleId',$3::uuid,
 'maximumMinutes',480,'windowDays',7,'targetCount',(SELECT count(*) FROM target),
 'inboundMinimumMinutes',o.inbound_mct,'outboundMinimumMinutes',o.outbound_mct,
 'connections',coalesce((SELECT jsonb_agg(jsonb_build_object(
 'direction',direction,'flightNumber',flight_number,'airlineName',airline_name,'ownAirline',airline_id=target_airline,
 'originCode',origin_code,'destinationCode',destination_code,'departureUtc',departure_utc,'arrivalUtc',arrival_utc,
 'targetDepartureUtc',target_departure,'targetArrivalUtc',target_arrival,'transferMinutes',transfer_minutes
 ) ORDER BY target_departure,direction,transfer_minutes,flight_number,candidate_id) FROM eligible),'[]'::jsonb)) AS result
FROM owned o CROSS JOIN clock`,
 operatingBookings:`SELECT o.flight_local_date AS "flightDate",o.departure_utc AS "departureUtc",o.arrival_utc AS "arrivalUtc",o.booking_status AS "bookingStatus",o.verified_passenger_seats AS "capacity",o.booked_seats AS "bookedSeats",
 COALESCE((SELECT sum(b.seats_requested*b.quoted_fare_usd) FROM airlinerra_game.section9_passenger_reservation_batches_v1 b WHERE b.occurrence_id=o.id AND b.reservation_status='reserved'),0)::float8 AS "reservedTicketRevenueUsd"
 FROM airlinerra_game.section9_dated_flight_occurrences_v1 o
 JOIN airlinerra_game.airline_flight_schedule_drafts_v1 s ON s.id=o.schedule_id AND s.airline_id=o.airline_id AND s.version=o.schedule_version AND s.status='active' AND s.operationally_verified
 JOIN airlinerra_game.airlines a ON a.id=o.airline_id AND a.owner_player_id=$1::uuid
 CROSS JOIN LATERAL (SELECT airlinerra_game.section9_verified_berlin_game_hour_v1() AS proof) clk
 WHERE o.world_id=1 AND o.airline_id=$2::uuid AND o.schedule_id=$3::uuid AND o.source_kind='game_verified_saleable_schedule_v1'
 AND clk.proof->>'authoritativeGameHourAvailable'='true' AND o.departure_utc>=(clk.proof->>'gameHourUtc')::timestamptz
 AND o.departure_utc<(clk.proof->>'gameHourUtc')::timestamptz+interval '7 days' ORDER BY o.departure_utc LIMIT 7`,
 singleCreate:`SELECT airlinerra_game.section9_create_active_route_with_cabin_v1($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::jsonb,$8::text,$9::text,$10::integer,$11::numeric,$12::text) AS result`,
 operationalReadiness:`SELECT world_id,world_state,confirmed_game_date,
  authoritative_clock_connected,clock_producer_enabled,
  operational_certification_records,aircraft_operation_jobs,
  verified_movement_records,automatic_flight_and_fuel_settlement_enabled
  FROM airlinerra_game.section9_flight_engine_readiness_audit_v1
  WHERE world_id=1`,
 aircraftPrerequisites:`SELECT
  f.fleet_status='in_service' AS "aircraftInService",
  (location.position->>'verified')='true'
   AS "startingLocationVerified",
  (location.position->>'verified')='true'
   AND (location.position->>'atGroundAirport')='true'
   AND location.position->>'airportKey'=$4::text AS "atOrigin",
  location.position->>'status' AS "positionStatus",
  (location.position->>'initialOnly')='true' AS "originalStarterPosition",
  location.position->>'airportKey' AS "verifiedPositionAirport",
  EXISTS(SELECT 1 FROM airlinerra_game.section9_game_fuel_model_snapshot_v1 game_fuel
   WHERE game_fuel.configuration_id=f.configuration_id
     AND game_fuel.game_calculation_ready=true
     AND game_fuel.model_version='AIRLINERRA_FIVE_PHASE_FUEL_GAME_V1_2026_11_12')
     AS "gameFuelEstimateReady",
  EXISTS(SELECT 1 FROM airlinerra_game.aircraft_maintenance_state_v1 usage
   WHERE usage.aircraft_inventory_id=f.id AND usage.airline_id=f.airline_id
    AND usage.verified_tracking_started_utc IS NOT NULL
    AND usage.tracked_flight_hours IS NOT NULL
    AND usage.tracked_flight_cycles IS NOT NULL)
    AS "maintenanceUsageTrackingStarted",
  EXISTS(SELECT 1 FROM airlinerra_game.aircraft_fuel_planning_profiles_v1 fuel
   WHERE fuel.configuration_id=f.configuration_id
    AND fuel.approved_for_dispatch=true AND fuel.requires_further_evidence=false)
    AS "fuelDispatchModelApproved",
  EXISTS(SELECT 1 FROM airlinerra_game.aircraft_fuel_planning_profiles_v1 fuel
   WHERE fuel.configuration_id=f.configuration_id
    AND fuel.approved_for_accounting=true AND fuel.requires_further_evidence=false)
    AS "fuelAccountingModelApproved",
  EXISTS(SELECT 1 FROM airlinerra_game.aircraft_maintenance_state_v1 maintenance
   WHERE maintenance.aircraft_inventory_id=f.id
    AND maintenance.airline_id=f.airline_id
    AND maintenance.condition_pct IS NOT NULL
    AND maintenance.condition_basis NOT IN ('unverified','unknown')
    AND maintenance.verified_tracking_started_utc IS NOT NULL
    AND maintenance.tracked_flight_hours IS NOT NULL
    AND maintenance.tracked_flight_cycles IS NOT NULL)
    AS "maintenanceBaselineVerified"
 FROM airlinerra_game.airline_aircraft_inventory f
 JOIN airlinerra_game.airlines a ON a.id=f.airline_id AND a.world_id=1
 CROSS JOIN LATERAL
  airlinerra_game.section9_owned_aircraft_operational_position_v1(
   $1::uuid,$2::uuid,$3::uuid,
   (SELECT confirmed_game_date FROM airlinerra_game.holding_world_clock_v1
    WHERE world_id=1)) AS location(position)
 WHERE f.id=$3::uuid AND f.airline_id=$2::uuid
  AND a.owner_player_id=$1::uuid`,
 maintenanceReadiness:`SELECT airlinerra_game.section9_owned_aircraft_maintenance_readiness_v1(
   $1::uuid,$2::uuid,$3::uuid,$4::date) AS result`,
 commissioning:`SELECT airlinerra_game.section9_owned_starter_commissioning_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::text) AS result`,
 commissioningDataInspection:`SELECT airlinerra_game.section9_owned_starter_game_data_inspection_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::text) AS result`,
 commissioningGameAirframe:`SELECT airlinerra_game.section9_owned_starter_game_airframe_initialize_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::text) AS result`,
 maintenanceGameDue:`SELECT airlinerra_game.section9_owned_game_maintenance_due_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::date) AS result`,
 maintenanceGameJob:`SELECT airlinerra_game.section9_owned_game_maintenance_job_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::text,$5::text) AS result`,
 maintenanceFlightWindow:`SELECT airlinerra_game.section9_owned_game_maintenance_flight_window_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::timestamptz,$5::timestamptz) AS result`,
 roundtripPreview:`SELECT airlinerra_game.section9_owned_roundtrip_launch_readiness_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,
  $6::timestamptz,$7::timestamptz,$8::timestamptz,$9::timestamptz,
  $10::jsonb,$11::jsonb,$12::text,$13::text,$14::text,$15::text,
  $16::integer,28::integer) AS result`,
 roundtripStage:`SELECT airlinerra_game.section9_stage_permitted_roundtrip_for_certification_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::text,$8::text,
  $9::timestamptz,$10::timestamptz,$11::timestamptz,$12::timestamptz,
  $13::jsonb,$14::jsonb,$15::text,$16::text,$17::text,$18::text,
  $19::integer,$20::numeric,$21::numeric,28::integer) AS result`,
 roundtripAtomicCreate:`SELECT airlinerra_game.section9_owned_atomic_roundtrip_operational_create_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::text,
  $8::timestamptz,$9::timestamptz,$10::timestamptz,$11::timestamptz,
  $12::jsonb,$13::jsonb,$14::text,$15::text,$16::text,$17::text,
  $18::integer,28::integer) AS result`,
 candidateSlotRights:`SELECT airlinerra_game.section9_owned_candidate_slot_rights_preflight_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,
  $6::timestamptz,$7::timestamptz,$8::jsonb,$9::text,$10::text) AS result`,
 bookingWindowPreview:SEVEN_DAY_WINDOW_SQL,
 owner:'SELECT id FROM airlinerra_game.airlines WHERE id=$1::uuid AND owner_player_id=$2::uuid AND world_id=1',
 feeAircraft:`SELECT i.configuration_id::bigint AS "configurationId",
 c.use_type AS "useType"
 FROM airlinerra_game.airlines a
 JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id
   AND w.player_id=a.owner_player_id AND w.state='active'
 JOIN airlinerra_game.airline_aircraft_inventory i ON i.airline_id=a.id
 JOIN airlinerra.aircraft_configurations c ON c.id=i.configuration_id
 WHERE a.world_id=1 AND a.id=$2::uuid AND a.owner_player_id=$1::uuid
 AND i.id=$3::uuid AND i.fleet_status='in_service'
 AND i.ownership_type IN ('owned','leased')`,
 feePreview:`SELECT airlinerra_game.section8_quote_flight_operating_fees_v1(
  1::smallint,$1::text,$2::text,$3::bigint,$4::text,$5::text,
  0::integer,0::numeric,$6::integer) AS result`, 
 fleet:`SELECT i.id::text AS id,i.configuration_id::int AS "configurationId",i.registration,
     i.ownership_type AS "ownershipType",i.fleet_status AS "fleetStatus",
     p.location_status AS "locationStatus",p.airport_key AS "locationAirportKey",
     ap.game_lookup_code AS "locationAirportCode"
   FROM airlinerra_game.airline_aircraft_inventory i
   LEFT JOIN airlinerra_game.section9_aircraft_current_position_v1 p ON p.aircraft_inventory_id=i.id AND p.airline_id=i.airline_id AND p.world_id=i.world_id
   LEFT JOIN airlinerra_game.airport_unified_operations_v1 ap ON ap.world_id=i.world_id AND ap.airport_key=p.airport_key
   WHERE i.airline_id=$1::uuid AND i.fleet_status='in_service'
   ORDER BY i.registration LIMIT 100`,
 planList:`SELECT p.id::text AS "planId",p.flight_number AS "flightNumber",
 p.aircraft_inventory_id::text AS "aircraftInventoryId",
 p.origin_airport_key AS "originAirportKey",p.destination_airport_key AS "destinationAirportKey",
 jsonb_build_object('key',p.origin_airport_key,'name',coalesce(o.airport_name,p.origin_airport_key),
  'code',o.game_lookup_code,'municipality',o.game_municipality,'countryIso',o.country_iso,
  'timezoneIana',o.timezone_iana) AS "from",
 jsonb_build_object('key',p.destination_airport_key,'name',coalesce(d.airport_name,p.destination_airport_key),
  'code',d.game_lookup_code,'municipality',d.game_municipality,'countryIso',d.country_iso,
  'timezoneIana',d.timezone_iana) AS "to",
 p.weekly_schedule AS "schedule",
 CASE WHEN p.planning_options->>'launchDelayDays' IN ('0','3','7')
  THEN (p.planning_options->>'launchDelayDays')::int ELSE 0 END AS "launchDelayDays",
 jsonb_build_object('departureStand',p.departure_stand_type,
  'arrivalStand',p.arrival_stand_type,'turnaroundMinutes',p.turnaround_minutes,
  'fares',p.planning_options->'fares','service',p.planning_options->'service') AS "operation",
 p.reference_departure_utc AS "referenceDepartureUtc",
 p.reference_arrival_utc AS "referenceArrivalUtc",
 s.id::text AS "serverScheduleId",
 s.status AS "serverScheduleStatus",
 s.operationally_verified AS "serverScheduleOperationallyVerified",
 'owned:'||p.aircraft_inventory_id::text AS "aircraftId",
 p.status,p.version,p.updated_at AS "updatedAt",
 i.registration||' · '||c.configuration_code AS "aircraftLabel"
 FROM airlinerra_game.airline_route_planning_drafts_v1 p
 JOIN airlinerra_game.airline_aircraft_inventory i ON i.id=p.aircraft_inventory_id
 JOIN airlinerra.aircraft_configurations c ON c.id=i.configuration_id
 JOIN airlinerra_game.airport_unified_operations_v1 o ON o.world_id=1 AND o.airport_key=p.origin_airport_key
 JOIN airlinerra_game.airport_unified_operations_v1 d ON d.world_id=1 AND d.airport_key=p.destination_airport_key
 LEFT JOIN airlinerra_game.airport_reference_profiles origin_timezone
  ON origin_timezone.world_id=1 AND origin_timezone.airport_key=p.origin_airport_key
 LEFT JOIN airlinerra_game.airport_reference_profiles destination_timezone
  ON destination_timezone.world_id=1 AND destination_timezone.airport_key=p.destination_airport_key
 LEFT JOIN airlinerra_game.airline_flight_schedule_drafts_v1 s
  ON s.airline_id=p.airline_id
  AND s.flight_number=p.flight_number
  AND s.aircraft_inventory_id=p.aircraft_inventory_id
  AND s.origin_airport_key=p.origin_airport_key
  AND s.destination_airport_key=p.destination_airport_key
  AND s.weekly_schedule=p.weekly_schedule
 WHERE p.airline_id=$1::uuid ORDER BY p.updated_at DESC,p.id LIMIT 100`,
 planDelete:`DELETE FROM airlinerra_game.airline_route_planning_drafts_v1 p
 USING airlinerra_game.airlines a
 WHERE p.id=$3::uuid AND p.airline_id=$2::uuid
   AND a.id=p.airline_id AND a.owner_player_id=$1::uuid
   AND a.world_id=1 AND p.status='planning'
   AND p.slots_reserved=false AND p.activated=false
   AND NOT EXISTS (
    SELECT 1 FROM airlinerra_game.airline_flight_schedule_drafts_v1 s
    WHERE s.airline_id=p.airline_id AND s.flight_number=p.flight_number)
 RETURNING p.id::text AS "planId",p.flight_number AS "flightNumber"`,
 savedCabinPackage:`SELECT EXISTS (
  SELECT 1 FROM airlinerra_game.airlines a
  JOIN airlinerra_game.airline_cabin_service_settings_v1 c
   ON c.airline_id=a.id
  WHERE a.id=$2::uuid AND a.owner_player_id=$1::uuid AND a.world_id=1
   AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(
     CASE WHEN jsonb_typeof(c.state->'packages')='array'
      THEN c.state->'packages' ELSE '[]'::jsonb END
    ) AS item WHERE item->>'id'=$3::text
   )
 ) AS "savedPackageExists"`,
 planSave:`INSERT INTO airlinerra_game.airline_route_planning_drafts_v1 AS p
 (world_id,airline_id,aircraft_inventory_id,flight_number,origin_airport_key,
 destination_airport_key,weekly_schedule,departure_stand_type,arrival_stand_type,
 turnaround_minutes,planning_options,reference_departure_utc,reference_arrival_utc,created_by_player_id)
 SELECT 1,a.id,i.id,$4::text,$5::text,$6::text,$7::jsonb,$8::text,$9::text,
 $10::integer,$11::jsonb,$12::timestamptz,$13::timestamptz,$1::uuid
 FROM airlinerra_game.airlines a
 JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id AND w.player_id=a.owner_player_id
 JOIN airlinerra_game.airline_aircraft_inventory i ON i.airline_id=a.id
 JOIN airlinerra_game.airport_unified_operations_v1 o ON o.world_id=a.world_id AND o.airport_key=$5::text
 JOIN airlinerra_game.airport_unified_operations_v1 d ON d.world_id=a.world_id AND d.airport_key=$6::text
 WHERE a.id=$2::uuid AND a.owner_player_id=$1::uuid AND a.world_id=1
  AND w.state='active' AND a.iata_code IS NOT NULL AND left($4::text,2)=a.iata_code
  AND i.id=$3::uuid AND i.fleet_status='in_service'
  AND i.ownership_type IN ('owned','leased')
  AND $5::text<>$6::text
  AND NOT EXISTS (
   SELECT 1 FROM airlinerra_game.airline_flight_schedule_drafts_v1 s
   WHERE s.airline_id=a.id AND s.flight_number=$4::text)
  AND (
   coalesce($11::jsonb->'service'->>'cabinPackageId','basic') IN ('basic','none')
   OR EXISTS (
    SELECT 1 FROM airlinerra_game.airline_cabin_service_settings_v1 c
    CROSS JOIN LATERAL jsonb_array_elements(c.state->'packages') package
    WHERE c.airline_id=a.id
      AND package->>'id'=$11::jsonb->'service'->>'cabinPackageId'
   )
  )
 ON CONFLICT (airline_id,flight_number) DO UPDATE
 SET aircraft_inventory_id=excluded.aircraft_inventory_id,
  origin_airport_key=excluded.origin_airport_key,
  destination_airport_key=excluded.destination_airport_key,
  weekly_schedule=excluded.weekly_schedule,
  departure_stand_type=excluded.departure_stand_type,
  arrival_stand_type=excluded.arrival_stand_type,
  turnaround_minutes=excluded.turnaround_minutes,
  planning_options=excluded.planning_options,
  reference_departure_utc=excluded.reference_departure_utc,
  reference_arrival_utc=excluded.reference_arrival_utc,
  updated_at=now(),version=p.version+1
 RETURNING id::text AS "planId",flight_number AS "flightNumber",
 version,status,airline_id::text AS "airlineId"`,
 drafts:`SELECT s.id::text AS id,s.flight_number AS "flightNumber",
   s.aircraft_inventory_id::text AS "aircraftInventoryId",
   s.configuration_id::int AS "configurationId",
   s.origin_airport_key AS "originAirportKey",
   s.destination_airport_key AS "destinationAirportKey",
   s.reference_departure_utc AS "referenceDepartureUtc",
   s.reference_arrival_utc AS "referenceArrivalUtc",
   s.weekly_schedule AS "weeklySchedule",
   (SELECT count(*) = 2*jsonb_array_length(s.weekly_schedule)
     FROM airlinerra_game.section6_weekly_airport_slot_reservations_v1 slot
     WHERE slot.schedule_id=s.id) AS "slotsReserved",
   s.departure_stand_type AS "departureStand",s.arrival_stand_type AS "arrivalStand",s.status,
   s.version,s.updated_at AS "updatedAt"
   FROM airlinerra_game.airline_flight_schedule_drafts_v1 s
   WHERE s.airline_id=$1::uuid ORDER BY s.updated_at DESC,s.id LIMIT 50`,
 save:`SELECT airlinerra_game.section6_save_owned_aircraft_schedule_with_slots_v1(
   $1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,
   $7::timestamptz,$8::timestamptz,$9::jsonb,$10::uuid,$11::text,$12::text) AS result`,
 existingDraftOwner:`SELECT 1 FROM airlinerra_game.airline_flight_schedule_drafts_v1
 WHERE id=$1::uuid AND airline_id=$2::uuid AND status='draft'`,
 fleetUse:`SELECT c.use_type AS "useType" FROM airlinerra_game.airline_aircraft_inventory i
  JOIN airlinerra.aircraft_configurations c ON c.id=i.configuration_id
  WHERE i.id=$1::uuid AND i.airline_id=$2::uuid AND i.fleet_status='in_service'`,
 slotCheck:`SELECT airlinerra_game.section6_weekly_slot_preflight_v1(
  1::smallint,$1::text,$2::text,$3::timestamptz,$4::timestamptz,
  $5::jsonb,$6::text,$7::text,$8::uuid) AS result`,
 demandPreview:`SELECT airlinerra_game.section9_owned_route_preview_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::smallint) AS result`,
 commercialSave:`SELECT airlinerra_game.section9_save_owned_commercial_plan_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::numeric,$5::numeric,$6::numeric) AS result`,
 commercialRead:`SELECT airlinerra_game.section9_get_owned_commercial_plan_v1(
  $1::uuid,$2::uuid,$3::uuid) AS result`,
 routeFinancials:`SELECT airlinerra_game.section9_owned_route_financial_dashboard_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::integer,$5::integer) AS result`,
 partnershipList:`SELECT airlinerra_game.section9_list_owned_partnerships_v1(
  $1::uuid,$2::uuid) AS result`,
 partnershipPropose:`SELECT airlinerra_game.section9_manage_partnership_v1(
  $1::uuid,$2::uuid,'propose'::text,$3::text,NULL::bigint) AS result`,
 partnershipDecision:`SELECT airlinerra_game.section9_manage_partnership_v1(
  $1::uuid,$2::uuid,$3::text,NULL::text,$4::bigint) AS result`,
 rotationPreview:`SELECT airlinerra_game.section9_owned_aircraft_rotation_preview_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::date,$5::integer) AS result`,
 operationsPreview:`SELECT airlinerra_game.section9_owned_commercial_activation_preflight_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::date,$5::integer) AS result`,
 crewRoster:`SELECT airlinerra_game.section9_owned_crew_roster_preview_v1(
  $1::uuid,$2::uuid,$3::uuid) AS result`,
 crewOffers:`SELECT airlinerra_game.section9_owned_crew_offers_v1(
  $1::uuid,$2::uuid,$3::uuid) AS result`,
 crewHire:`SELECT airlinerra_game.section9_hire_owned_game_crew_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::integer) AS result`,
 crewSalary:`SELECT airlinerra_game.section9_owned_game_crew_salary_preview_v1(
  $1::uuid,$2::uuid) AS result`,
 crewPlan:`SELECT airlinerra_game.section9_plan_owned_crew_duty_v1(
  $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text) AS result`,
 check:`SELECT airlinerra_game.section5_schedule_activation_readiness_v1($1::uuid,$2::uuid) AS result`,
 delete:`DELETE FROM airlinerra_game.airline_flight_schedule_drafts_v1 s
   USING airlinerra_game.airlines a
   WHERE s.id=$1::uuid AND a.id=s.airline_id AND a.id=$2::uuid
    AND a.owner_player_id=$3::uuid AND s.status='draft'
   RETURNING s.id::text AS id`
});
export const LOCAL_TRANSFER_CALENDAR_SQL=`WITH items AS (
 SELECT i.order_id,i.aircraft_inventory_id,i.world_id,i.hybrid_confirmed_at,i.hybrid_review,i.hybrid_planning_deadline_at,
 i.status AS intent_status,l.id,l.leg_number,l.origin_airport_key,l.destination_airport_key,l.minutes,l.status,l.departure_utc,l.arrival_utc,l.cost_usd
 FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 i
 JOIN airlinerra_game.airlines a ON a.id=i.airline_id AND a.owner_player_id=$2::uuid
 JOIN airlinerra_game.acquisition_ferry_legs_v1 l ON l.order_id=i.order_id
 WHERE i.airline_id=$1::uuid AND i.world_id=1 AND i.status='ferry_reserved' AND l.status='pending'
 UNION ALL
 SELECT i.order_id,i.aircraft_inventory_id,i.world_id,i.hybrid_confirmed_at,i.hybrid_review,i.hybrid_planning_deadline_at,i.status,
 NULL::uuid,leg.n::integer,leg.q->>'origin',leg.q->>'destination',(leg.q->'phases'->>'totalMinutes')::int,'planning',NULL::timestamptz,NULL::timestamptz,(leg.q->>'directOperatingCostUsd')::numeric
 FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 i
 JOIN airlinerra_game.airlines a ON a.id=i.airline_id AND a.owner_player_id=$2::uuid
 CROSS JOIN LATERAL jsonb_array_elements(CASE i.quote->>'status'
 WHEN 'direct_transfer_quote' THEN jsonb_build_array(i.quote)
 WHEN 'multileg_transfer_quote' THEN i.quote->'legs' ELSE '[]'::jsonb END) WITH ORDINALITY leg(q,n)
 WHERE i.airline_id=$1::uuid AND i.world_id=1 AND i.status='quoted' AND i.hybrid_review->>'status' IN ('ready','waiting_for_operating_window')
), timed AS (
 SELECT *,coalesce(departure_utc,(hybrid_review->'legSchedule'->(leg_number-1)->>'departureAt')::timestamptz,CASE WHEN leg_number=1 THEN (hybrid_review->>'earliestDepartureAt')::timestamptz END) AS proposed_departure FROM items
)
SELECT coalesce(t.id::text,t.order_id::text||':planned:'||t.leg_number) AS id,t.aircraft_inventory_id::text AS "aircraftInventoryId",
 'transfer' AS kind,'Aircraft transfer · leg '||t.leg_number AS label,
 t.proposed_departure AS "startUtc",coalesce(t.arrival_utc,t.proposed_departure+make_interval(mins=>t.minutes)) AS "arrivalUtc",
 coalesce(t.arrival_utc,t.proposed_departure+make_interval(mins=>t.minutes)) AS "endUtc",0 AS "turnaroundMinutes",
 CASE WHEN t.departure_utc IS NOT NULL THEN 'scheduled' WHEN t.intent_status='ferry_reserved' THEN 'reserved — time estimated' WHEN t.hybrid_confirmed_at IS NOT NULL THEN 'manually confirmed — estimate' ELSE 'automatic plan — estimate' END AS status,
 coalesce(a.airport_code,t.origin_airport_key) AS "fromCode",coalesce(b.airport_code,t.destination_airport_key) AS "toCode",t.minutes AS "airborneMinutes",t.cost_usd AS "costUsd"
 FROM timed t LEFT JOIN airlinerra_game.approved_game_airports a ON a.world_id=t.world_id AND a.airport_key=t.origin_airport_key
 LEFT JOIN airlinerra_game.approved_game_airports b ON b.world_id=t.world_id AND b.airport_key=t.destination_airport_key
 ORDER BY "startUtc" NULLS LAST,id`;
export const LOCAL_AIRCRAFT_HISTORY_SQL=SCHEDULE_SQL.aircraftHistory
 .replace('s.flight_number AS "flightNumber",','s.flight_number AS "flightNumber",CASE WHEN l.id IS NOT NULL THEN \'Aircraft transfer\' ELSE NULL END AS "movementLabel",')
 .replace('f.passenger_count AS passengers,f.cargo_tonnes::text AS "cargoTonnes",','CASE WHEN l.id IS NOT NULL THEN 0 ELSE f.passenger_count END AS passengers,CASE WHEN l.id IS NOT NULL THEN \'0\' ELSE f.cargo_tonnes::text END AS "cargoTonnes",')
 .replace('(f.ticket_income_usd+f.cargo_income_usd+f.other_income_usd)::text AS "incomeUsd",','CASE WHEN l.id IS NOT NULL THEN \'0\' ELSE (f.ticket_income_usd+f.cargo_income_usd+f.other_income_usd)::text END AS "incomeUsd",')
 .replace('(f.airport_navigation_cost_usd+f.fuel_cost_usd+f.crew_cost_usd+f.maintenance_cost_usd+f.ownership_cost_usd+f.other_cost_usd)::text AS "costUsd",','coalesce((-e.amount_usd)::text,(f.airport_navigation_cost_usd+f.fuel_cost_usd+f.crew_cost_usd+f.maintenance_cost_usd+f.ownership_cost_usd+f.other_cost_usd)::text) AS "costUsd",')
 .replace('WHERE p.actual_event_utc<m.actual_event_utc','LEFT JOIN airlinerra_game.acquisition_ferry_legs_v1 l ON l.id=m.acquisition_ferry_leg_id AND l.status=\'arrived\' AND l.physical_flight_id=u.physical_flight_id LEFT JOIN airlinerra_game.airline_ledger e ON e.id=l.expense_ledger_id AND e.airline_id=i.airline_id AND e.entry_kind=\'EXPENSE\' WHERE p.actual_event_utc<m.actual_event_utc');
export function createFlightScheduleHandler({verifyUserToken,database,localWorld1ReadOnly=false}={}){
 if(typeof verifyUserToken!=='function'||typeof database?.connect!=='function')
  throw Error('Verified private flight schedule dependencies required');
 return async function handleFlightSchedule(request){
  if(!(request instanceof Request))return respond(400,{error:'Invalid request'});
  if(request.method!=='POST')return respond(405,{error:'POST required'});
  if(request.headers.get('origin')!==ORIGIN||
    request.headers.get('x-airlinerra-route')!==FLIGHT_SCHEDULE_API_ROUTE)
   return respond(403,{error:'Forbidden'});
  if(request.headers.get('content-type')!=='application/json')
   return respond(415,{error:'JSON required'});
  const token=TOKEN.exec(request.headers.get('authorization')||'')?.[1];
  if(!token)return respond(401,{error:'Verified session required'});
  let body;
  try{
   const raw=await request.arrayBuffer();
   if(raw.byteLength>2048)return respond(413,{error:'Request too large'});
   body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
  }catch{return respond(400,{error:'Invalid JSON body'});}
  if(!validateFlightSchedulePayload(body))return respond(400,{error:'Invalid schedule request'});
  if(localWorld1ReadOnly&&!['aircraft-calendar','aircraft-history','aircraft-reliability'].includes(body.action))return respond(403,{error:'LOCAL_SCHEDULE_READ_ONLY'});
  const auth=await verifyUserToken(token);
  const userId=auth?.user?.id;
  if(auth?.error||!uuid(userId))return respond(401,{error:'Verified session required'});
  let client;
  try{
   client=await database.connect();
   if(['maintenance-policy-list','maintenance-policy-save'].includes(body.action)){
    const q=await client.query(SCHEDULE_SQL.maintenancePolicy,[userId,body.airlineId,body.aircraftInventoryId,body.action==='maintenance-policy-save'?'save':'list',body.checkCode??null,body.airportKey??null,body.providerKey??null,body.enabled??null,body.maxCostUsd??null,body.allowRelocation??false,body.maxTripCostUsd??null]);
    const r=q.rows?.[0]?.result;
    if(q.rowCount!==1||!r)return respond(503,{error:'MAINTENANCE_POLICY_UNVERIFIED'});
    if(r.saved===false&&['invalid_maintenance_policy_quote','invalid_relocation_budget'].includes(r.status))return respond(200,r);
    if(r.status!=='aircraft_auto_maintenance_policies'||r.aircraftInventoryId!==body.aircraftInventoryId||r.ledgerPosted!==false||!Array.isArray(r.policies))return respond(503,{error:'MAINTENANCE_POLICY_UNVERIFIED'});
    return respond(200,r);
   }
   if(body.action==='aircraft-history'){
    const q=await client.query(localWorld1ReadOnly?LOCAL_AIRCRAFT_HISTORY_SQL:SCHEDULE_SQL.aircraftHistory,[userId,body.airlineId,body.aircraftInventoryId]);
    if(q.rowCount!==1)return respond(403,{error:'Aircraft not owned by this account'});
    const r=q.rows?.[0];
    if(r?.aircraftInventoryId!==body.aircraftInventoryId||!Array.isArray(r.flights)||r.flights.length>10||
       !Number.isInteger(r.completedCount)||!Number.isInteger(r.settledCount)||r.completedCount<r.flights.length||r.settledCount<0||r.settledCount>r.completedCount||
       (r.averageCostUsd!==null&&!/^\d+(\.\d+)?$/.test(String(r.averageCostUsd))))return respond(503,{error:'AIRCRAFT_HISTORY_UNVERIFIED'});
    return respond(200,{status:'verified_aircraft_history',readOnly:true,...r});
   }
   if(body.action==='aircraft-reliability'){
    const q=await client.query(SCHEDULE_SQL.aircraftReliability,[userId,body.airlineId,body.aircraftInventoryId]);const r=q.rows?.[0]?.result;
    if(q.rowCount!==1||!r||r.aircraftInventoryId!==body.aircraftInventoryId||r.readOnly!==true||r.ledgerPosted!==false)return respond(503,{error:'AIRCRAFT_RELIABILITY_UNVERIFIED'});
    if(r.status==='reliability_baseline_unavailable')return respond(200,r);
    if(r.status!=='aircraft_reliability_preview'||r.dispatchEffectsEnabled!==false||typeof r.overloaded!=='boolean'||['conditionPct','utilizationPct','operationalReliabilityPct','technicalDelayProbabilityPct'].some(k=>typeof r[k]!=='number'||!Number.isFinite(r[k])||r[k]<0||r[k]>100))return respond(503,{error:'AIRCRAFT_RELIABILITY_UNVERIFIED'});
    return respond(200,r);
   }
   if(body.action==='maintenance-relocation-status'){
    const q=await client.query(SCHEDULE_SQL.relocationStatus,[userId,body.airlineId,body.aircraftInventoryId]);const r=q.rows?.[0]?.result;
    if(q.rowCount!==1||r?.status!=='owned_relocation_status'||r.aircraftInventoryId!==body.aircraftInventoryId||r.readOnly!==true||r.ledgerPosted!==false||!Array.isArray(r.trips)||typeof r.bookingEnabled!=='boolean')return respond(503,{error:'RELOCATION_STATUS_UNVERIFIED'});
    return respond(200,r);
   }
   if(body.action==='maintenance-relocation-reserve'){
    const q=await client.query(SCHEDULE_SQL.relocationReserve,[userId,body.airlineId,body.aircraftInventoryId,body.checkCode,body.airportKey,body.providerKey,body.startUtc,body.expectedTotalUsd,body.requestKey]);const r=q.rows?.[0]?.result;
    if(q.rowCount!==1||!r||typeof r.status!=='string')return respond(503,{error:'RELOCATION_RESERVATION_UNVERIFIED'});
    if(r.created===true&&(r.status!=='reserved'||!uuid(r.tripId)||r.slotsReserved!==4||r.passengers!==0||r.ticketRevenueUsd!==0||r.ledgerPosted!==false))return respond(503,{error:'RELOCATION_RESERVATION_UNVERIFIED'});
    return respond(200,r);
   }
   if(body.action==='maintenance-relocation-recover'){
    const q=await client.query(SCHEDULE_SQL.relocationRecover,[userId,body.airlineId,body.tripId,body.startUtc,body.aircraftInventoryId]);const r=q.rows?.[0]?.result;
    if(q.rowCount!==1||!r||typeof r.status!=='string'||r.ledgerPosted!==false)return respond(409,{error:'RELOCATION_RECOVERY_UNVERIFIED'});
    if(r.rescheduled===true&&(r.tripId!==body.tripId||r.slotsReserved!==2||r.status!=='return_rescheduled'))return respond(503,{error:'RELOCATION_RECOVERY_UNVERIFIED'});
    return respond(200,r);
   }
   if(body.action==='maintenance-relocation-cancel'){
    const q=await client.query(SCHEDULE_SQL.relocationCancel,[userId,body.airlineId,body.tripId,body.aircraftInventoryId]);const r=q.rows?.[0]?.result;
    if(q.rowCount!==1||!r||typeof r.status!=='string'||r.ledgerPosted!==false)return respond(409,{error:'RELOCATION_CANCELLATION_UNVERIFIED'});
    return respond(200,r);
   }
   if(body.action==='maintenance-relocation-quote'){
    const q=await client.query(SCHEDULE_SQL.maintenanceRelocationQuote,[userId,body.airlineId,body.aircraftInventoryId,body.checkCode,body.airportKey,body.providerKey,body.startUtc??null]);
    const r=q.rows?.[0]?.result;
    if(q.rowCount!==1||!r||typeof r.status!=='string'||r.readOnly!==true||r.ledgerPosted!==false)return respond(503,{error:'MAINTENANCE_RELOCATION_QUOTE_UNVERIFIED'});
    if(r.status==='maintenance_relocation_quote'&&(r.aircraftInventoryId!==body.aircraftInventoryId||r.providerAirportKey!==body.airportKey||r.provider?.providerKey!==body.providerKey||r.bookable!==false||r.passengers!==0||r.ticketRevenueUsd!==0||r.airportSlotsReserved!==false||r.providerCapacityReserved!==false||r.positionChanged!==false||!Number.isFinite(Number(r.totalEstimatedUsd))||!Array.isArray(r.preliminaryBlockers)))return respond(503,{error:'MAINTENANCE_RELOCATION_QUOTE_UNVERIFIED'});
    return respond(200,r);
   }
   if(body.action==='maintenance-provider-book'){
    const q=await client.query(SCHEDULE_SQL.maintenanceProviderBook,[userId,body.airlineId,body.aircraftInventoryId,body.checkCode,body.airportKey,body.providerKey,body.startUtc??null]);
    const r=q.rows?.[0]?.result;
    if(q.rowCount!==1||!r||typeof r.status!=='string')return respond(503,{error:'MAINTENANCE_PROVIDER_BOOKING_UNVERIFIED'});
    if(r.created===false)return respond(200,r);
    if(r.status!=='scheduled'||r.created!==true||r.providerKey!==body.providerKey||r.airportKey!==body.airportKey||r.checkCode!==body.checkCode||r.chargedNow!==false||r.chargedAtServiceCompletion!==true||r.ledgerPosted!==false||!(Number(r.quotedCostUsd)>0))return respond(503,{error:'MAINTENANCE_PROVIDER_BOOKING_UNVERIFIED'});
    return respond(200,r);
   }
   if(body.action==='maintenance-provider-quotes'){
    const r=await client.query(SCHEDULE_SQL.maintenanceProviderQuotes,[userId,body.airlineId,body.aircraftInventoryId,body.checkCode,body.airportKey??null]);
    const q=r.rows?.[0]?.result;
    if(r.rowCount!==1||q?.status!=='ai_maintenance_quote_directory'||q.aircraftInventoryId!==body.aircraftInventoryId||q.checkCode!==body.checkCode||q.readOnly!==true||q.ledgerPosted!==false||!Array.isArray(q.quotes))return respond(409,{error:'MAINTENANCE_PROVIDER_QUOTES_UNAVAILABLE'});
    return respond(200,q);
   }
   if(body.action==='aircraft-calendar'){
    const owner=await client.query(SCHEDULE_SQL.owner,[body.airlineId,userId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    if(localWorld1ReadOnly){
     // An unavailable commercial calendar must not hide an independently verified ferry booking.
     const transfers=await client.query(LOCAL_TRANSFER_CALENDAR_SQL,[body.airlineId,userId]);
     let fleet=[],events=[],commercialCalendarAvailable=true;
     try{
      fleet=(await client.query(SCHEDULE_SQL.fleet,[body.airlineId])).rows;
      events=(await client.query(SCHEDULE_SQL.aircraftCalendar,[body.airlineId,userId])).rows;
     }catch(error){commercialCalendarAvailable=false;console.warn('Airlinerra local commercial calendar unavailable SQLSTATE',error?.code||'unknown');}
     return respond(200,{status:'verified_aircraft_calendar',readOnly:true,calendarCoverage:'includes_previous_utc_day',fleet,events:[...events,...transfers.rows],localWorld1:true,commercialCalendarAvailable});
    }
    const [fleet,events]=await Promise.all([client.query(SCHEDULE_SQL.fleet,[body.airlineId]),client.query(SCHEDULE_SQL.aircraftCalendar,[body.airlineId,userId])]);
    return respond(200,{status:'verified_aircraft_calendar',readOnly:true,calendarCoverage:'includes_previous_utc_day',fleet:fleet.rows,events:events.rows});
   }
   if(body.action==='list'){
    const owner=await client.query(SCHEDULE_SQL.owner,[body.airlineId,userId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const [fleet,drafts,plans]=await Promise.all([
      client.query(SCHEDULE_SQL.fleet,[body.airlineId]),
      client.query(SCHEDULE_SQL.drafts,[body.airlineId]),
      client.query(SCHEDULE_SQL.planList,[body.airlineId])
    ]);
    let closures=[];
    try{closures=(await client.query(SCHEDULE_SQL.routeClosureList,[body.airlineId])).rows;}
    catch(error){if(error?.code!=='42P01')throw error;}
    const closing=new Map(closures.map(x=>[x.scheduleId,x]));
    return respond(200,{readOnly:false,activationAvailable:false,
      fleet:fleet.rows,drafts:drafts.rows,plans:plans.rows.map(p=>({...p,routeClosure:closing.get(p.serverScheduleId)||null}))});
   }
   if(body.action==='booking-window-preview'){
    const response=await client.query(SCHEDULE_SQL.bookingWindowPreview,[
     userId,body.airlineId,body.scheduleId
    ]);
    const result=response.rows[0]?.result;
    if(response.rowCount!==1||!result)
     return respond(404,{error:'OWNED_SCHEDULE_OR_GAME_CLOCK_NOT_AVAILABLE'});
    if(result.readOnly!==true||result.bookingEnabled!==false||
       result.passengerBookingsCreated!==false||result.ledgerPosted!==false||
       result.worldId!==1||result.scheduleId!==body.scheduleId||
       result.status!=='seven_day_preview_only'||
       result.windowDays!==7||!Array.isArray(result.occurrences)||
       result.occurrences.length>7||
       result.occurrences.some(x=>x.bookingEnabled!==false||
        x.status!=='not_saleable'||x.passengerBookings!==null))
     return respond(503,{error:'UNSAFE_BOOKING_PREVIEW_RESPONSE'});
    return respond(200,result);
   }
   if(['route-cancellation-preview','route-cancellation-confirm'].includes(body.action)){
    const confirm=body.action==='route-cancellation-confirm';
    const result=await client.query(SCHEDULE_SQL.routeCancellation,[userId,body.airlineId,body.scheduleId,body.mode,body.occurrenceId??null,confirm?body.effectiveUtc:null,confirm?body.quote:null,confirm?body.requestId:null]);
    const r=result.rows?.[0]?.result;
    if(result.rowCount!==1||!r||typeof r.status!=='string'||typeof r.confirmed!=='boolean'||(r.confirmed===true&&(!confirm||r.scheduleId!==body.scheduleId||r.mode!==body.mode||!['route_closed','closure_scheduled','awaiting_final_flights','flight_cancelled'].includes(r.status))))return respond(503,{error:'Unverified route cancellation response'});
    return respond(200,r);
   }
   if(body.action==='plan-delete'){
    const result=await client.query(SCHEDULE_SQL.planDelete,[
     userId,body.airlineId,body.planId
    ]);
    if(result.rowCount!==1)
     return respond(409,{error:'PLAN_NOT_CANCELLABLE',
      reason:'NOT_OWNED_OR_HAS_OPERATIONAL_SCHEDULE'});
    return respond(200,{deleted:true,...result.rows[0],
     passengerBookingsChanged:false,airportSlotsChanged:false,ledgerPosted:false,
     message:'Inactive planning route deleted. No flight or commercial booking changed.'});
   }
   if(body.action==='commissioning-status'||body.action==='commissioning-request'){
    // The authenticated owner can request/status a starter inspection once.
    // This never approves condition, age, maintenance or flight operations.
    const action=body.action==='commissioning-request'?'request':'status';
    const response=await client.query(SCHEDULE_SQL.commissioning,[
      userId,body.airlineId,body.aircraftInventoryId,action
    ]);
    const result=response.rows?.[0]?.result;
    if(response.rowCount!==1||!result||
       typeof result.status!=='string'||
       result.flightActivated!==false||
       result.inspectionCompleted!==false||
       result.created!==true&&result.created!==false||
       (result.ledgerPosted!==undefined&&result.ledgerPosted!==false))
      return respond(503,{error:'COMMISSIONING_STATUS_UNVERIFIED'});
    if(result.status.startsWith('blocked_'))
      return respond(409,{...result,commissioningPending:false});
    // Record only the six independently corroborated game-data checks.
    // This is NOT a physical inspection, maintenance sign-off, or clearance.
    let gameData=null;
    if(result.status!=='not_requested'){
     const follow=await client.query(SCHEDULE_SQL.commissioningDataInspection,[
      userId,body.airlineId,body.aircraftInventoryId,
      action==='request'?'run':'status'
     ]);
     gameData=follow.rows?.[0]?.result;
     if(follow.rowCount!==1||!gameData||
        typeof gameData.status!=='string'||
        gameData.flightActivated!==false||
        gameData.ledgerPosted!==false||
        gameData.maintenanceReady!==false||
        gameData.conditionVerified!==false||
        gameData.manufactureYearVerified!==false||
        gameData.maintenanceInspectionCompleted!==false||
        !Number.isInteger(gameData.dataChecksPassed??0)||
        (gameData.dataChecksPassed??0)>6)
      return respond(503,{error:'COMMISSIONING_GAME_DATA_EVIDENCE_UNAVAILABLE'});
     if(gameData.status==='game_data_inspection_blocked')
      return respond(409,{...result,
       status:gameData.status,gameDataInspectionComplete:false,
       blockingRequirements:gameData.blockingRequirements||[],
       commissioningPending:true});
    }
    // Game age and condition are separate from real aircraft records.
    // Initialize once only following an explicit owner request and six checks.
    let gameAirframe=null,gameMaintenance=null;
    if(gameData?.status==='in_review'){
     const gameInit=await client.query(SCHEDULE_SQL.commissioningGameAirframe,[
      userId,body.airlineId,body.aircraftInventoryId,
      action==='request'?'initialize':'status'
     ]);
     gameAirframe=gameInit.rows?.[0]?.result;
     if(gameInit.rowCount!==1||!gameAirframe||
        gameAirframe.dispatchApproved!==false||
        gameAirframe.flightActivated!==false||
        gameAirframe.ledgerPosted!==false||
        gameAirframe.physicalConditionVerified!==false||
        gameAirframe.realManufactureYearVerified!==false)
      return respond(503,{error:'GAME_AIRFRAME_BASELINE_UNVERIFIED'});
     if(gameAirframe.status==='not_initialized'&&action==='status'){
      return respond(200,{...result,status:gameData.status,
       gameDataInspectionComplete:gameData.gameDataInspectionComplete===true,
       gameDataChecksPassed:gameData.dataChecksPassed??0,
       gameDataChecksRequired:6,gameAgeYears:null,gameConditionPct:null,
       gameMaintenanceDue:null,gameMaintenanceGrounded:true,
       physicalConditionVerified:false,manufactureYearVerified:false,
       physicalInspectionCompleted:false,aircraftClearedForFlight:false,
       commissioningPending:true});
     }
     const gameDue=await client.query(SCHEDULE_SQL.maintenanceGameDue,[
      userId,body.airlineId,body.aircraftInventoryId,
      // Owner does not supply or choose the authoritative game day.
      // This read uses the same private clock that anchors the service model.
      // Readback is still guarded against incomplete/unsafe output.
      (await client.query(
       'SELECT confirmed_game_date FROM airlinerra_game.holding_world_clock_v1 WHERE world_id=1'
      )).rows?.[0]?.confirmed_game_date
     ]);
     gameMaintenance=gameDue.rows?.[0]?.result;
     if(gameDue.rowCount!==1||!gameMaintenance||
        gameMaintenance.readOnly!==true||
        gameMaintenance.maintenanceReady!==false||
        gameMaintenance.dispatchApproved!==false||
        gameMaintenance.flightActivated!==false||
        gameMaintenance.ledgerPosted!==false||
        gameMaintenance.gameDatePrecisionOnly!==true||
        !Array.isArray(gameMaintenance.checks)||
        gameMaintenance.checks.length!==6||
        typeof gameMaintenance.gameMaintenanceGrounded!=='boolean')
      return respond(503,{error:'GAME_MAINTENANCE_DUE_UNVERIFIED'});
    }
    return respond(200,{...result,
     status:gameData?.status??result.status,
     gameDataInspectionComplete:gameData?.gameDataInspectionComplete===true,
     gameDataChecksPassed:gameData?.dataChecksPassed??0,
     gameDataChecksRequired:gameData?.requiredDataChecks??6,
     gameAgeYears:gameMaintenance?.gameAgeYears??null,
     gameConditionPct:gameMaintenance?.gameConditionPct??null,
     gameMaintenanceDue:gameMaintenance?.checks??null,
     gameMaintenanceGrounded:gameMaintenance?.gameMaintenanceGrounded??true,
     gameMaintenanceDueCount:gameMaintenance?.dueCheckCount??null,
     gameMaintenanceDateOnly:true,
     physicalConditionVerified:false,manufactureYearVerified:false,
     physicalInspectionCompleted:false,aircraftClearedForFlight:false,
     commissioningPending:['requested','in_review'].includes(gameData?.status??result.status)});
   }
   if(['maintenance-job-status','maintenance-job-book','maintenance-job-cancel'].includes(body.action)){
    // New game maintenance job lifecycle: private owner/aircraft/clock/airport checks.
    // No real aircraft inspection, fleet activation, fuel charge or financial posting.
    const task=body.action==='maintenance-job-book'?'book':
      body.action==='maintenance-job-cancel'?'cancel':'status';
    const query=await client.query(SCHEDULE_SQL.maintenanceGameJob,[
      userId,body.airlineId,body.aircraftInventoryId,task,body.checkCode??null
    ]);
    const result=query.rows?.[0]?.result;
    if(query.rowCount!==1||!result||typeof result.status!=='string'||
       result.flightActivated!==false||result.ledgerPosted!==false||
       result.status==='scheduled'&&(
        result.created!==true||typeof result.jobId!=='string'||
        result.gameJobOnly!==true||
        result.chargedNow!==false||result.chargedAtServiceCompletion!==true||
        !Number.isFinite(Number(result.quotedCostUsd))||
        Number(result.quotedCostUsd)<=0))
      return respond(503,{error:'GAME_MAINTENANCE_JOB_RESPONSE_UNVERIFIED'});
    if(result.status==='scheduled'||result.status==='game_maintenance_jobs'||
       result.status==='cancelled')return respond(200,result);
    return respond(409,{...result,created:false,aircraftClearedForFlight:false});
   }
   if(body.action==='operational-roundtrip-stage'){
    const owner=await client.query(SCHEDULE_SQL.owner,[body.airlineId,userId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const response=await client.query(SCHEDULE_SQL.roundtripStage,[
      body.requestKey,userId,body.airlineId,body.aircraftInventoryId,
      body.outboundFlightNumber,body.returnFlightNumber,
      body.originAirportKey,body.destinationAirportKey,body.referenceDepartureUtc,body.referenceArrivalUtc,
      body.returnDepartureUtc,body.returnArrivalUtc,JSON.stringify(body.weeklySchedule),
      JSON.stringify(body.returnWeeklySchedule),body.departureStand,body.arrivalStand,
      body.returnDepartureStand,body.returnArrivalStand,body.turnaroundMinutes,
      body.outboundFareUsd,body.returnFareUsd
    ]);
    const result=response.rows?.[0]?.result;
    if(response.rowCount!==1||!result||result.ledgerPosted!==false)
     return respond(503,{error:'ROUNDTRIP_STAGE_RESPONSE_UNVERIFIED'});
    if(result.status==='paired_drafts_saved_for_independent_certification'&&
       result.pairStaged===true&&result.pairKey===body.requestKey&&
       uuid(result.outboundScheduleId)&&uuid(result.returnScheduleId)&&result.outboundScheduleId!==result.returnScheduleId&&
       result.operatingRouteCreated===false&&result.ticketSalesAvailable===false)
      return respond(202,{...result,routeCreated:false,bookingEnabled:false});
    if(result.status==='certification_pair_already_staged'&&result.replayed===true&&
       uuid(result.outboundScheduleId)&&uuid(result.returnScheduleId)&&
       ['awaiting_independent_certification','activated'].includes(result.certificationStatus))
      return respond(200,{...result,routeCreated:result.certificationStatus==='activated',bookingEnabled:result.certificationStatus==='activated'});
    if(result.pairStaged===false&&result.operatingRouteCreated===false&&
       typeof result.status==='string'&&result.status.startsWith('blocked_'))
      return respond(409,{...result,routeCreated:false,bookingEnabled:false});
    return respond(503,{error:'ROUNDTRIP_STAGE_RESPONSE_UNVERIFIED'});
   }
   if(body.action==='operational-roundtrip-create'){
    // Atomic owner-scoped DB function. It must NEVER silently retain
    // one half of a route, reserve orphan slots, or report a draft as live.
    const owner=await client.query(SCHEDULE_SQL.owner,[body.airlineId,userId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const response=await client.query(SCHEDULE_SQL.roundtripAtomicCreate,[
      userId,body.airlineId,body.aircraftInventoryId,
      body.outboundFlightNumber,body.returnFlightNumber,
      body.originAirportKey,body.destinationAirportKey,
      body.referenceDepartureUtc,body.referenceArrivalUtc,
      body.returnDepartureUtc,body.returnArrivalUtc,
      JSON.stringify(body.weeklySchedule),JSON.stringify(body.returnWeeklySchedule),
      body.departureStand,body.arrivalStand,body.returnDepartureStand,
      body.returnArrivalStand,body.turnaroundMinutes
    ]);
    const result=response.rows?.[0]?.result;
    const blocked=['blocked_flight_number_already_used',
      'blocked_roundtrip_game_model','blocked_operational_releases_not_ready',
      'blocked_airport_capacity_not_configured','blocked_pair_capacity_or_rotation_changed'];
    if(response.rowCount!==1||!result||!blocked.includes(result.status)||
      result.routeCreated!==false||result.outboundCreated!==false||
      result.returnCreated!==false||result.slotsReserved!==false||
      result.flightActivated!==false||result.bookingEnabled!==false||
      result.ledgerPosted!==false)
     return respond(503,{error:'ATOMIC_ROUNDTRIP_NOT_OPERATIONALLY_CONFIRMED',
      routeCreated:false});
    return respond(409,{...result,routeCreated:false,
      message:'Both flights NOT CREATED. Operating permissions or flight execution are not ready.'});
   }
   if(body.action==='roundtrip-preview'){
    // Preview ONLY. Two proposed flights are checked together with the
    // existing aircraft rotations and both airports' slot capacities.
    // No temporary schedule, slot, licence or financial entry is created.
    const owner=await client.query(SCHEDULE_SQL.owner,[body.airlineId,userId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const response=await client.query(SCHEDULE_SQL.roundtripPreview,[
      userId,body.airlineId,body.aircraftInventoryId,
      body.originAirportKey,body.destinationAirportKey,
      body.referenceDepartureUtc,body.referenceArrivalUtc,
      body.returnDepartureUtc,body.returnArrivalUtc,
      JSON.stringify(body.weeklySchedule),JSON.stringify(body.returnWeeklySchedule),
      body.departureStand,body.arrivalStand,body.returnDepartureStand,
      body.returnArrivalStand,body.turnaroundMinutes
    ]);
    const result=response.rows?.[0]?.result;
    if(response.rowCount!==1||result?.readOnly!==true||
       result?.gameEvidenceType!=='GAME_ESTIMATE_NOT_OFFICIAL_CLEARANCE'||
       result.flightsCreated!==0||result.slotsReserved!==false||
       result.flightActivated!==false||result.ledgerPosted!==false||
       !['ROUNDTRIP_GAME_PREVIEW_PASSED','ROUNDTRIP_GAME_PREVIEW_BLOCKED',
        'ROUNDTRIP_TURNAROUND_TOO_SHORT'].includes(result.status))
     return respond(503,{error:'ROUNDTRIP_PREVIEW_NOT_VERIFIED'});
    return respond(200,result);
   }
   if(body.action==='operational-single-create'){
    const owner=await client.query(SCHEDULE_SQL.owner,[body.airlineId,userId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    // Do not silently discard unsupported fare classes/services or deferred launches.
    if(!Number.isInteger(body.fares.economy)||body.fares.economy<1||
       ['premium','business','first'].some(label=>body.fares[label]!==null)||
       body.service.cargo!=='none'||
       body.service.onboard!=='basic'||body.service.baggage!=='standard'||(body.launchDelayDays??0)!==0)
     return respond(409,{error:'SINGLE_ROUTE_PHASE1_OPTIONS_UNSUPPORTED',reason:'SINGLE_ROUTE_PHASE1_OPTIONS_UNSUPPORTED',routeCreated:false});
    const response=await client.query(SCHEDULE_SQL.singleCreate,[
     userId,body.airlineId,body.aircraftInventoryId,body.flightNumber,
     body.originAirportKey,body.destinationAirportKey,JSON.stringify(body.weeklySchedule),
     body.departureStand??'terminal',body.arrivalStand,body.turnaroundMinutes,body.fares.economy,body.service.cabinPackageId??'basic'
    ]);
    const result=response.rows?.[0]?.result;
    if(response.rowCount!==1||!result)return respond(503,{error:'SINGLE_ROUTE_RECEIPT_UNAVAILABLE',routeCreated:false});
    if(result.status==='active'&&result.routeCreated===true&&result.activated===true&&
       result.slotsReserved===true&&result.bookingEnabled===true&&uuid(result.scheduleId)&&result.ledgerPosted===false)
     return respond(200,result);
    if(typeof result.status==='string'&&/^blocked_[a-z_]+$/.test(result.status)&&result.routeCreated===false)
     return respond(409,{error:'ROUTE_CREATION_BLOCKED',reason:result.status,routeCreated:false,
      details:result.details||null,clearanceType:result.clearanceType||null});
    return respond(503,{error:'SINGLE_ROUTE_RECEIPT_UNAVAILABLE',routeCreated:false});
   }
   if(body.action==='operational-create'){
    // Create route never silently saves a planning-only record.
    // Owner-scoped, zero-write readiness check; no fabricated approvals.
    const owner=await client.query(SCHEDULE_SQL.owner,[body.airlineId,userId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const live=await client.query(SCHEDULE_SQL.operationalReadiness);
    const state=live.rows?.[0];
    if(live.rowCount!==1||!state)return respond(503,{
     error:'OPERATIONAL_READINESS_UNAVAILABLE',routeCreated:false});
    const missing=[];
    if(state.world_state!=='active'||!state.authoritative_clock_connected||
       !state.clock_producer_enabled)
     missing.push('WORLD_CLOCK_NOT_READY');
    const physical=await client.query(SCHEDULE_SQL.aircraftPrerequisites,[
     userId,body.airlineId,body.aircraftInventoryId,body.originAirportKey
    ]);
    const aircraft=physical.rows?.[0];
    if(physical.rowCount!==1||!aircraft){
     missing.push('AIRCRAFT_NOT_IN_AIRLINE_FLEET');
    }else{
     if(aircraft.aircraftInService!==true)missing.push('AIRCRAFT_NOT_IN_SERVICE');
     if(aircraft.startingLocationVerified!==true)
      missing.push('AIRCRAFT_STARTING_LOCATION_NOT_VERIFIED');
     else if(aircraft.atOrigin!==true)
      missing.push('AIRCRAFT_NOT_VERIFIED_AT_ORIGIN');
     if(aircraft.gameFuelEstimateReady!==true)
      missing.push('AIRCRAFT_FUEL_GAME_INPUTS_INCOMPLETE');
     if(aircraft.fuelDispatchModelApproved!==true)
      missing.push('AIRCRAFT_FUEL_DISPATCH_MODEL_NOT_APPROVED');
     if(aircraft.fuelAccountingModelApproved!==true)
      missing.push('AIRCRAFT_FUEL_ACCOUNTING_MODEL_NOT_APPROVED');
     if(aircraft.maintenanceBaselineVerified!==true)
      missing.push('AIRCRAFT_MAINTENANCE_BASELINE_NOT_VERIFIED');
    }
    // Independent owner/clock-scoped maintenance verification. This is
    // read-only and can never manufacture condition, age, or completed checks.
    let maintenance=null;
    if(physical.rowCount===1&&aircraft){
     const receipt=await client.query(SCHEDULE_SQL.maintenanceReadiness,[
      userId,body.airlineId,body.aircraftInventoryId,state.confirmed_game_date
     ]);
     maintenance=receipt.rows?.[0]?.result;
     if(receipt.rowCount!==1||!maintenance||
        maintenance.readOnly!==true||maintenance.maintenanceReady!==false||
        maintenance.dispatchApproved!==false||
        maintenance.flightActivated!==false||
        maintenance.ledgerPosted!==false||
        !Array.isArray(maintenance.blockers)||
        maintenance.blockers.some(code=>typeof code!=='string'||code.length>128))
      return respond(503,{error:'MAINTENANCE_EVIDENCE_UNAVAILABLE',
       routeCreated:false});
     for(const reason of maintenance.blockers){
      if(!missing.includes(reason))missing.push(reason);
     }
    }
    // Separate game-day maintenance gate. Unlike unverified real inspection
    // it can evaluate explicit GAME dates, but does not release flights.
    let gameMaintenance=null;
    const firstFlightGameDate=nextWeeklyDepartureGameDate(
     state.confirmed_game_date,body.weeklySchedule,body.launchDelayDays??0
    );
    if(!firstFlightGameDate)return respond(503,{
      error:'MAINTENANCE_FLIGHT_GAME_DATE_UNAVAILABLE',routeCreated:false});
    if(physical.rowCount===1&&aircraft){
     const evaluated=await client.query(SCHEDULE_SQL.maintenanceGameDue,[
      userId,body.airlineId,body.aircraftInventoryId,
      firstFlightGameDate
     ]);
     gameMaintenance=evaluated.rows?.[0]?.result;
     if(evaluated.rowCount!==1||!gameMaintenance||
        gameMaintenance.readOnly!==true||
        gameMaintenance.maintenanceReady!==false||
        gameMaintenance.dispatchApproved!==false||
        gameMaintenance.flightActivated!==false||
        gameMaintenance.ledgerPosted!==false||
        typeof gameMaintenance.gameMaintenanceGrounded!=='boolean')
      return respond(503,{error:'GAME_MAINTENANCE_PREFLIGHT_UNAVAILABLE',
       routeCreated:false});
     if(gameMaintenance.gameMaintenanceGrounded)
      missing.push(gameMaintenance.status==='game_maintenance_due'?
       'GAME_AIRCRAFT_MAINTENANCE_CHECK_DUE':
       'GAME_MAINTENANCE_EVIDENCE_MISSING');
     if(gameMaintenance.hourlyGroundingEnforced!==true)
      missing.push('MAINTENANCE_HOURLY_GROUNDING_NOT_CONNECTED');
     if(gameMaintenance.maintenanceCompletionSchedulingConnected!==true)
      missing.push('MAINTENANCE_SERVICE_JOB_AND_RELEASE_NOT_CONNECTED');
    }
    // Exact UTC check for the reference flight and any reserved game service;
    // recurring departures require separate comprehensive certification.
    let maintenanceFlightWindow=null;
    if(physical.rowCount===1&&aircraft){
     if(!body.referenceDepartureUtc||!body.referenceArrivalUtc){
      missing.push('GAME_MAINTENANCE_FLIGHT_TIMES_NOT_VERIFIED');
     }else{
      const windowResponse=await client.query(SCHEDULE_SQL.maintenanceFlightWindow,[
       userId,body.airlineId,body.aircraftInventoryId,
       body.referenceDepartureUtc,body.referenceArrivalUtc
      ]);
      maintenanceFlightWindow=windowResponse.rows?.[0]?.result;
      if(windowResponse.rowCount!==1||!maintenanceFlightWindow||
         maintenanceFlightWindow.readOnly!==true||
         maintenanceFlightWindow.dispatchApproved!==false||
         maintenanceFlightWindow.flightActivated!==false||
         maintenanceFlightWindow.ledgerPosted!==false||
         !Array.isArray(maintenanceFlightWindow.blockers)||
         maintenanceFlightWindow.blockers.some(x=>typeof x!=='string'||x.length>100))
       return respond(503,{error:'GAME_MAINTENANCE_HOUR_WINDOW_UNVERIFIED',
        routeCreated:false});
      for(const code of maintenanceFlightWindow.blockers)
       if(!missing.includes(code))missing.push(code);
      if(maintenanceFlightWindow.hourlyJobOverlapChecked!==true)
       missing.push('MAINTENANCE_HOURLY_RESERVATION_CHECK_INCOMPLETE');
      if(maintenanceFlightWindow.hourlyJobOverlapChecked===true&&
         maintenanceFlightWindow.flightWindowClear!==true)
       missing.push('MAINTENANCE_FLIGHT_WINDOW_BLOCKED');
     }
    }
    // A preview for a single reference flight is not a whole recurring
    // weekly schedule. Full route booking remains fail closed.
    missing.push('RECURRING_MAINTENANCE_WINDOW_CERTIFICATION_NOT_CONNECTED');
    // Reuse the exact existing weekly airport stand/curfew and issued
    // game-traffic-rights sources. This is a read-only candidate check:
    // no schedule, permit or airport slot is reserved or claimed here.
    const candidateResponse=await client.query(SCHEDULE_SQL.candidateSlotRights,[
     userId,body.airlineId,body.aircraftInventoryId,
     body.originAirportKey,body.destinationAirportKey,
     body.referenceDepartureUtc??null,body.referenceArrivalUtc??null,
     JSON.stringify(body.weeklySchedule),body.departureStand??null,
     body.arrivalStand??null
    ]);
    const candidate=candidateResponse.rows?.[0]?.result;
    if(candidateResponse.rowCount!==1||!candidate||
       candidate.status!=='candidate_operating_route_preflight_only'||
       candidate.readOnly!==true||
       candidate.worldId!==1||candidate.operatingScheduleCreated!==false||
       candidate.airportSlotsReserved!==false||
       candidate.operatorLicenceOperationallyVerified!==false||
       candidate.operationallyApproved!==false||
       candidate.trafficRightsOperationallyApproved!==false||
       candidate.flightActivated!==false||
       candidate.passengerBookingsCreated!==false||
       candidate.ledgerPosted!==false||
       !Array.isArray(candidate.blockers)||
       candidate.blockers.some(x=>typeof x!=='string'||x.length>120))
      return respond(503,{error:'GAME_SLOT_RIGHTS_PREFLIGHT_UNVERIFIED',
       routeCreated:false,slotsReserved:false,activated:false});
    for(const code of candidate.blockers)
     if(!missing.includes(code))missing.push(code);
    if(candidate.airportSlotCapacityPreviewAvailable!==true)
     missing.push('AIRPORT_SLOT_CAPACITY_NOT_VERIFIED_FOR_ROUTE');
    if(candidate.verifiedGameTrafficGrants!==
      (Array.isArray(candidate.requiredServiceTypes)?
        candidate.requiredServiceTypes.length:-1))
     missing.push('GAME_ROUTE_TRAFFIC_PERMISSION_NOT_GRANTED');
    // Crew is intentionally out of Phase 1. These are independent, real
    // non-crew dependencies, not fictitious permits or release records.
    missing.push('ATOMIC_SCHEDULE_AND_AIRPORT_SLOT_ACTIVATION_NOT_CONNECTED',
     'TRUSTED_AIRCRAFT_EXECUTION_NOT_CONNECTED',
     'SEVEN_DAY_PASSENGER_BOOKING_NOT_CONNECTED');
    if(state.automatic_flight_and_fuel_settlement_enabled!==true)
     missing.push('FLIGHT_FINANCIAL_SETTLEMENT_NOT_CONNECTED');
    return respond(409,{error:'OPERATIONAL_ROUTE_CREATION_BLOCKED',
     reason:'GAME_ENGINE_NOT_READY',routeCreated:false,scheduleId:null,
     slotsReserved:false,activated:false,bookingEnabled:false,
     passengerBookingsCreated:false,ledgerPosted:false,
     crewRequired:false,crewCostsIncluded:false,
     aircraftPositionStatus:aircraft?.positionStatus??null,
     originalStarterPosition:aircraft?.originalStarterPosition===true,
     gameFuelEstimateReady:aircraft?.gameFuelEstimateReady===true,
     maintenanceUsageTrackingStarted:aircraft?.maintenanceUsageTrackingStarted===true,
     maintenanceStatus:maintenance?.status??'aircraft_not_verified',
     conditionEvidenceVerified:maintenance?.conditionEvidenceVerified===true,
     manufactureYearVerified:maintenance?.manufactureYearVerified===true,
     maintenanceHistoryVerifiedChecks:maintenance?.checkTypesWithVerifiedHistory??0,
     maintenanceRequiredCheckTypes:maintenance?.checkPolicies??null,
     maintenanceDueEvaluationConnected:maintenance?.checkDueEvaluationConnected===true,
     gameAirportSlotCapacityAvailable:candidate.airportSlotCapacityPreviewAvailable===true,
     gameAirportRestrictionsChecked:candidate.airportRestrictionGateChecked===true,
     gameModelPreliminarySuitable:
      candidate.gameModelPreliminarySuitable===true&&
      candidate.gameModelEvidenceType==='GAME_ESTIMATE_NOT_OFFICIAL_CLEARANCE'&&
      candidate.gameModelFlightActivated===false,
     gameModelEvidenceType:'GAME_ESTIMATE_NOT_OFFICIAL_CLEARANCE',
     // Owner-scoped route sequence summary, read-only. A repeating departure
     // from the wrong airport must never become a booked/operating flight.
     gameAircraftRotationCandidate:
      candidate.aircraftRotationCandidate?.readOnly===true&&
      candidate.aircraftRotationCandidate?.flightActivated===false&&
      candidate.aircraftRotationCandidate?.airportSlotsReserved===false?
      {returnOrRepositionRequired:
        candidate.aircraftRotationCandidate.returnOrRepositionRequired===true,
       wrongAirportDepartures:
        candidate.aircraftRotationCandidate.wrongAirportDepartures,
       overlappingFlights:
        candidate.aircraftRotationCandidate.overlappingFlights,
       candidateOccurrences:
        candidate.aircraftRotationCandidate.candidateOccurrences}:null,
     // Evidence diagnostic only: never mistake an airport review for approval.
     gameAirportRestrictionFindings:
      candidate.airportRestrictionFindings?.readOnly===true&&
      candidate.airportRestrictionFindings?.operationApproved===false?
       candidate.airportRestrictionFindings:null,
     gameTrafficGrantDetails:Array.isArray(candidate.gameTrafficGrantDetails)?
      candidate.gameTrafficGrantDetails:[],
     gameTrafficGrantsVerified:candidate.verifiedGameTrafficGrants??0,
     gameTrafficRequiredServiceTypes:candidate.requiredServiceTypes??[],
     blockingRequirements:missing,verifiedGameDate:state.confirmed_game_date||null});
   }
   if(body.action==='plan-save'){
    const result=await client.query(SCHEDULE_SQL.planSave,[
     userId,body.airlineId,body.aircraftInventoryId,body.flightNumber,
     body.originAirportKey,body.destinationAirportKey,
     JSON.stringify(body.weeklySchedule),body.departureStand??null,
     body.arrivalStand,body.turnaroundMinutes,
     JSON.stringify({fares:body.fares,service:body.service,
      launchDelayDays:body.launchDelayDays??0}),
     body.referenceDepartureUtc??null,body.referenceArrivalUtc??null
    ]);
    if(result.rowCount!==1||!result.rows[0]?.planId){
     const packageId=body.service.cabinPackageId;
     if(typeof packageId==='string'&&/^pkg-[1-9][0-9]{0,5}$/.test(packageId)){
      const stored=await client.query(SCHEDULE_SQL.savedCabinPackage,[
       userId,body.airlineId,packageId
      ]);
      if(stored.rowCount!==1||typeof stored.rows?.[0]?.savedPackageExists!=='boolean')
       return respond(503,{error:'Cabin package verification unavailable'});
      if(stored.rows[0].savedPackageExists===false)
       return respond(409,{error:'ROUTE_PLANNING_REQUIREMENTS_NOT_MET',
        reason:'CABIN_PACKAGE_NOT_SAVED',
        message:'Save this custom package under Flight Services before creating the route.'});
     }
     return respond(409,{error:'ROUTE_PLANNING_REQUIREMENTS_NOT_MET',
      reason:'AIRLINE_AIRCRAFT_AIRPORT_OR_FLIGHT_NUMBER_NOT_ELIGIBLE'});
    }
    const saved=result.rows[0];
    return respond(200,{...saved,canActivateNormalFlight:false,
     slotsReserved:false,passengerBookingsCreated:false,ledgerPosted:false,
     message:'Owner-scoped planning route saved; no flight activated or slot reserved.'});
   }
   if(body.action==='save'){
    const response=await client.query(SCHEDULE_SQL.save,[
      userId,body.airlineId,body.aircraftInventoryId,body.flightNumber,
      body.originAirportKey,body.destinationAirportKey,
      body.referenceDepartureUtc,body.referenceArrivalUtc,
      JSON.stringify(body.weeklySchedule),body.existingId??null,
      body.departureStand??'terminal',body.arrivalStand??'terminal'
    ]);
    if(response.rowCount!==1||!response.rows[0]?.result)
     return respond(503,{error:'Schedule draft was not confirmed'});
    return respond(200,response.rows[0].result);
   }
   if(body.action==='slot-check'){
    const owner=await client.query(SCHEDULE_SQL.owner,[body.airlineId,userId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    if(body.existingId){
     const draft=await client.query(SCHEDULE_SQL.existingDraftOwner,
      [body.existingId,body.airlineId]);
     if(draft.rowCount!==1)return respond(403,{error:'Schedule not owned by this airline'});
    }
    const fleet=await client.query(SCHEDULE_SQL.fleetUse,[body.aircraftInventoryId,body.airlineId]);
    if(fleet.rowCount!==1)return respond(403,{error:'Aircraft not in owned service fleet'});
    const useType=fleet.rows[0].useType;
    if((useType==='cargo'&&(body.departureStand!=='cargo'||body.arrivalStand!=='cargo'))||
       (useType==='passenger'&&(body.departureStand==='cargo'||body.arrivalStand==='cargo')))
      return respond(200,{available:false,departureAvailable:false,arrivalAvailable:false,
        reason:'STAND_INCOMPATIBLE_WITH_AIRCRAFT'});
    const response=await client.query(SCHEDULE_SQL.slotCheck,[
      body.originAirportKey,body.destinationAirportKey,
      body.referenceDepartureUtc,body.referenceArrivalUtc,
      JSON.stringify(body.weeklySchedule),body.departureStand??'terminal',
      body.arrivalStand??'terminal',body.existingId??null
    ]);
    if(response.rowCount!==1||!response.rows[0]?.result)
     return respond(503,{error:'Slot check unavailable'});
    const v=response.rows[0].result;
    return respond(200,{available:v.available===true,
     departureAvailable:v.departureAvailable===true,arrivalAvailable:v.arrivalAvailable===true,
     slotModel:'weekly_stand_capacity_v1'});
   }
   if(body.action==='commercial-save'){
    const response=await client.query(SCHEDULE_SQL.commercialSave,
     [userId,body.airlineId,body.scheduleId,body.economyFareUsd,
      body.cargoRateUsdPerTonne,body.marketingBudgetUsdPerDay]);
    if(response.rowCount!==1||!response.rows[0]?.result)
     return respond(503,{error:'Commercial plan was not saved'});
    return respond(200,response.rows[0].result);
   }
   if(body.action==='route-forecast'){
    const reply=await client.query(SCHEDULE_SQL.routeForecast,[userId,body.airlineId,body.aircraftInventoryId,body.originAirportKey,body.destinationAirportKey,body.departureStand,body.arrivalStand,body.parkingMinutes,body.loadPercent,body.economyFareUsd]);
    const q=reply.rows?.[0]?.result;
    if(reply.rowCount!==1||q?.status!=='route_phase1_forecast'||q.airlineId!==body.airlineId||q.aircraftInventoryId!==body.aircraftInventoryId||q.originAirportKey!==body.originAirportKey||q.destinationAirportKey!==body.destinationAirportKey||q.readOnly!==true||q.ledgerPosted!==false)return respond(409,{error:'ROUTE_FORECAST_UNAVAILABLE'});
    return respond(200,q);
   }
   if(body.action==='route-maintenance-readiness'){
    const owner=await client.query(SCHEDULE_SQL.owner,[body.airlineId,userId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const reply=await client.query(SCHEDULE_SQL.routeMaintenanceReadiness,[userId,body.airlineId,body.scheduleId]);
    const q=reply.rows?.[0]?.result;
    if(reply.rowCount!==1||q?.status!=='route_maintenance_readiness'||q.readOnly!==true||q.flightActivated!==false||q.scheduleId!==body.scheduleId||q.today?.readOnly!==true||q.flightWindow?.readOnly!==true||q.flightWindow?.dispatchApproved!==false||q.flightWindow?.flightActivated!==false)return respond(409,{error:'ROUTE_MAINTENANCE_READINESS_UNAVAILABLE'});
    return respond(200,q);
   }
   if(body.action==='route-rights-status'){
    const owner=await client.query(SCHEDULE_SQL.owner,[body.airlineId,userId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const reply=await client.query(SCHEDULE_SQL.routeRightsStatus,[userId,body.airlineId,body.originAirportKey,body.destinationAirportKey]);
    const q=reply.rows?.[0]?.result;
    if(reply.rowCount!==1||q?.status!=='verified_route_rights_scope'||q.readOnly!==true||q.flightActivated!==false||q.airlineId!==body.airlineId||q.originAirportKey!==body.originAirportKey||q.destinationAirportKey!==body.destinationAirportKey||typeof q.passengerAllowed!=='boolean'||typeof q.cargoLicenceAuthorized!=='boolean')return respond(409,{error:'ROUTE_RIGHTS_UNAVAILABLE'});
    return respond(200,q);
   }
   if(body.action==='route-connections'){
    const owner=await client.query(SCHEDULE_SQL.owner,[body.airlineId,userId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const reply=await client.query(SCHEDULE_SQL.routeConnections,[userId,body.airlineId,body.scheduleId]);
    const q=reply.rows?.[0]?.result;
    if(reply.rowCount!==1||q?.status!=='verified_route_connections'||q.scheduleId!==body.scheduleId||q.readOnly!==true||!Array.isArray(q.connections))return respond(409,{error:'ROUTE_CONNECTIONS_UNAVAILABLE'});
    return respond(200,q);
   }
   if(body.action==='operational-bookings'){
    const owner=await client.query(SCHEDULE_SQL.owner,[body.airlineId,userId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const reply=await client.query(SCHEDULE_SQL.operatingBookings,[userId,body.airlineId,body.scheduleId]);
    return respond(200,{status:'operating_booking_window',readOnly:true,scheduleId:body.scheduleId,occurrences:reply.rows});
   }
   if(body.action==='fee-preview'){
    const owned=await client.query(SCHEDULE_SQL.feeAircraft,[
     userId,body.airlineId,body.aircraftInventoryId
    ]);
    if(owned.rowCount!==1||!Number.isSafeInteger(Number(owned.rows?.[0]?.configurationId)))
     return respond(403,{error:'Owner-verified in-service aircraft is required'});
    const useType=owned.rows[0].useType;
    if((useType==='cargo'&&
        (body.departureStand!=='cargo'||body.arrivalStand!=='cargo'))||
       (useType==='passenger'&&
        (body.departureStand==='cargo'||body.arrivalStand==='cargo')))
     return respond(409,{error:'Stand type incompatible with aircraft'});
    const result=await client.query(SCHEDULE_SQL.feePreview,[
     body.originAirportKey,body.destinationAirportKey,
     owned.rows[0].configurationId,body.departureStand,
     body.arrivalStand,body.parkingMinutes
    ]);
    const q=result.rows?.[0]?.result;
    const expected=['departureAirportMovementUsd','arrivalLandingUsd',
     'departureGroundHandlingUsd','arrivalStandParkingUsd',
     'departureTerminalAirTrafficControlUsd','enrouteAirTrafficControlUsd',
     'departingPassengerFacilityUsd','departingPassengerSecurityUsd',
     'internationalPassengerProcessingUsd','originCargoHandlingUsd',
     'destinationCargoHandlingUsd'];
    const values=expected.map(k=>q?.fees?.[k]);
    if(result.rowCount!==1||q?.status!=='game_operating_fee_preview_only'||
      q.worldId!==1||q.currency!=='USD'||q.costBasis!=='airlinerra_game_model_only'||
      q.originAirportKey!==body.originAirportKey||
      q.destinationAirportKey!==body.destinationAirportKey||
      q.departureStand!==body.departureStand||
      q.arrivalStand!==body.arrivalStand||
      q.arrivalParkingMinutes!==body.parkingMinutes||
      q.passengers!==0||Number(q.cargoTonnes)!==0||
      q.canPostToLedger!==false||q.cashPosted!==false||
      q.operationAuthorized!==false||q.fuelIncluded!==false||
      q.isOfficialAviationTariff!==false||
      !values.every(x=>typeof x==='number'&&Number.isFinite(x)&&x>=0)||
      !Number.isFinite(q.totalGameOperatingFeesUsd)||
      Math.abs(values.reduce((n,x)=>n+x,0)-q.totalGameOperatingFeesUsd)>0.07)
      return respond(503,{error:'Verified fee preview unavailable'});
    return respond(200,{
     status:'owner_verified_fixed_fee_baseline',readOnly:true,
     airlineId:body.airlineId,aircraftInventoryId:body.aircraftInventoryId,
     airportFeeQuote:q,passengersAssumed:0,cargoTonnesAssumed:0,
     canBookFlight:false,cashPosted:false,operationAuthorized:false,
     estimatedWholeFlightCost:false
    });
   }
   if(body.action==='route-financials'){
    const response=await client.query(SCHEDULE_SQL.routeFinancials,[
     userId,body.airlineId,body.scheduleId,body.loadPercent,body.parkingMinutes
    ]);
    const data=response.rows?.[0]?.result;
    if(response.rowCount!==1||
      data?.status!=='route_financial_dashboard_read_only'||
      data?.scheduleId!==body.scheduleId||
      data?.airlineId!==body.airlineId||data?.worldId!==1||
      data?.readOnly!==true||data?.cashPosted!==false||
      data?.bookingsCreated!==false||data?.flightActivated!==false||
      data?.estimate?.status!=='draft_not_earned'||
      data?.estimate?.airportFeeQuote?.canPostToLedger!==false||
      data?.history?.source!=='verified_arrival_and_posted_airline_ledger_only'||
      !Array.isArray(data?.history?.lastSevenFlights)||
      data.history.lastSevenFlights.length>7)
     return respond(503,{error:'Unverified route financial statement'});
    return respond(200,data);
   }
   if(body.action==='commercial-read'){
    const response=await client.query(SCHEDULE_SQL.commercialRead,
     [userId,body.airlineId,body.scheduleId]);
    if(response.rowCount!==1||!response.rows[0]?.result)
     return respond(503,{error:'Commercial plan unavailable'});
    return respond(200,response.rows[0].result);
   }
   if(body.action==='partner-list'){
    const response=await client.query(SCHEDULE_SQL.partnershipList,
     [userId,body.airlineId]);
    if(response.rowCount!==1||!response.rows[0]?.result)
     return respond(503,{error:'Partnership list unavailable'});
    return respond(200,response.rows[0].result);
   }
   if(body.action==='partner-propose'||body.action==='partner-decision'){
    const query=body.action==='partner-propose'?
     SCHEDULE_SQL.partnershipPropose:SCHEDULE_SQL.partnershipDecision;
    const args=body.action==='partner-propose'?
     [userId,body.airlineId,body.otherAirlineCode]:
     [userId,body.airlineId,body.decision,body.agreementId];
    const response=await client.query(query,args);
    if(response.rowCount!==1||!response.rows[0]?.result)
     return respond(503,{error:'Partnership update unavailable'});
    return respond(200,response.rows[0].result);
   }
   if(body.action==='demand-preview'){
    // Database function checks ownership again; only estimates are returned.
    const response=await client.query(SCHEDULE_SQL.demandPreview,
      [userId,body.airlineId,body.scheduleId,body.month]);
    if(response.rowCount!==1||!response.rows[0]?.result)
     return respond(503,{error:'Demand preview unavailable'});
    return respond(200,response.rows[0].result);
   }
   if(body.action==='rotation-preview'){
    const response=await client.query(SCHEDULE_SQL.rotationPreview,
      [userId,body.airlineId,body.scheduleId,body.startDate,body.days]);
    if(response.rowCount!==1||!response.rows[0]?.result)
     return respond(503,{error:'Aircraft rotation preflight unavailable'});
    return respond(200,response.rows[0].result);
   }
   if(body.action==='crew-offers'){
    const response=await client.query(SCHEDULE_SQL.crewOffers,
     [userId,body.airlineId,body.scheduleId]);
    if(response.rowCount!==1||!response.rows[0]?.result)
     return respond(503,{error:'Crew market unavailable'});
    const data=response.rows[0].result;
    if(data.readOnly!==true||data.canActivateNormalFlight!==false||
       !Array.isArray(data.offers))
     return respond(503,{error:'Unverified crew market'});
    return respond(200,data);
   }
   if(body.action==='crew-hire'){
    const response=await client.query(SCHEDULE_SQL.crewHire,
     [userId,body.airlineId,body.scheduleId,body.candidateSlot]);
    if(response.rowCount!==1||!response.rows[0]?.result)
     return respond(503,{error:'Crew contract could not be signed'});
    const data=response.rows[0].result;
    if(data.status!=='game_crew_contract_signed'||
       data.canActivateNormalFlight!==false||data.ledgerPosted!==false)
     return respond(503,{error:'Crew contract safety check failed'});
    return respond(200,data);
   }
   if(body.action==='crew-salary'){
    const response=await client.query(SCHEDULE_SQL.crewSalary,
     [userId,body.airlineId]);
    if(response.rowCount!==1||!response.rows[0]?.result)
     return respond(503,{error:'Crew salary forecast unavailable'});
    const data=response.rows[0].result;
    if(data.status!=='game_crew_salary_forecast'||
       data.readOnly!==true||data.automaticPayrollEnabled!==false)
     return respond(503,{error:'Crew payroll is not operationally released'});
    return respond(200,data);
   }
   if(body.action==='crew-roster'){
    const response=await client.query(SCHEDULE_SQL.crewRoster,
     [userId,body.airlineId,body.scheduleId]);
    if(response.rowCount!==1||!response.rows[0]?.result)
     return respond(503,{error:'Crew roster preview unavailable'});
    const result=response.rows[0].result;
    if(result.readOnly!==true||result.canActivateNormalFlight!==false)
     return respond(503,{error:'Crew roster evidence is not verified'});
    return respond(200,result);
   }
   if(body.action==='crew-plan'){
    const response=await client.query(SCHEDULE_SQL.crewPlan,
     [userId,body.airlineId,body.scheduleId,
      body.crewId,body.weeklyEntry,body.decision]);
    if(response.rowCount!==1||!response.rows[0]?.result)
     return respond(503,{error:'Crew duty proposal was not saved'});
    const result=response.rows[0].result;
    if(result.status!=='planned_not_verified'||result.canActivateNormalFlight!==false)
     return respond(503,{error:'Crew proposal safety check failed'});
    return respond(200,result);
   }
   if(body.action==='operations-preview'){
    const response=await client.query(SCHEDULE_SQL.operationsPreview,
      [userId,body.airlineId,body.scheduleId,body.startDate,body.days]);
    if(response.rowCount!==1||!response.rows[0]?.result)
     return respond(503,{error:'Operational evidence preflight unavailable'});
    const evidence=response.rows[0].result;
    if(evidence.canActivateNormalFlight!==false||evidence.readOnly!==true)
     return respond(503,{error:'Operational activation not verified'});
    return respond(200,evidence);
   }
   if(body.action==='activation-check'){
    const response=await client.query(SCHEDULE_SQL.check,[userId,body.scheduleId]);
    if(response.rowCount!==1||!response.rows[0]?.result)
     return respond(503,{error:'Flight activation check failed'});
    const readiness=response.rows[0].result;
    if(readiness.canActivateNormalFlight!==false)
     return respond(503,{error:'Flight activation is not operationally released'});
    return respond(200,readiness);
   }
   if(body.action==='delete'){
    const owner=await client.query(SCHEDULE_SQL.delete,[
     body.scheduleId,body.airlineId,userId
    ]);
    if(owner.rowCount!==1)return respond(404,{error:'Editable schedule draft not found'});
    return respond(200,{deleted:true,scheduleId:owner.rows[0].id,
      canActivateNormalFlight:false});
   }
   return respond(400,{error:'Unsupported action'});
  }catch(error){
   const code=typeof error?.code==='string'?error.code:'';
   if(code==='42501')return respond(403,{error:'Airline or schedule not owned by verified player'});
   if(code==='23505')return respond(409,{error:'Flight number already used by this airline'});
   if(code==='22023')return respond(400,{error:'Invalid flight schedule or airline code'});
   if(code==='P0001')return respond(409,{
    error:'Aircraft, airline or airport restrictions prevent saving this flight schedule',
    reason:['SCHEDULE_BLOCKED_BY_AIRPORT_OR_AIRCRAFT_RULE',
      'AIRCRAFT_NOT_OWNED_LEASED_OR_IN_SERVICE',
      'AIRLINE_WORLD_NOT_ACTIVE_FOR_SCHEDULING','SECTION6_SLOT_UNAVAILABLE',
      'SECTION6_INCOMPATIBLE_AIRCRAFT_STAND','SECTION6_AIRPORT_CAPACITY_NOT_CONFIGURED',
      'SECTION9_PARTNER_NOT_FOUND_OR_AMBIGUOUS',
      'SECTION9_TERMINATED_PROPOSAL_REQUIRES_RESTART'].includes(error.message)
      ?error.message:'SCHEDULE_REQUIRES_REVIEW'
   });
   // Do not print the database error, queries, secrets or submitted personal data.
   return respond(503,{error:'Protected scheduling service unavailable'});
  }finally{try{client?.release()}catch{/* ignore */}}
 };
}
