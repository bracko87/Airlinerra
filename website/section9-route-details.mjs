/** Section 9 read-only Route Details renderer; never activates flights or sells tickets. */
import {createSection9RouteFinancePanel,formatGameDate,gameUtcTime,routeDataTable,routeForecastRequest,validRouteForecast,bookingProfitClass} from './section9-route-finance-panel.mjs';
import {renderRouteMap,routeDistanceKm} from './route-map.mjs';
import {planningClockEstimate} from './route-planning-times.mjs';
import {verifiedRouteRights} from './route-traffic-rights.mjs';
const DAYS=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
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
 field.replaceChildren(text(doc,'span',airportLabel(airport)));
 const iso=String(airport.countryIso||'').toUpperCase();
 if(!/^[A-Z]{2}$/.test(iso))return;
 const flag=doc.createElement('img');flag.src='https://flagcdn.com/w40/'+iso.toLowerCase()+'.png';
 flag.alt='';flag.width=20;flag.height=13;flag.className='route-summary-flag';
 field.append(text(doc,'span',' '),flag);
};
const aircraftLabel=route=>route.aircraftRegistration||String(route.aircraftLabel||'Not assigned').replace(/\s+·\s+[A-Z0-9]+(?:[-_][A-Z0-9]+)+$/,'');
const hint=(doc,host,message)=>{
 const el=text(doc,'p',message,'hint');host.append(el);return el;
};
const numeric=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))?Number(v):null;
const dollars=v=>numeric(v)===null?'Unavailable':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(v));
export function nextCommercialOccurrence(reply,scheduleId){
 if(reply?.status!=='operating_booking_window'||reply.readOnly!==true||reply.scheduleId!==scheduleId||!Array.isArray(reply.occurrences))return null;
 return reply.occurrences.filter(o=>Number.isFinite(Date.parse(o.departureUtc))&&Number.isFinite(Date.parse(o.arrivalUtc))&&o.bookingStatus==='open'&&Number.isInteger(o.bookedSeats)&&Number.isInteger(o.capacity)&&o.capacity>0&&o.bookedSeats>=0&&o.bookedSeats<=o.capacity).sort((a,b)=>Date.parse(a.departureUtc)-Date.parse(b.departureUtc))[0]||null;
}
export function aircraftCalendarReadiness(calendar,aircraftId,route,occurrence){
 if(calendar?.status!=='verified_aircraft_calendar'||calendar.readOnly!==true||!Array.isArray(calendar.fleet)||!Array.isArray(calendar.events))return null;
 const aircraft=calendar.fleet.find(a=>a.id===aircraftId);
 if(!occurrence)return {aircraft,match:null,conflicts:null};
 const start=Date.parse(occurrence.departureUtc),arrival=Date.parse(occurrence.arrivalUtc);
 const events=calendar.events.filter(e=>e.aircraftInventoryId===aircraftId);
 const matching=events.filter(e=>e.kind==='flight'&&e.label===route.flightNumber&&Date.parse(e.startUtc)===start&&Date.parse(e.arrivalUtc)===arrival);
 const match=matching.length===1?matching[0]:null;
 if(!match||!Number.isFinite(Date.parse(match.endUtc)))return {aircraft,match:null,conflicts:null};
 const end=Date.parse(match.endUtc);
 const conflicts=events.filter(e=>e!==match&&!['cancelled','completed','arrived','closed'].includes(e.status)&&Date.parse(e.startUtc)<end&&Date.parse(e.endUtc)>start);
 return {aircraft,match,conflicts};
}
export function estimateBreakEvenLoad(empty,full){
 const a=numeric(empty?.estimatedDirectProfitUsd),b=numeric(full?.estimatedDirectProfitUsd);
 if(a===null||b===null||empty.passengerCapacity!==full.passengerCapacity||!Number.isInteger(full.passengerCapacity)||full.passengerCapacity<=0)return 'Unavailable';
 if(a>=0)return '0% (direct estimate)';
 if(b<0)return 'Not profitable even at 100% (direct estimate)';
 if(b<=a)return 'Unavailable';
 return '≈ '+Math.ceil(100*(-a)/(b-a))+'% (direct estimate)';
}
function renderManagementPanels({doc,host,route,server,bookingPromise,current}){
 const makePanel=(kicker,heading)=>{
  const panel=text(doc,'section','','route-detail-section route-management-panel');
  panel.append(text(doc,'span',kicker,'panel-kicker'),text(doc,'h4',heading));host.append(panel);return panel;
 };
 const commercial=makePanel('COMMERCIAL PERFORMANCE','Ticket prices and sales');
 const fields=text(doc,'div','','route-detail-fact-grid');commercial.append(fields);
 const fares=route.operation?.fares||{},service=route.operation?.service||{};
 for(const [label,value] of [['Economy fare',fares.economy],['Premium Economy fare',fares.premium],['Business fare',fares.business],['First Class fare',fares.first]])fact(doc,fields,label,value===null||value===undefined?'Not set':dollars(value));
 fact(doc,fields,'Onboard service',capitalized(service.onboard));
 fact(doc,fields,'Baggage',capitalized(service.baggage));
 fact(doc,fields,'Cargo service',capitalized(service.cargo));
 const next=fact(doc,fields,'Next departure','Checking…'),capacity=fact(doc,fields,'Sold tickets / capacity','Checking…'),load=fact(doc,fields,'Occupancy','Checking…'),revenue=fact(doc,fields,'Reserved ticket revenue','Checking…');
 const breakEven=fact(doc,fields,'Break-even occupancy','Checking…'),competition=fact(doc,fields,'Active competing airlines / routes','Checking…');
 fact(doc,fields,'Paid marketing','Campaign data not connected');
 const actions=text(doc,'div','','dialog-action-row');
 const edit=text(doc,'button','Edit route','secondary');edit.type='button';edit.addEventListener('click',()=>doc.getElementById?.('operations-route-edit-from-details')?.click());
 const marketing=text(doc,'a','Manage marketing');marketing.href='#marketing-campaigns';marketing.setAttribute?.('data-view-link','marketing-campaigns');
 if(doc.getElementById?.('operations-route-edit-from-details'))actions.append(edit);actions.append(marketing);commercial.append(actions);
 hint(doc,commercial,'Reserved fares are not earned revenue. Break-even excludes crew, maintenance and ownership overhead. Competitors count verified active direct routes in the same direction.');
 const readiness=makePanel('AIRCRAFT OPERATIONS','Aircraft operational readiness');
 const rows=text(doc,'div','','route-detail-fact-grid');readiness.append(rows);
 fact(doc,rows,'Aircraft',aircraftLabel(route));
 const status=(label)=>fact(doc,rows,label,'Checking…');
 const availability=status('Aircraft in service'),location=status('Current verified aircraft position'),scheduled=status('Next departure in calendar'),conflicts=status('Overlapping movements / maintenance'),turnaround=status('Turnaround reservation'),maintenance=status('Mandatory maintenance today'),daily=status('Daily check'),weekly=status('Weekly check'),window=status('Maintenance for next flight'),rights=status('Current passenger licence scope');
 fact(doc,rows,'Airport slots',route.slotsReserved===true?'Reserved on active route':'Not verified');
 fact(doc,rows,'Runway / crew / dispatch clearance','Rechecked by operational engine at departure');
 const summary=hint(doc,readiness,'Checking available operational records. This overview does not authorize dispatch.');
 const airlineId=server.airline?.id,scheduler=server.scheduler,aircraftId=route.aircraftInventoryId||String(route.aircraftId||'').replace(/^owned:/,'');
 const req={airlineId,originAirportKey:route.from.key,destinationAirportKey:route.to.key};
 const safe=fn=>Promise.resolve().then(fn).catch(()=>null);
 const rightsPromise=server.connected&&airlineId&&typeof scheduler?.routeRightsStatus==='function'?safe(()=>scheduler.routeRightsStatus(req)).then(r=>verifiedRouteRights(r,req)):Promise.resolve(null);
 const calendarPromise=server.connected&&airlineId&&aircraftId&&typeof scheduler?.aircraftCalendar==='function'?safe(()=>scheduler.aircraftCalendar(airlineId)):Promise.resolve(null);
 const maintPromise=server.connected&&airlineId&&route.serverScheduleId&&typeof scheduler?.routeMaintenanceReadiness==='function'?safe(()=>scheduler.routeMaintenanceReadiness({airlineId,scheduleId:route.serverScheduleId})):Promise.resolve(null);
 void Promise.all([bookingPromise,rightsPromise,calendarPromise,maintPromise]).then(([book,scope,calendar,maint])=>{
  if(!current())return;
  const occurrence=nextCommercialOccurrence(book,route.serverScheduleId);
  next.textContent=occurrence?formatGameDate(occurrence.departureUtc)+' '+gameUtcTime(occurrence.departureUtc)+' UTC':'No verified open departure';
  capacity.textContent=occurrence?occurrence.bookedSeats+' / '+occurrence.capacity:'Unavailable';
  load.textContent=occurrence?(100*occurrence.bookedSeats/occurrence.capacity).toFixed(1)+'%':'Unavailable';
  revenue.textContent=occurrence?dollars(occurrence.reservedTicketRevenueUsd):'Unavailable';
  competition.textContent=scope&&Number.isInteger(scope.competingAirlines)&&Number.isInteger(scope.competingRoutes)?scope.competingAirlines+' / '+scope.competingRoutes:'Unavailable';
  const state=aircraftCalendarReadiness(calendar,aircraftId,route,occurrence);
  availability.textContent=state?.aircraft?.fleetStatus==='in_service'?'In service':'Not verified in service';
  location.textContent=state?.aircraft?.locationAirportKey?(state.aircraft.locationAirportCode||state.aircraft.locationAirportKey)+' · '+capitalized(state.aircraft.locationStatus):state?.aircraft?.locationStatus?capitalized(state.aircraft.locationStatus):'Unavailable';
  scheduled.textContent=state?.match?'Confirmed occurrence':'Not verified';
  conflicts.textContent=state?.conflicts?state.conflicts.length?state.conflicts.length+' conflict(s)':'None in current calendar':'Not evaluated';
  turnaround.textContent=state?.match&&Number.isInteger(state.match.turnaroundMinutes)?state.match.turnaroundMinutes+' min reserved':'Not verified';
  const maintVerified=maint?.status==='route_maintenance_readiness'&&maint.readOnly===true&&maint.flightActivated===false&&maint.scheduleId===route.serverScheduleId&&maint.aircraftInventoryId===aircraftId&&occurrence&&Date.parse(maint.departureUtc)===Date.parse(occurrence.departureUtc)&&Date.parse(maint.arrivalUtc)===Date.parse(occurrence.arrivalUtc);
  const today=maintVerified?maint.today:null,flightWindow=maintVerified?maint.flightWindow:null;
  const maintKnown=today?.readOnly===true&&today?.gameDatePrecisionOnly===true&&Array.isArray(today.checks)&&today.checks.length===6&&typeof today.gameMaintenanceGrounded==='boolean';
  maintenance.textContent=maintKnown?(today.gameMaintenanceGrounded?'Grounded · due check or service reservation':'No currently due checks'):'Unavailable';
  for(const [code,field] of [['daily',daily],['weekly',weekly]]){
   const check=maintKnown?today.checks.find(c=>c.checkCode===code):null;
   field.textContent=typeof check?.currentlyDue==='boolean'?(check.currentlyDue?'Due':'Not due')+(check.lastCompletedGameCheck?' · last '+formatGameDate(check.lastCompletedGameCheck):' · no paid completion recorded'):'Unavailable';
  }
  const windowKnown=flightWindow?.readOnly===true&&flightWindow.flightActivated===false&&flightWindow.dispatchApproved===false&&typeof flightWindow.flightWindowClear==='boolean'&&Array.isArray(flightWindow.blockers);
  window.textContent=windowKnown?(flightWindow.flightWindowClear?'No maintenance conflict found':flightWindow.blockers.map(x=>String(x).replaceAll('_',' ')).join(' · ')||'Blocked'):'Unavailable';
  rights.textContent=scope?(scope.passengerAllowed?'Verified licence scope':'Not currently granted · '+String(scope.passengerDecision||'').replaceAll('_',' ')):'Unavailable';
  const blocks=[];
  if(windowKnown&&flightWindow.flightWindowClear===false)blocks.push('next-flight maintenance');
  else if(maintKnown&&today.gameMaintenanceGrounded)blocks.push('current maintenance');
  if(state?.conflicts?.length)blocks.push('calendar conflict');
  if(scope?.passengerAllowed===false)blocks.push('licence scope');
  if(blocks.length){summary.textContent='Action required: '+blocks.join(', ')+'.';summary.className='hint route-balance-negative';}
  else summary.textContent='No blocker in the available checks is not a departure clearance. Future position, runway, crew and dispatch must still be verified.';
  if(typeof scheduler?.routeForecast!=='function'||!airlineId||!aircraftId||!server.connected){breakEven.textContent='Unavailable';return;}
  const parking=Number.isInteger(route.operation?.turnaroundMinutes)?Math.max(0,Math.min(10080,route.operation.turnaroundMinutes)):60;
  const forecast=percent=>{const p=routeForecastRequest(route,airlineId,percent,parking);return safe(()=>scheduler.routeForecast(p)).then(q=>validRouteForecast(q,p)?q:null);};
  void Promise.all([forecast(0),forecast(100)]).then(([empty,full])=>{if(current())breakEven.textContent=estimateBreakEvenLoad(empty,full);});
 });
}
export function createSection9RouteDetails({doc,host,getRoutes,getServer}={}){
 if(!doc||!host)return Object.freeze({open:async()=>{},index:()=>null,refresh:async()=>{}});
 let selectedIndex=null,serial=0;
 async function open(index){
  const routes=getRoutes?.()||[];
  const route=routes[index];
  const server=getServer?.()||{};
  const mySerial=++serial;
  selectedIndex=index;
  host.replaceChildren();
  if(!route?.from?.key||!route?.to?.key){
   hint(doc,host,'Route not found in the current session.');return;
  }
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
  const originField=fact(doc,overview,'Origin','');
  const destinationField=fact(doc,overview,'Destination','');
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
  if(!route.operationallyVerified&&route.referenceArrivalUtc){
   const arrivedAt=Date.parse(route.referenceArrivalUtc);
   fact(doc,schedInfo,'Estimated arrival (provisional)',
    Number.isFinite(arrivedAt)?
     formatGameDate(new Date(arrivedAt).toISOString())+' '+gameUtcTime(new Date(arrivedAt).toISOString())+' UTC':'—');
   if(!route.operationallyVerified)
    hint(doc,schedInfo,'This arrival is a planning estimate, not an approved flight time or reserved airport slot.');
  }else if(!route.operationallyVerified&&firstEstimate){
   fact(doc,schedInfo,'Estimated flight time',
    estimate.durationMinutes+' minutes · game model');
   fact(doc,schedInfo,'Estimated arrival',
    firstEstimate.arrivalClock+' UTC'+shift(firstEstimate.arrivalDayOffset));
   fact(doc,schedInfo,'Ready after turnaround (estimate)',
    firstEstimate.availableClock+' UTC'+shift(firstEstimate.availableDayOffset));
   hint(doc,schedInfo,'These are planning estimates, not approved flight times or airport slots.');
  }else if(!route.operationallyVerified){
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
  const bookingPromise=route.operationallyVerified&&route.serverScheduleId&&server.connected&&server.airline?.id&&typeof server.scheduler?.operationalBookings==='function'?Promise.resolve().then(()=>server.scheduler.operationalBookings({airlineId:server.airline.id,scheduleId:route.serverScheduleId})).catch(()=>null):Promise.resolve(null);
  if(route.operationallyVerified&&route.serverScheduleId&&server.connected&&server.airline?.id&&typeof server.scheduler?.operationalBookings==='function'){
   bookingStatus.textContent='Loading upcoming flights and reservations...';
   void (async()=>{try{
    const reply=await bookingPromise;
    if(mySerial!==serial)return;
    if(reply?.status!=='operating_booking_window'||reply.scheduleId!==route.serverScheduleId||!Array.isArray(reply.occurrences))throw Error('Invalid bookings');
    bookingStatus.textContent=reply.occurrences.length?'Next seven days - live passenger reservations':'No upcoming bookable departures in the next seven days.';
    const occurrences=reply.occurrences,colors=new Map();let page=0;
    const parkingMinutes=Number.isInteger(route.operation?.turnaroundMinutes)?Math.max(0,Math.min(10080,route.operation.turnaroundMinutes)):60;
    const quotes=new Map();
    const quote=percent=>{
     if(!quotes.has(percent)){
      const req=routeForecastRequest(route,server.airline.id,percent,parkingMinutes);
      quotes.set(percent,Promise.resolve().then(()=>server.scheduler.routeForecast(req)).then(q=>validRouteForecast(q,req)?q:null).catch(()=>null));
     }
     return quotes.get(percent);
    };
    function drawBookings(){
     bookingRows.replaceChildren();
     if(!occurrences.length)return;
     const visible=occurrences.slice(page*10,page*10+10);
     const rows=visible.map(item=>[
      formatGameDate(item.flightDate),route.flightNumber||'—',gameUtcTime(item.departureUtc),gameUtcTime(item.arrivalUtc),
      aircraftLabel(route),{value:item.bookedSeats+' / '+item.capacity,cls:colors.get(item)||''},
      item.capacity>0?(100*item.bookedSeats/item.capacity).toFixed(1)+'%':'—',
      typeof item.reservedTicketRevenueUsd==='number'||typeof item.reservedTicketRevenueUsd==='string'?'$'+Number(item.reservedTicketRevenueUsd).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—',
      capitalized(item.bookingStatus)
     ]);
     bookingRows.append(routeDataTable(doc,['Date','Flight','Departure (UTC)','Arrival (UTC)','Aircraft','Passengers','Load','Reserved fares','Status'],rows));
     if(occurrences.length>10){
      const nav=text(doc,'div','','airport-office-pagination');
      const prev=text(doc,'button','Previous','secondary'),next=text(doc,'button','Next','secondary');
      prev.type=next.type='button';prev.disabled=page===0;next.disabled=(page+1)*10>=occurrences.length;
      prev.addEventListener('click',()=>{if(page>0){page--;drawBookings();}});
      next.addEventListener('click',()=>{if((page+1)*10<occurrences.length){page++;drawBookings();}});
      nav.append(prev,text(doc,'span',(page*10+1)+'–'+Math.min((page+1)*10,occurrences.length)+' of '+occurrences.length),next);bookingRows.append(nav);
     }
     hint(doc,bookingRows,'Passenger color compares reserved fares with estimated direct operating costs: red = loss, orange = break-even or uncertain near break-even, green = positive direct margin. Unavailable estimates remain uncolored. Excludes crew, maintenance and ownership overhead.');
     if(typeof server.scheduler?.routeForecast==='function')for(const item of visible){
      if(colors.has(item)||!Number.isInteger(item.bookedSeats)||!Number.isInteger(item.capacity)||item.capacity<=0||item.bookedSeats<0||item.bookedSeats>item.capacity)continue;
      colors.set(item,'');
      const pct=100*item.bookedSeats/item.capacity;
      void Promise.all([...new Set([Math.floor(pct),Math.ceil(pct)])].map(quote)).then(results=>{
       if(mySerial!==serial||results.some(q=>!q||q.passengerCapacity!==item.capacity))return;
       colors.set(item,bookingProfitClass(item.reservedTicketRevenueUsd,results.map(q=>q.directOperatingCostUsd)));drawBookings();
      });
     }
    }
    drawBookings();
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
      formatGameDate(data.gameDate)+' through '+
      formatGameDate(data.lastGameDate)+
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
      row.append(text(doc,'strong',formatGameDate(d.flightLocalDate)),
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

  // Route economics and actual results are independent sections; last seven settled flights remain ledger-backed.
  const financeHost=doc.createElement('div');
  financeHost.className='section9-route-finances route-finance-sections';
  host.append(financeHost);
  const financePanel=createSection9RouteFinancePanel({
   doc,host:financeHost,getServer
  });
  void financePanel.open(route,server.airline?.id);
  renderManagementPanels({doc,host,route,server,bookingPromise,current:()=>mySerial===serial});
  const marketPanel=doc.createElement('section');marketPanel.className='route-detail-section route-connection-section';
  marketPanel.append(text(doc,'span','CONNECTING FLIGHTS','panel-kicker'),text(doc,'h4','Demand and connecting flights'));
  hint(doc,marketPanel,'Potential passenger connections for the next seven days. Same airline and approved interline partners only; maximum transfer 8 hours.');
  const results=doc.createElement('div');marketPanel.append(results);host.append(marketPanel);
  const state=hint(doc,results,'Loading scheduled connections…');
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
   }catch{/* Airport map and labels retain their existing verified route data. */}
  }
  if(mySerial!==serial)return;
  if(!route.operationallyVerified||!route.serverScheduleId||!server.airline?.id||typeof server.scheduler?.routeConnections!=='function'){
   state.textContent=route.operationallyVerified?'Scheduled connection service unavailable.':'Connections become available after the route is operationally verified.';return;
  }
  try{
   const reply=await server.scheduler.routeConnections({airlineId:server.airline.id,scheduleId:route.serverScheduleId});
   if(mySerial!==serial)return;
   if(reply?.status!=='verified_route_connections'||reply.readOnly!==true||reply.scheduleId!==route.serverScheduleId||reply.maximumMinutes!==480||reply.windowDays!==7||!Number.isInteger(reply.targetCount)||!Array.isArray(reply.connections))throw Error('Invalid connection data');
   state.textContent=reply.targetCount?'Potential transfers, not confirmed connecting passenger bookings.':'No verified departures for this route in the next seven days.';
   const stamp=v=>Number.isFinite(Date.parse(v))?formatGameDate(v)+' '+gameUtcTime(v):'—';
   const duration=n=>Math.floor(n/60)+'h '+String(n%60).padStart(2,'0')+'m';
   for(const [direction,airport,min] of [['inbound',route.from,reply.inboundMinimumMinutes],['outbound',route.to,reply.outboundMinimumMinutes]]){
    const section=text(doc,'div','','route-connection-direction');results.append(section);
    section.append(text(doc,'h4',(direction==='inbound'?'Origin – inbound connections: ':'Destination – outbound connections: ')+airportLabel(airport)));
    const note=hint(doc,section,Number.isInteger(min)?'Transfer time: '+min+' minutes to 8 hours.':'Airport minimum transfer time unavailable.');
    if(!Number.isInteger(min))continue;
    const matches=reply.connections.filter(c=>c.direction===direction&&Number.isInteger(c.transferMinutes)&&c.transferMinutes>=min&&c.transferMinutes<=480);
    if(!matches.length){hint(doc,section,'No matching verified flights in the available schedule window.');continue;}
    const tableHost=text(doc,'div','','route-connection-table');section.append(tableHost);
    let page=0;
    function draw(){
     tableHost.replaceChildren();
     const rows=matches.slice(page*10,page*10+10).map(c=>[
      c.flightNumber||'—',(c.airlineName||'—')+(c.ownAirline===true?' (Own)':' (Interline)'),
      (c.originCode||'—')+' → '+(c.destinationCode||'—'),
      stamp(c.departureUtc),stamp(c.arrivalUtc),
      stamp(direction==='inbound'?c.targetDepartureUtc:c.targetArrivalUtc),duration(c.transferMinutes)
     ]);
     tableHost.append(routeDataTable(doc,['Flight','Airline','Route','Departure (UTC)','Arrival (UTC)',direction==='inbound'?'Our departure (UTC)':'Our arrival (UTC)','Transfer'],rows));
     if(matches.length>10){
      const nav=text(doc,'div','','airport-office-pagination'),prev=text(doc,'button','Previous','secondary'),next=text(doc,'button','Next','secondary');
      prev.type=next.type='button';prev.disabled=page===0;next.disabled=(page+1)*10>=matches.length;
      prev.addEventListener('click',()=>{if(page>0){page--;draw();}});next.addEventListener('click',()=>{if((page+1)*10<matches.length){page++;draw();}});
      nav.append(prev,text(doc,'span',(page*10+1)+'–'+Math.min((page+1)*10,matches.length)+' of '+matches.length),next);tableHost.append(nav);
     }
    }
    draw();
   }
   hint(doc,results,'Only available verified passenger-flight occurrences are shown. Return-to-origin itineraries are excluded; the connection list does not allocate or guarantee additional passengers.');
  }catch{if(mySerial===serial)state.textContent='Scheduled connection data unavailable. No estimated connections are displayed.';}
 }
 return Object.freeze({open,index:()=>selectedIndex,
  refresh:()=>selectedIndex===null?Promise.resolve():open(selectedIndex)});
}
