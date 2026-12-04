/** Section 9 read-only Route Details renderer; never activates flights or sells tickets. */
import {createSection9CommercialPlanEditor} from './section9-commercial-plan-editor.mjs';
import {createSection9RotationReview} from './section9-rotation-review.mjs';
import {createSection9RouteFinancePanel} from './section9-route-finance-panel.mjs';
import {renderRouteMap,routeDistanceKm} from './route-map.mjs';
import {planningClockEstimate} from './route-planning-times.mjs';
import {airportFlag} from './airport-country-picker.mjs';
const MONTHS=['January','February','March','April','May','June','July','August',
 'September','October','November','December'];
const DAYS=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const num=value=>typeof value==='number'&&Number.isFinite(value)?
 value.toLocaleString('en-US',{maximumFractionDigits:2}):'Unknown';
const text=(doc,tag,value,className)=>{
 const el=doc.createElement(tag);el.textContent=String(value);
 if(className)el.className=className;
 return el;
};
const fact=(doc,host,label,value)=>{
 const row=doc.createElement('div');row.className='detail-row';
 const field=text(doc,'strong',value);
 row.append(text(doc,'span',label),field);host.append(row);return field;
};
const capitalized=value=>typeof value==='string'&&value?value[0].toUpperCase()+value.slice(1):'Not configured';
const airportLabel=airport=>(airport.name||airport.key||'—')+(airport.code?' ('+airport.code+')':'');
const showAirport=(doc,field,airport)=>{
 field.textContent=airportLabel(airport);
 const iso=String(airport.countryIso||'').toUpperCase();
 if(!/^[A-Z]{2}$/.test(iso))return;
 const flag=doc.createElement('img');flag.src='https://flagcdn.com/w40/'+iso.toLowerCase()+'.png';
 flag.alt=airportFlag(iso);flag.width=20;flag.height=13;flag.className='route-summary-flag';
 field.append(doc.createTextNode(' '),flag);
};
const aircraftLabel=route=>route.aircraftRegistration||String(route.aircraftLabel||'Not assigned').replace(/\s+·\s+[A-Z0-9]+(?:[-_][A-Z0-9]+)+$/,'');
const hint=(doc,host,message)=>{
 const el=text(doc,'p',message,'hint');host.append(el);return el;
};
export function createSection9RouteDetails({doc,host,getRoutes,getServer}={}){
 if(!doc||!host)return Object.freeze({open:async()=>{},index:()=>null,refresh:async()=>{}});
 let selectedIndex=null,selectedMonth=null,serial=0;
 async function open(index,month=null){
  const routes=getRoutes?.()||[];
  const route=routes[index];
  const server=getServer?.()||{};
  const mySerial=++serial;
  selectedIndex=index;
  host.replaceChildren();
  if(!route?.from?.key||!route?.to?.key){
   hint(doc,host,'Route not found in the current session.');return;
  }
  const fallbackMonth=new Date().getUTCMonth()+1;
  selectedMonth=Number.isInteger(month)&&month>=1&&month<=12?month:fallbackMonth;
  host.append(text(doc,'h3',(route.flightNumber||'Draft')+' · '+
   (route.from.name||route.from.code||'Origin')+' → '+
   (route.to.name||route.to.code||'Destination')));
  const subtitle=text(doc,'p',
   route.serverScheduleId?(route.serverScheduleStatus==='cancelled'?'Cancelled route - history retained':route.routeClosure&&!route.routeClosure.closedAt?'Route closing · effective '+String(route.routeClosure.effectiveUtc||'') :route.operationallyVerified?'Active route - scheduled for operation':'Saved schedule - awaiting approval'):
   route.serverPlanningId?'Saved successfully - awaiting operational approval':
   'Local planning draft · not yet saved to airline database','route-details-state');
  host.append(subtitle);
  const top=doc.createElement('div');top.className='route-details-top';
  const mapPanel=doc.createElement('section');mapPanel.className='route-detail-section route-detail-map-panel';
  mapPanel.append(text(doc,'span','ROUTE GEOGRAPHY','panel-kicker'),
   text(doc,'h4','Route map'));
  const mapRoot=doc.createElement('div');mapRoot.className='route-map-canvas route-detail-map';
  mapPanel.append(mapRoot);
  const renderMap=(from,to)=>{
   renderRouteMap(mapRoot,from,to,{doc});
   const km=routeDistanceKm(from,to);
   distanceField.textContent=km===null?'Unavailable':km.toLocaleString('en-US')+' km';
  };
  const overview=doc.createElement('section');overview.className='route-detail-section';
  overview.append(text(doc,'span','ROUTE OVERVIEW','panel-kicker'),
   text(doc,'h4','Aircraft and service'));
  fact(doc,overview,'Flight number',route.flightNumber||'Draft');
  fact(doc,overview,'Aircraft',aircraftLabel(route));
  const originField=fact(doc,overview,'Origin',airportLabel(route.from));
  const destinationField=fact(doc,overview,'Destination',airportLabel(route.to));
  showAirport(doc,originField,route.from);showAirport(doc,destinationField,route.to);
  const distanceField=fact(doc,overview,'Route distance','Unavailable');
  distanceField.title='Straight-line geographic distance. No flight path is approved.';
  renderMap(route.from,route.to);
  fact(doc,overview,'Flight status',route.serverScheduleId?
   (route.serverScheduleStatus==='cancelled'?'Cancelled - history retained':route.routeClosure&&!route.routeClosure.closedAt?'Closure scheduled':route.operationallyVerified?'Active':
    'Server schedule saved · not activated'):
   route.serverPlanningId?'Saved - awaiting approval':'Not saved');
  if(!route.operationallyVerified&&route.serverScheduleStatus!=='cancelled')hint(doc,overview,'Your route is saved. Ticket sales and flight operation start only after the aircraft rotation and required approvals are confirmed.');
  top.append(mapPanel,overview);
  host.append(top);

  const schedulePanel=doc.createElement('section');
  schedulePanel.className='route-detail-section route-detail-schedule-panel';
  schedulePanel.append(text(doc,'span','FLIGHT SCHEDULE','panel-kicker'),
   text(doc,'h4','Weekly timetable and aircraft position'));
  const weekly=Array.isArray(route.schedule)?route.schedule.filter(x=>
   DAYS[x?.day]&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(x.time)):[];
  const days=doc.createElement('div');days.className='route-detail-days';
  for(let day=0;day<7;day++){
   const node=doc.createElement('div');
   const departure=weekly.find(w=>w.day===day);
   node.className='route-detail-day'+(departure?' is-active':'');
   node.append(text(doc,'strong',DAYS[day].slice(0,3)),
    text(doc,'span',departure?.time||'—'));
   days.append(node);
  }
  schedulePanel.append(days);
  const schedInfo=doc.createElement('div');schedInfo.className='route-detail-fact-grid';
  fact(doc,schedInfo,'Planned departure stand',route.operation?.departureStand?capitalized(route.operation.departureStand):'Initial stand not verified');
  fact(doc,schedInfo,'Planned arrival stand',route.operation?.arrivalStand?capitalized(route.operation.arrivalStand):'Unspecified');
  fact(doc,schedInfo,'Target turnaround',Number.isInteger(route.operation?.turnaroundMinutes)?
   route.operation.turnaroundMinutes+' minutes':'Not configured');
  const estimate=planningClockEstimate(weekly,route.estimatedDurationMinutes,
   route.operation?.turnaroundMinutes);
  const firstEstimate=estimate?.sameDepartureTime?estimate.rows[0]:null;
  const shift=offset=>offset?' (+'+offset+' day'+(offset>1?'s':'')+')':'';
  if(route.referenceArrivalUtc){
   const arrivedAt=Date.parse(route.referenceArrivalUtc);
   fact(doc,schedInfo,route.operationallyVerified?
    'Reference arrival':'Estimated arrival (provisional)',
    Number.isFinite(arrivedAt)?
     new Date(arrivedAt).toISOString().slice(0,16).replace('T',' ')+' UTC':'—');
   if(!route.operationallyVerified)
    hint(doc,schedInfo,'This arrival is a planning estimate, not an approved flight time or reserved airport slot.');
  }else if(firstEstimate){
   fact(doc,schedInfo,'Estimated flight time',
    estimate.durationMinutes+' minutes · game model');
   fact(doc,schedInfo,'Estimated arrival',
    firstEstimate.arrivalClock+' UTC'+shift(firstEstimate.arrivalDayOffset));
   fact(doc,schedInfo,'Ready after turnaround (estimate)',
    firstEstimate.availableClock+' UTC'+shift(firstEstimate.availableDayOffset));
   hint(doc,schedInfo,'These are planning estimates, not approved flight times or airport slots.');
  }else{
   hint(doc,schedInfo,
    'This planning route has no saved flight-time estimate. Departure times are saved; arrival and next aircraft availability are not yet known.');
  }
  fact(doc,schedInfo,'Airport slots',route.slotsReserved===true?'Reserved':route.serverScheduleId?'Awaiting confirmation':'Not reserved yet');
  schedulePanel.append(schedInfo);
  host.append(schedulePanel);

  const bookingPanel=doc.createElement('section');
  bookingPanel.className='route-detail-section route-detail-booking-window';
  bookingPanel.append(text(doc,'span','SEVEN-DAY WINDOW','panel-kicker'),
   text(doc,'h4','Upcoming departures and bookings'));
  const bookingStatus=hint(doc,bookingPanel,
   route.operationallyVerified?'Loading booking information...':'Tickets are not on sale.');
  const bookingRows=doc.createElement('div');
  bookingRows.className='route-booking-preview-rows';
  bookingPanel.append(bookingRows);
  host.append(bookingPanel);
  if(route.operationallyVerified&&route.serverScheduleId&&server.connected&&server.airline?.id&&typeof server.scheduler?.operationalBookings==='function'){
   bookingStatus.textContent='Loading upcoming flights and reservations...';
   void (async()=>{try{
    const reply=await server.scheduler.operationalBookings({airlineId:server.airline.id,scheduleId:route.serverScheduleId});
    if(mySerial!==serial)return;
    if(reply?.status!=='operating_booking_window'||reply.scheduleId!==route.serverScheduleId||!Array.isArray(reply.occurrences))throw Error('Invalid bookings');
    bookingStatus.textContent=reply.occurrences.length?'Next seven days - live passenger reservations':'No upcoming bookable departures in the next seven days.';
    bookingRows.replaceChildren();
    for(const item of reply.occurrences){
     const row=doc.createElement('div');row.className='route-booking-preview-row';
     const dep=new Date(item.departureUtc),arr=new Date(item.arrivalUtc);
     row.append(text(doc,'strong',String(item.flightDate).slice(0,10)+' - '+dep.toISOString().slice(11,16)+' UTC'),text(doc,'span','Arrival '+arr.toISOString().slice(11,16)+' UTC'),text(doc,'span',item.bookedSeats+' / '+item.capacity+' passengers'),text(doc,'span',capitalized(item.bookingStatus)+' - $'+Number(item.reservedTicketRevenueUsd).toLocaleString('en-US')+' reserved fares'));
     bookingRows.append(row);
    }
   }catch{if(mySerial===serial)bookingStatus.textContent='Live booking information unavailable.';}})();
  }else if(route.operationallyVerified){
   bookingStatus.textContent='Live booking information unavailable.';
  }else if(!route.serverScheduleId){
   bookingStatus.textContent='Awaiting approval - ticket sales have not started. You can continue editing your weekly schedule.';
  }else if(!server.connected||!server.airline?.id||
    typeof server.scheduler?.bookingWindowPreview!=='function'){
   bookingStatus.textContent='Seven-day departure preview unavailable. Ticket sales remain closed.';
  }else{
   bookingStatus.textContent='Loading seven-day game calendar preview. Ticket sales remain closed.';
   void (async()=>{
    try{
     const data=await server.scheduler.bookingWindowPreview({
      airlineId:server.airline.id,scheduleId:route.serverScheduleId
     });
     if(mySerial!==serial)return;
     if(data?.status!=='seven_day_preview_only'||data?.worldId!==1||
       data?.readOnly!==true||data?.bookingEnabled!==false||
       data?.passengerBookingsCreated!==false||
       data?.ledgerPosted!==false||data?.windowDays!==7||
       data?.scheduleId!==route.serverScheduleId||
       !Array.isArray(data.occurrences)||data.occurrences.length>7||
       data.occurrences.some(d=>d?.status!=='not_saleable'||
        d?.bookingEnabled!==false||d?.passengerBookings!==null))
      throw Error('Invalid booking-window preview');
     bookingStatus.textContent='Next seven game dates: '+
      String(data.gameDate||'unavailable')+' through '+
      String(data.lastGameDate||'unavailable')+
      '. Booking is not yet enabled; passenger counts are not available.';
     bookingRows.replaceChildren();
     if(!data.occurrences.length){
      hint(doc,bookingRows,'No departures fall within the next seven game dates.');
      return;
     }
     for(const d of data.occurrences){
      const row=doc.createElement('div');
      row.className='route-booking-preview-row';
      const time=d.timeIssue?'Departure time needs review':
       typeof d.departureLocal==='string'?d.departureLocal.slice(11,16):'Time unavailable';
      row.append(text(doc,'strong',String(d.flightLocalDate||'Date unavailable')),
       text(doc,'span',time),
       text(doc,'span','Not open for booking'));
      bookingRows.append(row);
     }
    }catch{
     if(mySerial===serial)
      bookingStatus.textContent='Seven-day schedule preview could not be verified. Ticket sales remain closed.';
    }
   })();
  }

  const marketPanel=doc.createElement('section');
  marketPanel.className='route-detail-section';
  marketPanel.append(text(doc,'span','PASSENGER & CARGO MARKET','panel-kicker'),
   text(doc,'h4','Demand and connecting flights'));
  const monthLabel=text(doc,'label','Market forecast month','workspace-label');
  monthLabel.htmlFor='section9-route-month';
  const select=doc.createElement('select');select.id='section9-route-month';
  MONTHS.forEach((m,i)=>{const option=doc.createElement('option');
   option.value=String(i+1);option.textContent=m;select.append(option);});
  select.value=String(selectedMonth);marketPanel.append(monthLabel,select);
  const mct=doc.createElement('div');mct.className='route-detail-fact-grid';marketPanel.append(mct);
  const results=doc.createElement('div');results.className='section9-route-results';
  marketPanel.append(results);host.append(marketPanel);

  const servicePanel=doc.createElement('section');
  servicePanel.className='route-detail-section';
  servicePanel.append(text(doc,'span','TICKETS & SERVICES','panel-kicker'),
   text(doc,'h4','Saved pricing and onboard options'));
  const fares=route.operation?.fares||{};
  const savedFares=doc.createElement('div');savedFares.className='route-detail-fact-grid';
  for(const [code,label] of [['economy','Economy'],['premium','Premium Economy'],
    ['business','Business'],['first','First Class']]){
   const v=fares[code];
   fact(doc,savedFares,label+' fare',typeof v==='number'&&Number.isFinite(v)?
    '$'+v.toLocaleString('en-US'):'Not set');
  }
  const service=route.operation?.service||{};
  fact(doc,savedFares,'Onboard service',capitalized(service.onboard));
  fact(doc,savedFares,'Baggage',capitalized(service.baggage));
  fact(doc,savedFares,'Cargo',capitalized(service.cargo));
  servicePanel.append(savedFares);host.append(servicePanel);

  const economicHeading=doc.createElement('section');
  economicHeading.className='route-detail-section route-detail-economics';
  economicHeading.append(text(doc,'span','ROUTE FINANCES','panel-kicker'),
   text(doc,'h4','Projected costs and actual profitability'));
  host.append(economicHeading);
  const planHost=doc.createElement('section');
  planHost.className='section9-commercial-plan';
  host.append(planHost);
  const financeHost=doc.createElement('section');
  financeHost.className='section9-route-finances';
  hint(doc,economicHeading,'Forecasts are separate from actual results. The last seven settled flights and older cumulative totals appear only when verified financial history is available.');
  economicHeading.append(financeHost);
  const financePanel=createSection9RouteFinancePanel({
   doc,host:financeHost,getServer
  });
  void financePanel.open(route,server.airline?.id);
  void createSection9CommercialPlanEditor({
   doc,host:planHost,getServer,onSaved:()=>financePanel.refresh()
  }).open(route,server.airline?.id);
  const rotationHost=doc.createElement('section');
  rotationHost.className='section9-aircraft-rotation';
  host.append(rotationHost);
  void createSection9RotationReview({
   doc,host:rotationHost,getServer
  }).open(route,server.airline?.id);
  if(server.connected&&typeof server.reader?.airportProfile==='function'){
   try{
    const [a,b]=await Promise.all([
     server.reader.airportProfile(route.from.key),server.reader.airportProfile(route.to.key)
    ]);
    if(mySerial!==serial)return;
    if(a?.airport?.key===route.from.key&&b?.airport?.key===route.to.key)
     {
     const from={...route.from,...a.airport},to={...route.to,...b.airport};
     renderMap(from,to);showAirport(doc,originField,from);showAirport(doc,destinationField,to);
    }
    const start=a?.airport?.connectionPolicy,end=b?.airport?.connectionPolicy;
    fact(doc,mct,'Origin minimum transfer',Number.isInteger(start?.minimumMinutes)?
     start.minimumMinutes+' minutes':'Unknown');
    fact(doc,mct,'Destination minimum transfer',Number.isInteger(end?.minimumMinutes)?
     end.minimumMinutes+' minutes':'Unknown');
    fact(doc,mct,'Maximum connection window','12 hours');
   }catch{
    if(mySerial===serial)hint(doc,mct,'Airport transfer rules unavailable.');
   }
  }
  if(mySerial!==serial)return;
  if(!route.serverScheduleId||!server.airline?.id||
     typeof server.scheduler?.demandPreview!=='function'){
   hint(doc,results,route.serverScheduleId?'Market information is unavailable in this session.':'Demand estimates and inbound/outbound connections become available after verified scheduling. A planning route is not bookable.');
   return;
  }
  const state=hint(doc,results,'Loading protected market estimate...');
  try{
   const preview=await server.scheduler.demandPreview({
    airlineId:server.airline.id,scheduleId:route.serverScheduleId,month:selectedMonth
   });
   if(mySerial!==serial)return;
   const market=preview?.market,connections=preview?.connections;
   if(preview.status!=='draft_market_estimate'||!market||!connections)
    throw Error('Unrecognized demand preview');
   state.textContent='Market forecast only · not actual ticket reservations.';
   results.append(text(doc,'h4','Route market demand'));
   fact(doc,results,'Market direct passengers per day',
    num(Number(market.directPassengersPerDay)));
   fact(doc,results,'Provisional route cargo demand per day',
    num(Number(market.cargoTonnesPerDay))+' tonnes');
   fact(doc,results,'Destination background',
    market.destinationBackground||'Unknown');
   fact(doc,results,'Destination seasonal index',
    num(Number(market.destinationSeasonIndex))+' / 100');
   hint(doc,results,'This is the entire route market, shared by competing airlines. These are not passengers booked on your flight. Fares, marketing, seats and competition are not yet applied.');
   for(const [title,candidates,minTime,total] of [
    ['Inbound connections',connections.inbound,connections.inboundMinimumMinutes,connections.inboundCount],
    ['Outbound connections',connections.outbound,connections.outboundMinimumMinutes,connections.outboundCount]
   ]){
    results.append(text(doc,'h4',title));
    hint(doc,results,'Minimum '+String(minTime??'unknown')+
     ' minutes · maximum 12 hours · '+String(total??0)+' eligible draft flights');
    if(!Array.isArray(candidates)||!candidates.length){
     hint(doc,results,'No eligible connecting flights in this four-week preview.');
     continue;
    }
    const ul=doc.createElement('ul');
    for(const c of candidates){
     ul.append(text(doc,'li',(c.flightNumber||'Flight')+' · '+
      (c.airlineName||'Airline')+' · '+
      String(c.shortestTransferMinutes||0)+' min transfer · '+
      String(c.matchesInFourWeeks||0)+' matching occurrences'));
    }
    results.append(ul);
   }
   hint(doc,results,'Connection candidates are not bookings. Aircraft seat availability and bilateral agreement rules must also pass before live passenger allocation.');
  }catch{
   if(mySerial===serial)state.textContent='Protected demand preview unavailable. No demand figures have been invented.';
  }
 }
 host.addEventListener('change',event=>{
  if(event.target?.id==='section9-route-month'&&selectedIndex!==null){
   const next=Number(event.target.value);
   if(Number.isInteger(next)&&next>=1&&next<=12)void open(selectedIndex,next);
  }
 });
 return Object.freeze({open,index:()=>selectedIndex,
  refresh:()=>selectedIndex===null?Promise.resolve():open(selectedIndex,selectedMonth)});
}
+Number(item.reservedTicketRevenueUsd).toLocaleString('en-US')+' reserved fares'));
     bookingRows.append(row);
    }
   }catch{if(mySerial===serial)bookingStatus.textContent='Live booking information unavailable.';}})();
  }else if(route.operationallyVerified){
   bookingStatus.textContent='Live booking information unavailable.';
  }else if(!route.serverScheduleId){
   bookingStatus.textContent='Awaiting approval - ticket sales have not started. You can continue editing your weekly schedule.';
  }else if(!server.connected||!server.airline?.id||
    typeof server.scheduler?.bookingWindowPreview!=='function'){
   bookingStatus.textContent='Seven-day departure preview unavailable. Ticket sales remain closed.';
  }else{
   bookingStatus.textContent='Loading seven-day game calendar preview. Ticket sales remain closed.';
   void (async()=>{
    try{
     const data=await server.scheduler.bookingWindowPreview({
      airlineId:server.airline.id,scheduleId:route.serverScheduleId
     });
     if(mySerial!==serial)return;
     if(data?.status!=='seven_day_preview_only'||data?.worldId!==1||
       data?.readOnly!==true||data?.bookingEnabled!==false||
       data?.passengerBookingsCreated!==false||
       data?.ledgerPosted!==false||data?.windowDays!==7||
       data?.scheduleId!==route.serverScheduleId||
       !Array.isArray(data.occurrences)||data.occurrences.length>7||
       data.occurrences.some(d=>d?.status!=='not_saleable'||
        d?.bookingEnabled!==false||d?.passengerBookings!==null))
      throw Error('Invalid booking-window preview');
     bookingStatus.textContent='Next seven game dates: '+
      String(data.gameDate||'unavailable')+' through '+
      String(data.lastGameDate||'unavailable')+
      '. Booking is not yet enabled; passenger counts are not available.';
     bookingRows.replaceChildren();
     if(!data.occurrences.length){
      hint(doc,bookingRows,'No departures fall within the next seven game dates.');
      return;
     }
     for(const d of data.occurrences){
      const row=doc.createElement('div');
      row.className='route-booking-preview-row';
      const time=d.timeIssue?'Departure time needs review':
       typeof d.departureLocal==='string'?d.departureLocal.slice(11,16):'Time unavailable';
      row.append(text(doc,'strong',String(d.flightLocalDate||'Date unavailable')),
       text(doc,'span',time),
       text(doc,'span','Not open for booking'));
      bookingRows.append(row);
     }
    }catch{
     if(mySerial===serial)
      bookingStatus.textContent='Seven-day schedule preview could not be verified. Ticket sales remain closed.';
    }
   })();
  }

  const marketPanel=doc.createElement('section');
  marketPanel.className='route-detail-section';
  marketPanel.append(text(doc,'span','PASSENGER & CARGO MARKET','panel-kicker'),
   text(doc,'h4','Demand and connecting flights'));
  const monthLabel=text(doc,'label','Market forecast month','workspace-label');
  monthLabel.htmlFor='section9-route-month';
  const select=doc.createElement('select');select.id='section9-route-month';
  MONTHS.forEach((m,i)=>{const option=doc.createElement('option');
   option.value=String(i+1);option.textContent=m;select.append(option);});
  select.value=String(selectedMonth);marketPanel.append(monthLabel,select);
  const mct=doc.createElement('div');mct.className='route-detail-fact-grid';marketPanel.append(mct);
  const results=doc.createElement('div');results.className='section9-route-results';
  marketPanel.append(results);host.append(marketPanel);

  const servicePanel=doc.createElement('section');
  servicePanel.className='route-detail-section';
  servicePanel.append(text(doc,'span','TICKETS & SERVICES','panel-kicker'),
   text(doc,'h4','Saved pricing and onboard options'));
  const fares=route.operation?.fares||{};
  const savedFares=doc.createElement('div');savedFares.className='route-detail-fact-grid';
  for(const [code,label] of [['economy','Economy'],['premium','Premium Economy'],
    ['business','Business'],['first','First Class']]){
   const v=fares[code];
   fact(doc,savedFares,label+' fare',typeof v==='number'&&Number.isFinite(v)?
    '$'+v.toLocaleString('en-US'):'Not set');
  }
  const service=route.operation?.service||{};
  fact(doc,savedFares,'Onboard service',capitalized(service.onboard));
  fact(doc,savedFares,'Baggage',capitalized(service.baggage));
  fact(doc,savedFares,'Cargo',capitalized(service.cargo));
  servicePanel.append(savedFares);host.append(servicePanel);

  const economicHeading=doc.createElement('section');
  economicHeading.className='route-detail-section route-detail-economics';
  economicHeading.append(text(doc,'span','ROUTE FINANCES','panel-kicker'),
   text(doc,'h4','Projected costs and actual profitability'));
  host.append(economicHeading);
  const planHost=doc.createElement('section');
  planHost.className='section9-commercial-plan';
  host.append(planHost);
  const financeHost=doc.createElement('section');
  financeHost.className='section9-route-finances';
  economicHeading.append(financeHost);
  const financePanel=createSection9RouteFinancePanel({
   doc,host:financeHost,getServer
  });
  void financePanel.open(route,server.airline?.id);
  void createSection9CommercialPlanEditor({
   doc,host:planHost,getServer,onSaved:()=>financePanel.refresh()
  }).open(route,server.airline?.id);
  const rotationHost=doc.createElement('section');
  rotationHost.className='section9-aircraft-rotation';
  host.append(rotationHost);
  void createSection9RotationReview({
   doc,host:rotationHost,getServer
  }).open(route,server.airline?.id);
  if(server.connected&&typeof server.reader?.airportProfile==='function'){
   try{
    const [a,b]=await Promise.all([
     server.reader.airportProfile(route.from.key),server.reader.airportProfile(route.to.key)
    ]);
    if(mySerial!==serial)return;
    if(a?.airport?.key===route.from.key&&b?.airport?.key===route.to.key)
     {
     const from={...route.from,...a.airport},to={...route.to,...b.airport};
     renderMap(from,to);showAirport(doc,originField,from);showAirport(doc,destinationField,to);
    }
    const start=a?.airport?.connectionPolicy,end=b?.airport?.connectionPolicy;
    fact(doc,mct,'Origin minimum transfer',Number.isInteger(start?.minimumMinutes)?
     start.minimumMinutes+' minutes':'Unknown');
    fact(doc,mct,'Destination minimum transfer',Number.isInteger(end?.minimumMinutes)?
     end.minimumMinutes+' minutes':'Unknown');
    fact(doc,mct,'Maximum connection window','12 hours');
   }catch{
    if(mySerial===serial)hint(doc,mct,'Airport transfer rules unavailable.');
   }
  }
  if(mySerial!==serial)return;
  if(!route.serverScheduleId||!server.airline?.id||
     typeof server.scheduler?.demandPreview!=='function'){
   hint(doc,results,route.serverScheduleId?'Market information is unavailable in this session.':'Demand estimates and inbound/outbound connections become available after verified scheduling. A planning route is not bookable.');
   return;
  }
  const state=hint(doc,results,'Loading protected market estimate...');
  try{
   const preview=await server.scheduler.demandPreview({
    airlineId:server.airline.id,scheduleId:route.serverScheduleId,month:selectedMonth
   });
   if(mySerial!==serial)return;
   const market=preview?.market,connections=preview?.connections;
   if(preview.status!=='draft_market_estimate'||!market||!connections)
    throw Error('Unrecognized demand preview');
   state.textContent='Market forecast only · not actual ticket reservations.';
   results.append(text(doc,'h4','Route market demand'));
   fact(doc,results,'Market direct passengers per day',
    num(Number(market.directPassengersPerDay)));
   fact(doc,results,'Provisional route cargo demand per day',
    num(Number(market.cargoTonnesPerDay))+' tonnes');
   fact(doc,results,'Destination background',
    market.destinationBackground||'Unknown');
   fact(doc,results,'Destination seasonal index',
    num(Number(market.destinationSeasonIndex))+' / 100');
   hint(doc,results,'This is the entire route market, shared by competing airlines. These are not passengers booked on your flight. Fares, marketing, seats and competition are not yet applied.');
   for(const [title,candidates,minTime,total] of [
    ['Inbound connections',connections.inbound,connections.inboundMinimumMinutes,connections.inboundCount],
    ['Outbound connections',connections.outbound,connections.outboundMinimumMinutes,connections.outboundCount]
   ]){
    results.append(text(doc,'h4',title));
    hint(doc,results,'Minimum '+String(minTime??'unknown')+
     ' minutes · maximum 12 hours · '+String(total??0)+' eligible draft flights');
    if(!Array.isArray(candidates)||!candidates.length){
     hint(doc,results,'No eligible connecting flights in this four-week preview.');
     continue;
    }
    const ul=doc.createElement('ul');
    for(const c of candidates){
     ul.append(text(doc,'li',(c.flightNumber||'Flight')+' · '+
      (c.airlineName||'Airline')+' · '+
      String(c.shortestTransferMinutes||0)+' min transfer · '+
      String(c.matchesInFourWeeks||0)+' matching occurrences'));
    }
    results.append(ul);
   }
   hint(doc,results,'Connection candidates are not bookings. Aircraft seat availability and bilateral agreement rules must also pass before live passenger allocation.');
  }catch{
   if(mySerial===serial)state.textContent='Protected demand preview unavailable. No demand figures have been invented.';
  }
 }
 host.addEventListener('change',event=>{
  if(event.target?.id==='section9-route-month'&&selectedIndex!==null){
   const next=Number(event.target.value);
   if(Number.isInteger(next)&&next>=1&&next<=12)void open(selectedIndex,next);
  }
 });
 return Object.freeze({open,index:()=>selectedIndex,
  refresh:()=>selectedIndex===null?Promise.resolve():open(selectedIndex,selectedMonth)});
}
+Number(item.reservedTicketRevenueUsd).toLocaleString('en-US')+' reserved fares'));
     bookingRows.append(row);
    }
   }catch{if(mySerial===serial)bookingStatus.textContent='Live booking information unavailable.';}})();
  }else if(route.operationallyVerified){
   bookingStatus.textContent='Live booking information unavailable.';
  }else if(!route.serverScheduleId){
   bookingStatus.textContent='Awaiting approval - ticket sales have not started. You can continue editing your weekly schedule.';
  }else if(!server.connected||!server.airline?.id||
    typeof server.scheduler?.bookingWindowPreview!=='function'){
   bookingStatus.textContent='Seven-day departure preview unavailable. Ticket sales remain closed.';
  }else{
   bookingStatus.textContent='Loading seven-day game calendar preview. Ticket sales remain closed.';
   void (async()=>{
    try{
     const data=await server.scheduler.bookingWindowPreview({
      airlineId:server.airline.id,scheduleId:route.serverScheduleId
     });
     if(mySerial!==serial)return;
     if(data?.status!=='seven_day_preview_only'||data?.worldId!==1||
       data?.readOnly!==true||data?.bookingEnabled!==false||
       data?.passengerBookingsCreated!==false||
       data?.ledgerPosted!==false||data?.windowDays!==7||
       data?.scheduleId!==route.serverScheduleId||
       !Array.isArray(data.occurrences)||data.occurrences.length>7||
       data.occurrences.some(d=>d?.status!=='not_saleable'||
        d?.bookingEnabled!==false||d?.passengerBookings!==null))
      throw Error('Invalid booking-window preview');
     bookingStatus.textContent='Next seven game dates: '+
      String(data.gameDate||'unavailable')+' through '+
      String(data.lastGameDate||'unavailable')+
      '. Booking is not yet enabled; passenger counts are not available.';
     bookingRows.replaceChildren();
     if(!data.occurrences.length){
      hint(doc,bookingRows,'No departures fall within the next seven game dates.');
      return;
     }
     for(const d of data.occurrences){
      const row=doc.createElement('div');
      row.className='route-booking-preview-row';
      const time=d.timeIssue?'Departure time needs review':
       typeof d.departureLocal==='string'?d.departureLocal.slice(11,16):'Time unavailable';
      row.append(text(doc,'strong',String(d.flightLocalDate||'Date unavailable')),
       text(doc,'span',time),
       text(doc,'span','Not open for booking'));
      bookingRows.append(row);
     }
    }catch{
     if(mySerial===serial)
      bookingStatus.textContent='Seven-day schedule preview could not be verified. Ticket sales remain closed.';
    }
   })();
  }

  const marketPanel=doc.createElement('section');
  marketPanel.className='route-detail-section';
  marketPanel.append(text(doc,'span','PASSENGER & CARGO MARKET','panel-kicker'),
   text(doc,'h4','Demand and connecting flights'));
  const monthLabel=text(doc,'label','Market forecast month','workspace-label');
  monthLabel.htmlFor='section9-route-month';
  const select=doc.createElement('select');select.id='section9-route-month';
  MONTHS.forEach((m,i)=>{const option=doc.createElement('option');
   option.value=String(i+1);option.textContent=m;select.append(option);});
  select.value=String(selectedMonth);marketPanel.append(monthLabel,select);
  const mct=doc.createElement('div');mct.className='route-detail-fact-grid';marketPanel.append(mct);
  const results=doc.createElement('div');results.className='section9-route-results';
  marketPanel.append(results);host.append(marketPanel);

  const servicePanel=doc.createElement('section');
  servicePanel.className='route-detail-section';
  servicePanel.append(text(doc,'span','TICKETS & SERVICES','panel-kicker'),
   text(doc,'h4','Saved pricing and onboard options'));
  const fares=route.operation?.fares||{};
  const savedFares=doc.createElement('div');savedFares.className='route-detail-fact-grid';
  for(const [code,label] of [['economy','Economy'],['premium','Premium Economy'],
    ['business','Business'],['first','First Class']]){
   const v=fares[code];
   fact(doc,savedFares,label+' fare',typeof v==='number'&&Number.isFinite(v)?
    '$'+v.toLocaleString('en-US'):'Not set');
  }
  const service=route.operation?.service||{};
  fact(doc,savedFares,'Onboard service',capitalized(service.onboard));
  fact(doc,savedFares,'Baggage',capitalized(service.baggage));
  fact(doc,savedFares,'Cargo',capitalized(service.cargo));
  servicePanel.append(savedFares);host.append(servicePanel);

  const economicHeading=doc.createElement('section');
  economicHeading.className='route-detail-section route-detail-economics';
  economicHeading.append(text(doc,'span','ROUTE FINANCES','panel-kicker'),
   text(doc,'h4','Projected costs and actual profitability'));
  host.append(economicHeading);
  const planHost=doc.createElement('section');
  planHost.className='section9-commercial-plan';
  host.append(planHost);
  const financeHost=doc.createElement('section');
  financeHost.className='section9-route-finances';
  economicHeading.append(financeHost);
  const financePanel=createSection9RouteFinancePanel({
   doc,host:financeHost,getServer
  });
  void financePanel.open(route,server.airline?.id);
  void createSection9CommercialPlanEditor({
   doc,host:planHost,getServer,onSaved:()=>financePanel.refresh()
  }).open(route,server.airline?.id);
  const rotationHost=doc.createElement('section');
  rotationHost.className='section9-aircraft-rotation';
  host.append(rotationHost);
  void createSection9RotationReview({
   doc,host:rotationHost,getServer
  }).open(route,server.airline?.id);
  if(server.connected&&typeof server.reader?.airportProfile==='function'){
   try{
    const [a,b]=await Promise.all([
     server.reader.airportProfile(route.from.key),server.reader.airportProfile(route.to.key)
    ]);
    if(mySerial!==serial)return;
    if(a?.airport?.key===route.from.key&&b?.airport?.key===route.to.key)
     {
     const from={...route.from,...a.airport},to={...route.to,...b.airport};
     renderMap(from,to);showAirport(doc,originField,from);showAirport(doc,destinationField,to);
    }
    const start=a?.airport?.connectionPolicy,end=b?.airport?.connectionPolicy;
    fact(doc,mct,'Origin minimum transfer',Number.isInteger(start?.minimumMinutes)?
     start.minimumMinutes+' minutes':'Unknown');
    fact(doc,mct,'Destination minimum transfer',Number.isInteger(end?.minimumMinutes)?
     end.minimumMinutes+' minutes':'Unknown');
    fact(doc,mct,'Maximum connection window','12 hours');
   }catch{
    if(mySerial===serial)hint(doc,mct,'Airport transfer rules unavailable.');
   }
  }
  if(mySerial!==serial)return;
  if(!route.serverScheduleId||!server.airline?.id||
     typeof server.scheduler?.demandPreview!=='function'){
   hint(doc,results,route.serverScheduleId?'Market information is unavailable in this session.':'Demand estimates and inbound/outbound connections become available after verified scheduling. A planning route is not bookable.');
   return;
  }
  const state=hint(doc,results,'Loading protected market estimate...');
  try{
   const preview=await server.scheduler.demandPreview({
    airlineId:server.airline.id,scheduleId:route.serverScheduleId,month:selectedMonth
   });
   if(mySerial!==serial)return;
   const market=preview?.market,connections=preview?.connections;
   if(preview.status!=='draft_market_estimate'||!market||!connections)
    throw Error('Unrecognized demand preview');
   state.textContent='Market forecast only · not actual ticket reservations.';
   results.append(text(doc,'h4','Route market demand'));
   fact(doc,results,'Market direct passengers per day',
    num(Number(market.directPassengersPerDay)));
   fact(doc,results,'Provisional route cargo demand per day',
    num(Number(market.cargoTonnesPerDay))+' tonnes');
   fact(doc,results,'Destination background',
    market.destinationBackground||'Unknown');
   fact(doc,results,'Destination seasonal index',
    num(Number(market.destinationSeasonIndex))+' / 100');
   hint(doc,results,'This is the entire route market, shared by competing airlines. These are not passengers booked on your flight. Fares, marketing, seats and competition are not yet applied.');
   for(const [title,candidates,minTime,total] of [
    ['Inbound connections',connections.inbound,connections.inboundMinimumMinutes,connections.inboundCount],
    ['Outbound connections',connections.outbound,connections.outboundMinimumMinutes,connections.outboundCount]
   ]){
    results.append(text(doc,'h4',title));
    hint(doc,results,'Minimum '+String(minTime??'unknown')+
     ' minutes · maximum 12 hours · '+String(total??0)+' eligible draft flights');
    if(!Array.isArray(candidates)||!candidates.length){
     hint(doc,results,'No eligible connecting flights in this four-week preview.');
     continue;
    }
    const ul=doc.createElement('ul');
    for(const c of candidates){
     ul.append(text(doc,'li',(c.flightNumber||'Flight')+' · '+
      (c.airlineName||'Airline')+' · '+
      String(c.shortestTransferMinutes||0)+' min transfer · '+
      String(c.matchesInFourWeeks||0)+' matching occurrences'));
    }
    results.append(ul);
   }
   hint(doc,results,'Connection candidates are not bookings. Aircraft seat availability and bilateral agreement rules must also pass before live passenger allocation.');
  }catch{
   if(mySerial===serial)state.textContent='Protected demand preview unavailable. No demand figures have been invented.';
  }
 }
 host.addEventListener('change',event=>{
  if(event.target?.id==='section9-route-month'&&selectedIndex!==null){
   const next=Number(event.target.value);
   if(Number.isInteger(next)&&next>=1&&next<=12)void open(selectedIndex,next);
  }
 });
 return Object.freeze({open,index:()=>selectedIndex,
  refresh:()=>selectedIndex===null?Promise.resolve():open(selectedIndex,selectedMonth)});
}
+Number(item.reservedTicketRevenueUsd).toLocaleString('en-US')+' reserved fares'));
     bookingRows.append(row);
    }
   }catch{if(mySerial===serial)bookingStatus.textContent='Live booking information unavailable.';}})();
  }else if(route.operationallyVerified){
   bookingStatus.textContent='Live booking information unavailable.';
  }else if(!route.serverScheduleId){
   bookingStatus.textContent='Awaiting approval - ticket sales have not started. You can continue editing your weekly schedule.';
  }else if(!server.connected||!server.airline?.id||
    typeof server.scheduler?.bookingWindowPreview!=='function'){
   bookingStatus.textContent='Seven-day departure preview unavailable. Ticket sales remain closed.';
  }else{
   bookingStatus.textContent='Loading seven-day game calendar preview. Ticket sales remain closed.';
   void (async()=>{
    try{
     const data=await server.scheduler.bookingWindowPreview({
      airlineId:server.airline.id,scheduleId:route.serverScheduleId
     });
     if(mySerial!==serial)return;
     if(data?.status!=='seven_day_preview_only'||data?.worldId!==1||
       data?.readOnly!==true||data?.bookingEnabled!==false||
       data?.passengerBookingsCreated!==false||
       data?.ledgerPosted!==false||data?.windowDays!==7||
       data?.scheduleId!==route.serverScheduleId||
       !Array.isArray(data.occurrences)||data.occurrences.length>7||
       data.occurrences.some(d=>d?.status!=='not_saleable'||
        d?.bookingEnabled!==false||d?.passengerBookings!==null))
      throw Error('Invalid booking-window preview');
     bookingStatus.textContent='Next seven game dates: '+
      String(data.gameDate||'unavailable')+' through '+
      String(data.lastGameDate||'unavailable')+
      '. Booking is not yet enabled; passenger counts are not available.';
     bookingRows.replaceChildren();
     if(!data.occurrences.length){
      hint(doc,bookingRows,'No departures fall within the next seven game dates.');
      return;
     }
     for(const d of data.occurrences){
      const row=doc.createElement('div');
      row.className='route-booking-preview-row';
      const time=d.timeIssue?'Departure time needs review':
       typeof d.departureLocal==='string'?d.departureLocal.slice(11,16):'Time unavailable';
      row.append(text(doc,'strong',String(d.flightLocalDate||'Date unavailable')),
       text(doc,'span',time),
       text(doc,'span','Not open for booking'));
      bookingRows.append(row);
     }
    }catch{
     if(mySerial===serial)
      bookingStatus.textContent='Seven-day schedule preview could not be verified. Ticket sales remain closed.';
    }
   })();
  }

  const marketPanel=doc.createElement('section');
  marketPanel.className='route-detail-section';
  marketPanel.append(text(doc,'span','PASSENGER & CARGO MARKET','panel-kicker'),
   text(doc,'h4','Demand and connecting flights'));
  const monthLabel=text(doc,'label','Market forecast month','workspace-label');
  monthLabel.htmlFor='section9-route-month';
  const select=doc.createElement('select');select.id='section9-route-month';
  MONTHS.forEach((m,i)=>{const option=doc.createElement('option');
   option.value=String(i+1);option.textContent=m;select.append(option);});
  select.value=String(selectedMonth);marketPanel.append(monthLabel,select);
  const mct=doc.createElement('div');mct.className='route-detail-fact-grid';marketPanel.append(mct);
  const results=doc.createElement('div');results.className='section9-route-results';
  marketPanel.append(results);host.append(marketPanel);

  const servicePanel=doc.createElement('section');
  servicePanel.className='route-detail-section';
  servicePanel.append(text(doc,'span','TICKETS & SERVICES','panel-kicker'),
   text(doc,'h4','Saved pricing and onboard options'));
  const fares=route.operation?.fares||{};
  const savedFares=doc.createElement('div');savedFares.className='route-detail-fact-grid';
  for(const [code,label] of [['economy','Economy'],['premium','Premium Economy'],
    ['business','Business'],['first','First Class']]){
   const v=fares[code];
   fact(doc,savedFares,label+' fare',typeof v==='number'&&Number.isFinite(v)?
    '$'+v.toLocaleString('en-US'):'Not set');
  }
  const service=route.operation?.service||{};
  fact(doc,savedFares,'Onboard service',capitalized(service.onboard));
  fact(doc,savedFares,'Baggage',capitalized(service.baggage));
  fact(doc,savedFares,'Cargo',capitalized(service.cargo));
  servicePanel.append(savedFares);host.append(servicePanel);

  const economicHeading=doc.createElement('section');
  economicHeading.className='route-detail-section route-detail-economics';
  economicHeading.append(text(doc,'span','ROUTE FINANCES','panel-kicker'),
   text(doc,'h4','Projected costs and actual profitability'));
  host.append(economicHeading);
  const planHost=doc.createElement('section');
  planHost.className='section9-commercial-plan';
  host.append(planHost);
  const financeHost=doc.createElement('section');
  financeHost.className='section9-route-finances';
  economicHeading.append(financeHost);
  const financePanel=createSection9RouteFinancePanel({
   doc,host:financeHost,getServer
  });
  void financePanel.open(route,server.airline?.id);
  void createSection9CommercialPlanEditor({
   doc,host:planHost,getServer,onSaved:()=>financePanel.refresh()
  }).open(route,server.airline?.id);
  const rotationHost=doc.createElement('section');
  rotationHost.className='section9-aircraft-rotation';
  host.append(rotationHost);
  void createSection9RotationReview({
   doc,host:rotationHost,getServer
  }).open(route,server.airline?.id);
  if(server.connected&&typeof server.reader?.airportProfile==='function'){
   try{
    const [a,b]=await Promise.all([
     server.reader.airportProfile(route.from.key),server.reader.airportProfile(route.to.key)
    ]);
    if(mySerial!==serial)return;
    if(a?.airport?.key===route.from.key&&b?.airport?.key===route.to.key)
     {
     const from={...route.from,...a.airport},to={...route.to,...b.airport};
     renderMap(from,to);showAirport(doc,originField,from);showAirport(doc,destinationField,to);
    }
    const start=a?.airport?.connectionPolicy,end=b?.airport?.connectionPolicy;
    fact(doc,mct,'Origin minimum transfer',Number.isInteger(start?.minimumMinutes)?
     start.minimumMinutes+' minutes':'Unknown');
    fact(doc,mct,'Destination minimum transfer',Number.isInteger(end?.minimumMinutes)?
     end.minimumMinutes+' minutes':'Unknown');
    fact(doc,mct,'Maximum connection window','12 hours');
   }catch{
    if(mySerial===serial)hint(doc,mct,'Airport transfer rules unavailable.');
   }
  }
  if(mySerial!==serial)return;
  if(!route.serverScheduleId||!server.airline?.id||
     typeof server.scheduler?.demandPreview!=='function'){
   hint(doc,results,route.serverScheduleId?'Market information is unavailable in this session.':'Demand estimates and inbound/outbound connections become available after verified scheduling. A planning route is not bookable.');
   return;
  }
  const state=hint(doc,results,'Loading protected market estimate...');
  try{
   const preview=await server.scheduler.demandPreview({
    airlineId:server.airline.id,scheduleId:route.serverScheduleId,month:selectedMonth
   });
   if(mySerial!==serial)return;
   const market=preview?.market,connections=preview?.connections;
   if(preview.status!=='draft_market_estimate'||!market||!connections)
    throw Error('Unrecognized demand preview');
   state.textContent='Market forecast only · not actual ticket reservations.';
   results.append(text(doc,'h4','Route market demand'));
   fact(doc,results,'Market direct passengers per day',
    num(Number(market.directPassengersPerDay)));
   fact(doc,results,'Provisional route cargo demand per day',
    num(Number(market.cargoTonnesPerDay))+' tonnes');
   fact(doc,results,'Destination background',
    market.destinationBackground||'Unknown');
   fact(doc,results,'Destination seasonal index',
    num(Number(market.destinationSeasonIndex))+' / 100');
   hint(doc,results,'This is the entire route market, shared by competing airlines. These are not passengers booked on your flight. Fares, marketing, seats and competition are not yet applied.');
   for(const [title,candidates,minTime,total] of [
    ['Inbound connections',connections.inbound,connections.inboundMinimumMinutes,connections.inboundCount],
    ['Outbound connections',connections.outbound,connections.outboundMinimumMinutes,connections.outboundCount]
   ]){
    results.append(text(doc,'h4',title));
    hint(doc,results,'Minimum '+String(minTime??'unknown')+
     ' minutes · maximum 12 hours · '+String(total??0)+' eligible draft flights');
    if(!Array.isArray(candidates)||!candidates.length){
     hint(doc,results,'No eligible connecting flights in this four-week preview.');
     continue;
    }
    const ul=doc.createElement('ul');
    for(const c of candidates){
     ul.append(text(doc,'li',(c.flightNumber||'Flight')+' · '+
      (c.airlineName||'Airline')+' · '+
      String(c.shortestTransferMinutes||0)+' min transfer · '+
      String(c.matchesInFourWeeks||0)+' matching occurrences'));
    }
    results.append(ul);
   }
   hint(doc,results,'Connection candidates are not bookings. Aircraft seat availability and bilateral agreement rules must also pass before live passenger allocation.');
  }catch{
   if(mySerial===serial)state.textContent='Protected demand preview unavailable. No demand figures have been invented.';
  }
 }
 host.addEventListener('change',event=>{
  if(event.target?.id==='section9-route-month'&&selectedIndex!==null){
   const next=Number(event.target.value);
   if(Number.isInteger(next)&&next>=1&&next<=12)void open(selectedIndex,next);
  }
 });
 return Object.freeze({open,index:()=>selectedIndex,
  refresh:()=>selectedIndex===null?Promise.resolve():open(selectedIndex,selectedMonth)});
}
