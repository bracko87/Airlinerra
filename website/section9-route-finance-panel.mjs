import {formatPlayerDate} from './player-app-model.mjs';
/**
 * Protected Route Details financials: planning estimate and verified actuals.
 * The private DB supplies trusted Section8 fees and ledger-backed history.
 * Never label route forecasts as booked revenue or realized net profit.
 */
import {checkedRouteFeeBaseline} from './route-fee-preview.mjs';
import {estimateFivePhaseFuel} from './flight-fuel-phase-engine.mjs';
import {previewAirportFuelPrice} from './airport-fuel-price-preview.mjs';
import {routeDistanceKm} from './route-map.mjs';
const DOLLARS=new Intl.NumberFormat('en-US',{
 style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2
});
const FEES=Object.freeze([
 ['departureAirportMovementUsd','Airport departure / takeoff'],
 ['arrivalLandingUsd','Destination landing'],
 ['departureGroundHandlingUsd','Departure ground handling'],
 ['arrivalStandParkingUsd','Arrival parking / stand'],
 ['departureTerminalAirTrafficControlUsd','Tower / terminal ATC'],
 ['enrouteAirTrafficControlUsd','En-route ATC / navigation'],
 ['departingPassengerFacilityUsd','Passenger terminal charge'],
 ['departingPassengerSecurityUsd','Passenger security'],
 ['internationalPassengerProcessingUsd','International passenger processing'],
 ['originCargoHandlingUsd','Cargo handling at origin'],
 ['destinationCargoHandlingUsd','Cargo handling at destination']
]);
const OTHER_COSTS=Object.freeze([
 ['fuelCostsUsd','Fuel'],
 ['crewCostsUsd','Crew'],
 ['maintenanceCostsUsd','Maintenance'],
 ['ownershipCostsUsd','Lease / aircraft ownership'],
 ['otherCostsUsd','Other expenses']
]);
const FLIGHT_INCOME=Object.freeze([
 ['ticketIncomeUsd','Ticket income'],
 ['cargoIncomeUsd','Cargo income'],
 ['otherIncomeUsd','Other income']
]);
const number=x=>{
 if(x===null||x===undefined||x==='')return null;
 if(typeof x!=='number'&&typeof x!=='string')return null;
 const n=Number(x);
 return Number.isFinite(n)&&Math.abs(n)<=1e12?n:null;
};
const money=x=>number(x)===null?'Not calculated':DOLLARS.format(number(x));
const add=(doc,tag,value='',cls='')=>{
 const item=doc.createElement(tag);
 item.textContent=String(value);
 if(cls)item.className=cls;
 return item;
};
const line=(doc,root,label,value,cls='')=>{
 const row=add(doc,'div','','route-finance-line'+(cls?' '+cls:''));
 row.append(add(doc,'span',label),add(doc,'strong',value));
 root.append(row);
 return row;
};
function safeDashboard(v,route,airlineId){
 if(!v||v.status!=='route_financial_dashboard_read_only'||
   v.readOnly!==true||v.cashPosted!==false||
   v.bookingsCreated!==false||v.flightActivated!==false||
   v.worldId!==1||v.scheduleId!==route.serverScheduleId||
   v.airlineId!==airlineId||
   v.estimate?.status!=='draft_not_earned'||
   v.estimate?.actualNetProfitKnown!==false||
   v.estimate?.airportFeeQuote?.status!=='game_operating_fee_preview_only'||
   v.estimate?.airportFeeQuote?.canPostToLedger!==false||
   v.estimate?.airportFeeQuote?.cashPosted!==false||
   v.estimate?.airportFeeQuote?.fuelIncluded!==false||
   v.history?.source!=='verified_arrival_and_posted_airline_ledger_only'||
   !Array.isArray(v.history.lastSevenFlights)||
   v.history.lastSevenFlights.length>7||
   !Number.isInteger(v.history.completedFlightCount)||
   v.history.completedFlightCount<0||
   !Number.isInteger(v.history.olderFlightCount)||
   v.history.olderFlightCount!==Math.max(0,v.history.completedFlightCount-7)||
   !v.estimate.airportFeeQuote.fees||
   FEES.some(([key])=>number(v.estimate.airportFeeQuote.fees[key])===null)||
   number(v.estimate.knownAirportNavigationCostsUsd)===null||
   !Array.isArray(v.estimate.notIncludedCosts))
  throw Error('Unverified or incomplete route financial data');
 const sumFees=FEES.reduce((sum,[key])=>
  sum+number(v.estimate.airportFeeQuote.fees[key]),0);
 if(Math.abs(sumFees-number(v.estimate.knownAirportNavigationCostsUsd))>0.06)
  throw Error('Route fee components did not reconcile');
 if(v.history.lastSevenFlights.length!==
   Math.min(7,v.history.completedFlightCount))
  throw Error('Incomplete last-seven financial history');
 if(['totalRevenueUsd','totalCostsUsd','totalProfitLossUsd',
    'olderRevenueUsd','olderCostsUsd','olderProfitLossUsd']
   .some(key=>number(v.history[key])===null)||
   Math.abs(number(v.history.totalRevenueUsd)-
    number(v.history.totalCostsUsd)-
    number(v.history.totalProfitLossUsd))>0.02||
   Math.abs(number(v.history.olderRevenueUsd)-
    number(v.history.olderCostsUsd)-
    number(v.history.olderProfitLossUsd))>0.02)
  throw Error('Incomplete or inconsistent route financial totals');
 for(const flight of v.history.lastSevenFlights){
  if(flight.source!=='verified_arrival_and_posted_ledger'||
     number(flight.revenueUsd)===null||number(flight.totalCostsUsd)===null||
     number(flight.profitLossUsd)===null||
     FLIGHT_INCOME.some(([key])=>number(flight[key])===null)||
     OTHER_COSTS.some(([key])=>number(flight[key])===null)||
     number(flight.airportNavigationCostsUsd)===null||
     !flight.fees||FEES.some(([key])=>number(flight.fees[key])===null)||
     Math.abs(FEES.reduce((sum,[key])=>sum+number(flight.fees[key]),0)-
      number(flight.airportNavigationCostsUsd))>0.06||
     Math.abs(FLIGHT_INCOME.reduce((sum,[key])=>sum+number(flight[key]),0)-
      number(flight.revenueUsd))>0.02||
     Math.abs(number(flight.airportNavigationCostsUsd)+
      OTHER_COSTS.reduce((sum,[key])=>sum+number(flight[key]),0)-
      number(flight.totalCostsUsd))>0.02||
     Math.abs(number(flight.revenueUsd)-number(flight.totalCostsUsd)-
      number(flight.profitLossUsd))>0.02)
   throw Error('Unverified completed-flight accounting');
 }
 return v;
}
export {safeDashboard as validateRouteFinancialDashboard};
export function settledFlightFinancialLines(f){
 const rows=[...FLIGHT_INCOME.map(([key,label])=>[label,money(f[key])]),['Total revenue',money(f.revenueUsd)],...FEES.map(([key,label])=>[label,money(f.fees?.[key])]),['Airport and navigation total',money(f.airportNavigationCostsUsd)],...OTHER_COSTS.map(([key,label])=>[label,money(f[key])]),['Total operating cost',money(f.totalCostsUsd)],['Balance',money(f.profitLossUsd),balanceClass(f.profitLossUsd)]];
 return rows;
}

export function formatGameDate(value){return formatPlayerDate(value,{timeZone:'UTC'});}
export function gameUtcTime(value){
 if(!value)return '—';
 const ms=Date.parse(value);return Number.isFinite(ms)?new Date(ms).toISOString().slice(11,16):'—';
}
export function balanceClass(value){
 const n=number(value);return n===null?'':n<0?'route-balance-negative':n>0?'route-balance-positive':'';
}
export function bookingProfitClass(revenue,costs){
 const n=number(revenue);
 if(n===null||!costs.length||costs.some(x=>number(x)===null))return '';
 const values=costs.map(number);
 return n<Math.min(...values)-0.005?'route-balance-negative':n>Math.max(...values)+0.005?'route-balance-positive':'route-balance-neutral';
}
export function routeForecastRequest(route,airlineId,loadPercent,parkingMinutes){
 return {airlineId,aircraftInventoryId:route.aircraftInventoryId||String(route.aircraftId||'').replace(/^owned:/,''),
  originAirportKey:route.from.key,destinationAirportKey:route.to.key,
  departureStand:route.operation?.departureStand||'terminal',arrivalStand:route.operation?.arrivalStand||'terminal',
  parkingMinutes,loadPercent,economyFareUsd:number(route.operation?.fares?.economy)};
}
export function validRouteForecast(q,request){
 return q?.status==='route_phase1_forecast'&&q.readOnly===true&&q.ledgerPosted===false&&q.airlineId===request.airlineId&&q.aircraftInventoryId===request.aircraftInventoryId&&q.originAirportKey===request.originAirportKey&&q.destinationAirportKey===request.destinationAirportKey&&q.loadPercent===request.loadPercent&&number(q.directOperatingCostUsd)!==null;
}
export function routeDataTable(doc,headers,rows){
 const wrap=add(doc,'div','','route-data-table-wrap'),table=add(doc,'table','','route-data-table');
 const head=add(doc,'thead'),tr=add(doc,'tr');
 for(const label of headers)tr.append(add(doc,'th',label));
 head.append(tr);table.append(head);
 const body=add(doc,'tbody');
 for(const row of rows){const tr=add(doc,'tr');for(const cell of row){const val=typeof cell==='object'&&cell!==null?cell:{value:cell};const td=add(doc,'td',val.node?'':val.value??'—',val.cls||'');if(val.node)td.append(val.node);tr.append(td);}body.append(tr);}
 table.append(body);wrap.append(table);return wrap;
}
export function createSection9RouteFinancePanel({doc,host,getServer}={}){
 if(!doc?.createElement||!host?.replaceChildren)return Object.freeze({open:async()=>{},refresh:async()=>{}});
 let route=null,airlineId=null,version=0,quoteVersion=0;
 const panel=add(doc,'section','','route-detail-section route-economics-section');
 panel.append(add(doc,'span','ROUTE ECONOMICS','panel-kicker'),add(doc,'h4','Known costs per flight'));
 const status=add(doc,'p','Loading route costs…','hint');
 const fixed=add(doc,'div','','route-finance-estimate-lines');
 const calculator=add(doc,'button','Flight profitability calculator','secondary route-calculator-compact');calculator.type='button';
 panel.append(status,fixed,calculator);
 const historical=add(doc,'section','','route-detail-section route-actual-results');
 const dialog=add(doc,'dialog','','route-calculator-dialog route-profitability-dialog');
 dialog.setAttribute?.('aria-label','Flight profitability calculator');
 dialog.append(add(doc,'h3','Flight profitability calculator'),add(doc,'p','Estimate direct flight costs and revenue before departure. Crew, maintenance, ownership and extra service costs are excluded.','hint'));
 const controls=add(doc,'div','','route-finance-controls');
 const select=(label,choices,initial)=>{const container=add(doc,'label','','route-finance-control');container.append(add(doc,'span',label));const input=doc.createElement('select');for(const [v,t] of choices){const option=add(doc,'option',t);option.value=String(v);input.append(option);}input.value=String(initial);container.append(input);controls.append(container);return input;};
 const load=select('Estimated load',Array.from({length:21},(_,i)=>[i*5,i*5+'%']),100);
 const calcStatus=add(doc,'p','','hint'),calcOutput=add(doc,'div','','route-profitability-content');
 const close=add(doc,'button','Close','secondary');close.type='button';
 const actions=add(doc,'div','','dialog-action-row');actions.append(close);
 dialog.append(controls,calcStatus,calcOutput,actions);
 const flightDialog=add(doc,'dialog','','route-calculator-dialog route-settled-flight-dialog');
 const flightTitle=add(doc,'h3','Completed flight financial details'),flightLines=add(doc,'div','','route-finance-estimate-lines');
 const flightClose=add(doc,'button','Close','secondary route-calculator-compact');flightClose.type='button';
 flightClose.addEventListener('click',()=>{if(typeof flightDialog.close==='function')flightDialog.close();else flightDialog.open=false;});
 flightDialog.append(flightTitle,flightLines,flightClose);
 host.replaceChildren(panel,historical,dialog,flightDialog);
 function showSettledFlight(f,m,flightNumber){
  flightTitle.textContent=flightNumber+' · '+formatGameDate(f.gameDate);
  flightLines.replaceChildren();
  line(doc,flightLines,'Takeoff (UTC)',gameUtcTime(f.departureUtc||m?.departureUtc));
  line(doc,flightLines,'Landing (UTC)',gameUtcTime(f.arrivalUtc||m?.arrivalUtc));
  line(doc,flightLines,'Passengers',String(f.passengers??'—'));
  line(doc,flightLines,'Cargo',String(f.cargoTonnes??'—')+' t');
  flightLines.append(add(doc,'h4','Revenue'));
  for(const [key,label] of FLIGHT_INCOME)line(doc,flightLines,label,money(f[key]));
  line(doc,flightLines,'Total revenue',money(f.revenueUsd),'route-finance-total');
  flightLines.append(add(doc,'h4','Airport and navigation expenses'));
  for(const [key,label] of FEES)line(doc,flightLines,label,money(f.fees?.[key]));
  line(doc,flightLines,'Airport and navigation total',money(f.airportNavigationCostsUsd),'route-finance-total');
  flightLines.append(add(doc,'h4','Other expenses'));
  for(const [key,label] of OTHER_COSTS)line(doc,flightLines,label,money(f[key]));
  line(doc,flightLines,'Total expenses',money(f.totalCostsUsd),'route-finance-total');
  const balance=line(doc,flightLines,'Final profit / loss',money(f.profitLossUsd),'route-finance-total');
  balance.className+=' '+balanceClass(f.profitLossUsd);
  if(typeof flightDialog.showModal==='function')flightDialog.showModal();else flightDialog.open=true;
 }
 const parking=()=>Number.isInteger(route?.operation?.turnaroundMinutes)?Math.max(0,Math.min(10080,route.operation.turnaroundMinutes)):60;
 const header=()=>{historical.replaceChildren(add(doc,'span','ROUTE RESULTS','panel-kicker'),add(doc,'h4','Actual route results'));};
 async function quote(loadPercent,parkingMinutes){
  const server=getServer?.()||{};
  if(!route?.from?.key||!route?.to?.key||!server.connected||!airlineId||typeof server.scheduler?.routeForecast!=='function')return null;
  const request=routeForecastRequest(route,airlineId,loadPercent,parkingMinutes);
  const q=await server.scheduler.routeForecast(request);
  return validRouteForecast(q,request)?q:null;
 }
 function renderFixed(q){
  fixed.replaceChildren();
  const fixedFees=FEES.slice(0,6);
  if(!q||fixedFees.some(([key])=>number(q.feeLinesUsd?.[key])===null)){status.hidden=false;status.textContent='Known cost quote unavailable.';return;}
  status.hidden=true;
  for(const [key,label] of fixedFees)line(doc,fixed,label,money(q.feeLinesUsd[key]));
  line(doc,fixed,'Total known fixed charges',money(fixedFees.reduce((n,[key])=>n+number(q.feeLinesUsd[key]),0)),'route-finance-total');
 }
 async function calculate(){
  const serial=++quoteVersion;calcStatus.textContent='Calculating…';calcOutput.replaceChildren();
  try{const q=await quote(Number(load.value),parking());if(serial!==quoteVersion)return;
   if(!q)throw Error('Unavailable');
   calcStatus.textContent='Direct operating estimate only; not posted income or final net profit.';
   const metrics=add(doc,'div','','route-finance-metrics route-profitability-metrics');
   for(const [label,value,cls] of [
    ['Estimated ticket income',money(q.ticketIncomeUsd),''],
    ['Total direct costs',money(q.directOperatingCostUsd),''],
    ['Estimated direct balance',money(q.estimatedDirectProfitUsd),balanceClass(q.estimatedDirectProfitUsd)]
   ]){const box=add(doc,'div','','route-finance-metric');box.append(add(doc,'span',label),add(doc,'strong',value,cls));metrics.append(box);}
   calcOutput.append(metrics);
   const grid=add(doc,'div','','route-profitability-grid');calcOutput.append(grid);
   const group=(parent,title)=>{const box=add(doc,'section','','route-profitability-group');box.append(add(doc,'h4',title));parent.append(box);return box;};
   const left=add(doc,'div','','route-profitability-column'),right=add(doc,'div','','route-profitability-column');grid.append(left,right);
   const overview=group(left,'Flight information');
   line(doc,overview,'Estimated passengers',q.estimatedPassengers+' / '+q.passengerCapacity);
   line(doc,overview,'Flight duration',q.phases.totalMinutes+' min');
   line(doc,overview,'Trip fuel',Math.round(q.fuel.tripBurnKg)+' kg');
   line(doc,overview,'Fuel on board including reserve',Math.round(q.fuel.minimumPlannedFuelOnBoardKg)+' kg');
   line(doc,overview,'Parking / turnaround used',parking()+' min'+(Number.isInteger(route?.operation?.turnaroundMinutes)?'':' (default)'));
   const airport=group(right,'Airport and navigation expenses');
   for(const [key,label] of FEES.slice(0,6))line(doc,airport,label,money(q.feeLinesUsd[key]));
   const additional=group(right,'Passenger and cargo expenses');
   for(const [key,label] of FEES.slice(6))line(doc,additional,label,money(q.feeLinesUsd[key]));
   const fuel=group(left,'Fuel expenses');
   line(doc,fuel,'Fuel cost',money(q.fuelCostUsd));
   const income=group(left,'Estimated income');
   line(doc,income,'Ticket income',money(q.ticketIncomeUsd));
   line(doc,income,'Total estimated income',money(q.ticketIncomeUsd),'route-finance-total');
   const total=group(calcOutput,'Estimated flight balance');
   line(doc,total,'Total direct costs',money(q.directOperatingCostUsd));
   line(doc,total,'Estimated ticket income',money(q.ticketIncomeUsd));
   const row=line(doc,total,'Estimated direct balance',money(q.estimatedDirectProfitUsd),'route-finance-total');
   row.className+=' '+balanceClass(q.estimatedDirectProfitUsd);
  }catch{if(serial===quoteVersion)calcStatus.textContent='Route forecast unavailable.';}
 }
 calculator.addEventListener('click',()=>{if(typeof dialog.showModal==='function')dialog.showModal();else dialog.open=true;void calculate();});
 close.addEventListener('click',()=>{++quoteVersion;if(typeof dialog.close==='function')dialog.close();else dialog.open=false;});
 load.addEventListener('change',()=>void calculate());
 async function renderHistory(v,serial){
  const h=v.history;header();
  const totals=add(doc,'div','','route-finance-metrics');
  for(const [label,value,cls] of [['Completed, financially posted flights',String(h.completedFlightCount),''],['Total posted revenue',money(h.totalRevenueUsd),''],['Total posted costs',money(h.totalCostsUsd),''],['Route profit / loss',money(h.totalProfitLossUsd),balanceClass(h.totalProfitLossUsd)]]){
   const box=add(doc,'div','','route-finance-metric');box.append(add(doc,'span',label),add(doc,'strong',value,cls));totals.append(box);
  }
  historical.append(totals);
  if(!h.completedFlightCount){historical.append(add(doc,'p','No financially settled flights yet.','hint'));return;}
  historical.append(add(doc,'h5','Latest 7 completed flights'));
  const tableHost=add(doc,'div');historical.append(tableHost);
  const draw=movements=>{
   const rows=h.lastSevenFlights.map(f=>{
    const m=movements.find(x=>x.occurrenceId===f.physicalFlightId&&x.scheduleId===route.serverScheduleId);
    const flightNumber=v.flightNumber||route.flightNumber||'—';
    const open=add(doc,'button',flightNumber,'route-settled-flight-open');open.type='button';open.setAttribute('aria-label','View financial details for '+flightNumber+' on '+formatGameDate(f.gameDate));open.addEventListener('click',()=>showSettledFlight(f,m,flightNumber));
    return [formatGameDate(f.gameDate),{node:open},gameUtcTime(f.departureUtc||m?.departureUtc),gameUtcTime(f.arrivalUtc||m?.arrivalUtc),String(f.passengers??'—'),{value:money(f.profitLossUsd),cls:balanceClass(f.profitLossUsd)}];
   });
   tableHost.replaceChildren(routeDataTable(doc,['Date','Flight','Takeoff (UTC)','Landing (UTC)','Passengers','Balance'],rows));
  };
  draw([]);
  if(h.olderFlightCount>0){historical.append(add(doc,'h5','Older flights · totals only'));line(doc,historical,'Older flights',String(h.olderFlightCount));line(doc,historical,'Revenue',money(h.olderRevenueUsd));line(doc,historical,'Costs',money(h.olderCostsUsd));const row=line(doc,historical,'Balance',money(h.olderProfitLossUsd),'route-finance-total');row.className+=' '+balanceClass(h.olderProfitLossUsd);}
  const scheduler=getServer?.()?.scheduler,aircraftId=route.aircraftInventoryId||String(route.aircraftId||'').replace(/^owned:/,'');
  if(aircraftId&&typeof scheduler?.aircraftHistory==='function'){
   try{const m=await scheduler.aircraftHistory({airlineId,aircraftInventoryId:aircraftId});if(serial===version&&m?.status==='verified_aircraft_history'&&m.readOnly===true&&m.aircraftInventoryId===aircraftId&&Array.isArray(m.flights))draw(m.flights);}catch{}
  }
 }
 async function open(nextRoute,nextAirline){route=nextRoute;airlineId=nextAirline;return refresh();}
 async function refresh(){
  const serial=++version;header();fixed.replaceChildren();status.hidden=false;status.textContent='Loading known costs…';
  historical.append(add(doc,'p','Loading settled flight history…','hint'));
  const scheduler=getServer?.()?.scheduler;
  const fixedTask=(async()=>{try{const q=await quote(0,parking());if(serial===version)renderFixed(q);}catch{if(serial===version)renderFixed(null);}})();
  const historyTask=(async()=>{try{
   if(!route?.serverScheduleId||!airlineId||typeof scheduler?.routeFinancials!=='function')throw Error('Unavailable');
   const v=await scheduler.routeFinancials({airlineId,scheduleId:route.serverScheduleId,loadPercent:0,parkingMinutes:parking()});
   if(serial!==version)return;await renderHistory(safeDashboard(v,route,airlineId),serial);
  }catch{if(serial===version){header();historical.append(add(doc,'p','Verified settled-flight history unavailable.','hint'));}}})();
  await Promise.all([fixedTask,historyTask]);
 }
 return Object.freeze({open,refresh});
}
