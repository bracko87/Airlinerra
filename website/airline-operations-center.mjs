import {formatPlayerDate} from './player-app-model.mjs';
/** Account-local airline operations planning.
 * No hiring, flight, price, hub or route mutation calls. Only authenticated
 * World 1 reads for approved airport lookup; player workplans live in Supabase.
 */
import {createAirportOffice} from './airline-airports-office.mjs';
import {createSection9RouteDetails} from './section9-route-details.mjs';
import {createSection9PartnerConsole} from './section9-partner-console.mjs';
import {ownerPlanningEstimate,planningClockEstimate} from './route-planning-times.mjs';
export const STAFF_DEPARTMENTS=Object.freeze({
 'Board and Executive':[
  ['Chairperson','Oversight and governance'],['Chief Executive Officer','Overall airline leadership'],
  ['Chief Operating Officer','Daily operating strategy'],['Chief Financial Officer','Budget and accounting'],
  ['Chief Commercial Officer','Pricing and sales strategy'],['Chief Technical Officer','Engineering strategy'],
  ['Chief People Officer','HR and employment'],['Chief Information Officer','IT and systems']],
 'Flight Operations':[
  ['Director of Flight Operations','Flight operations leadership'],
  ['Chief Pilot','Flight crew supervision'],['Captain','Aircraft command'],
  ['First Officer','Flight crew'],['Flight Dispatcher','Flight release and planning'],
  ['Crew Scheduler','Rosters and duty limits']],
 'Cabin Services':[
  ['Head of Cabin Crew','Cabin services leadership'],
  ['Purser / Cabin Manager','Cabin supervision'],['Flight Attendant','Passenger safety and service'],
  ['Catering Coordinator','Catering planning']],
 'Maintenance and Engineering':[
  ['Maintenance Director','Aircraft airworthiness'],
  ['Licensed Aircraft Engineer','Aircraft servicing'],
  ['Maintenance Planner','Maintenance schedule'],
  ['Aircraft Technician','Line and hangar maintenance']],
 'Ground and Hub Operations':[
  ['Station Manager','Local station coordination'],['Ground Operations Manager','Ground staff oversight'],
  ['Ramp Agent','Aircraft turnaround'],['Baggage Handler','Baggage logistics'],
  ['Passenger Services Agent','Check-in and boarding'],
  ['Load Controller','Weight and balance']],
 'Commercial and Support':[
  ['Revenue Manager','Fare and yield strategy'],['Route Analyst','Network planning'],
  ['Sales and Marketing Specialist','Promotion and sales'],
  ['Customer Support Agent','Customer inquiries'],
  ['Finance and Payroll Officer','Accounting and payroll'],
  ['HR Specialist','Recruitment and training'],
  ['IT Systems Administrator','Digital operations'],
  ['Safety and Compliance Officer','Operational compliance'],
  ['Security Officer','Airport and company security']]
});
export function payrollEstimate(rows){
 if(!Array.isArray(rows))return null;
 let people=0,total=0;
 for(const row of rows){
  const count=Number(row?.count),salary=Number(row?.salary);
  if(!Number.isSafeInteger(count)||count<0||count>10000||!Number.isFinite(salary)||salary<0||salary>1000000)return null;
  people+=count;total+=count*salary;
 }
 return Number.isSafeInteger(people)&&Number.isSafeInteger(total)?{people,monthly:total,yearly:total*12}:null;
}
export function ticketRevenueEstimate({flights,seats,occupancy,price,cost}={}){
 const n=[flights,seats,occupancy,price,cost].map(Number);
 if(n.some(x=>!Number.isFinite(x))||n[0]<0||n[0]>70||!Number.isInteger(n[0])||
  n[1]<0||n[1]>1000||!Number.isInteger(n[1])||n[2]<0||n[2]>100||
  n[3]<0||n[3]>100000||n[4]<0||n[4]>10000000)return null;
 const passengers=Math.round(n[0]*n[1]*n[2]/100);
 const revenue=passengers*n[3],costs=n[0]*n[4];
 return Object.freeze({passengers,revenue,costs,net:revenue-costs});
}
const money=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0}).format(n);
const escText=(t)=>String(t||'');
export const ROUTES_PER_PAGE=20;
export function routeDirectoryPage(routes,page=1){
 const pageCount=Math.max(1,Math.ceil(routes.length/ROUTES_PER_PAGE));
 const current=Math.min(pageCount,Math.max(1,Number.isInteger(page)?page:1));
 const start=(current-1)*ROUTES_PER_PAGE;
 return {current,pageCount,total:routes.length,start,rows:routes.slice(start,start+ROUTES_PER_PAGE)};
}
// Display market city separately from the physical airport municipality.
const SERVED_CITY_GROUPS=Object.freeze({
 'Zagreb':'LDZA ZAG','Belgrade':'LYBE BEG','Paris':'LFPG LFPO LFOB LFPB CDG ORY BVA LBG',
 'London':'EGLL EGKK EGSS EGGW EGLC EGMC LHR LGW STN LTN LCY SEN',
 'Milan':'LIMC LIML LIME MXP LIN BGY','Rome':'LIRF LIRA FCO CIA',
 'Brussels':'EBBR EBCI BRU CRL','Frankfurt':'EDDF EDFH FRA HHN',
 'Düsseldorf':'EDDL EDLV DUS NRN','Munich':'EDDM MUC','Berlin':'EDDB BER',
 'Hamburg':'EDDH HAM','Stockholm':'ESSA ESSB ESKN ARN BMA NYO',
 'Oslo':'ENGM ENTO OSL TRF','Copenhagen':'EKCH CPH','Amsterdam':'EHAM AMS',
 'Vienna':'LOWW VIE','Athens':'LGAV ATH','Istanbul':'LTFM LTFJ LTBA IST SAW ISL',
 'Barcelona':'LEBL BCN','Madrid':'LEMD MAD','Lisbon':'LPPT LIS','Porto':'LPPR OPO',
 'Warsaw':'EPWA EPMO WAW WMI','Krakow':'EPKK KRK','Prague':'LKPR PRG','Budapest':'LHBP BUD',
 'Bucharest':'LROP LRBS OTP BBU','Sofia':'LBSF SOF','Ljubljana':'LJLJ LJU',
 'Sarajevo':'LQSA SJJ','Skopje':'LWSK SKP','Tirana':'LATI TIA','Dublin':'EIDW DUB',
 'New York':'KJFK KLGA KEWR JFK LGA EWR','Washington':'KIAD KDCA IAD DCA',
 'Chicago':'KORD KMDW ORD MDW','Los Angeles':'KLAX KBUR LAX BUR',
 'San Francisco':'KSFO SFO','Dallas':'KDFW KDAL DFW DAL','Houston':'KIAH KHOU IAH HOU',
 'Boston':'KBOS BOS','Seattle':'KSEA SEA','Toronto':'CYYZ CYTZ YYZ YTZ',
 'Montreal':'CYUL YUL','Vancouver':'CYVR YVR','Tokyo':'RJTT RJAA HND NRT',
 'Osaka':'RJBB RJOO KIX ITM','Seoul':'RKSI RKSS ICN GMP','Beijing':'ZBAA ZBAD PEK PKX',
 'Shanghai':'ZSPD ZSSS PVG SHA','Bangkok':'VTBS VTBD BKK DMK','Singapore':'WSSS SIN',
 'Hong Kong':'VHHH HKG','Kuala Lumpur':'WMKK WMSA KUL SZB','Manila':'RPLL MNL',
 'Jakarta':'WIII WIHH CGK HLP','Delhi':'VIDP DEL','Mumbai':'VABB BOM',
 'Dubai':'OMDB OMDW DXB DWC','Doha':'OTHH DOH','Abu Dhabi':'OMAA AUH',
 'Sydney':'YSSY SYD','Melbourne':'YMML YMAV MEL AVV','Auckland':'NZAA AKL',
 'Buenos Aires':'SAEZ SABE EZE AEP','São Paulo':'SBGR SBSP GRU CGH',
 'Rio de Janeiro':'SBGL SBRJ GIG SDU','Johannesburg':'FAOR FALA JNB HLA',
 'Cairo':'HECA CAI','Nairobi':'HKJK HKNW NBO WIL'
});
const SERVED_CITY_BY_CODE=new Map(Object.entries(SERVED_CITY_GROUPS).flatMap(([city,codes])=>codes.split(' ').map(code=>[code,city])));
export function routeDirectoryAirport(airport={},profile={}){
 const codes=[profile.icao,airport.icao,profile.code,airport.code];
 const icao=codes.find(x=>typeof x==='string'&&/^[A-Z]{4}$/.test(x));
 const code=icao||codes.find(x=>typeof x==='string'&&/^[A-Z0-9]{2,7}$/.test(x));
 const marketCity=codes.map(x=>SERVED_CITY_BY_CODE.get(x)).find(Boolean);
 const city=String(profile.servedCity||airport.servedCity||marketCity||profile.municipality||airport.municipality||'').trim();
 return city?(code?city+' ('+code+')':city):code||'—';
}
export const routeDirectoryAircraft=route=>route.aircraftRegistration||String(route.aircraftLabel||'Not assigned').replace(/\s+·\s+[A-Z0-9]+(?:[-_][A-Z0-9]+)+$/,'');
const card=(title,body,kicker='OPERATIONS PLANNING')=>'<article class="panel workspace-panel"><span class="panel-kicker">'+kicker+'</span><h2>'+title+'</h2>'+body+'</article>';
export function createOperationsCenter({doc,identity,session,goTo,getAirlineLogoUrl}={}){
 if(!doc||!identity||typeof identity!=='string'||!/^[\w-]{3,128}$/.test(identity))throw Error('Verified account required');
 const key='airlinerra.local.workplan.v1.'+identity;
 const $=id=>doc.getElementById(id);
 let server={connected:false,reader:null,scheduler:null,countries:[],airline:null};
 const root={
  'route-list':$('workspace-route-list'),
  'interline':$('workspace-interline'),
  'route-details':$('workspace-route-details'),
  'hubs':$('workspace-hubs'),
  'tickets':$('workspace-tickets'),
  'staff':$('workspace-staff')
 };
 if(root['route-list'])root['route-list'].innerHTML=card('My routes',
  '<p class="hint">Only accepted operational routes are listed here. Unsubmitted and unapproved plans are kept separately in Route planning.</p>'+
  '<p id="operations-routes-feedback" class="route-cancel-result" role="status" aria-live="polite"></p>'+
  '<div id="operations-route-list" class="operations-route-table"></div>'+
  '<div id="operations-route-pages" class="airport-office-pagination" aria-label="My routes pages" hidden></div>'+
  '<div class="workspace-actions"><button type="button" class="secondary" data-ops-page="routes">Create a route</button></div>',
  'ROUTE DIRECTORY');
 if(root.interline)root.interline.innerHTML=card('Airline partnerships',
  '<div id="operations-partner-console" class="operations-partner-console"></div>','INTERLINE COOPERATION');
 if(root['route-details'])root['route-details'].innerHTML=card('Route Details',
  '<div class="profile-back-link"><button type="button" class="route-text-action" data-ops-page="route-list">Back to My routes</button></div>'+
  '<div id="operations-route-detail" class="operations-route-detail-content"></div>'+
  '<dialog id="operations-route-cancel-confirm" class="route-cancel-confirm" aria-labelledby="operations-route-cancel-title">'+
   '<h4 id="operations-route-cancel-title">Cancel this route?</h4>'+
   '<p id="operations-route-cancel-info" role="status" aria-live="polite"></p>'+
   '<div id="operations-route-cancel-options" hidden>'+
    '<label class="workspace-label" for="operations-route-cancel-mode">Cancellation type</label>'+
    '<select id="operations-route-cancel-mode"><option value="notice">Close entire route after 7 days</option><option value="notice3">Close entire route after 3 days</option><option value="tomorrow">Close entire route after 1 day</option><option value="immediate">Close entire route immediately</option><option value="today">Cancel today’s flight only</option><option value="flight">Cancel a specific flight</option></select>'+
    '<label id="operations-route-cancel-flight-label" class="workspace-label" for="operations-route-cancel-flight" hidden>Departure to cancel (UTC, game time)</label>'+
    '<select id="operations-route-cancel-flight" hidden><option value="">Select a departure</option></select>'+
    '<button type="button" class="secondary" id="operations-route-cancel-preview">Step 2 — Review cancellation impact</button>'+
    '<div class="hint" id="operations-route-cancel-quote" role="status" aria-live="polite"></div>'+
   '</div>'+
   '<div class="workspace-actions">'+
    '<button type="button" class="secondary" id="operations-route-cancel-dismiss">Keep route</button>'+
    '<button type="button" class="primary route-danger-button" id="operations-route-cancel-confirm-button">Confirm cancellation</button></div>'+
  '</dialog>'+
  '<p id="operations-route-detail-save-status" class="hint" role="status"></p>'+
  '<div class="workspace-actions profile-action-footer">'+
  '<button type="button" class="secondary profile-action-button" id="operations-route-edit-from-details">Edit route</button>'+
  '<button type="button" class="secondary profile-action-button route-danger-button" id="operations-route-cancel-open">Cancel route</button>'+
  '<button type="button" class="primary profile-action-button" id="operations-route-publish-plan" hidden>Save to airline database</button></div>',
  'ROUTE INFORMATION');
 if(root.tickets)root.tickets.innerHTML=card('Ticket prices and fare analysis',
  '<p class="hint">Enter your own fare, seat capacity, expected load factor and per-flight costs. All output is a planning scenario, not a passenger-demand forecast or a live ticket price.</p>'+
  '<div class="workspace-money-grid">'+
   '<div><label class="workspace-label" for="ops-price-class">Cabin class</label><select id="ops-price-class"><option value="economy">Economy</option><option value="premium">Premium Economy</option><option value="business">Business</option><option value="first">First Class</option></select></div>'+
   '<div><label class="workspace-label" for="ops-price-seat">Seats per flight</label><input id="ops-price-seat" type="number" min="0" max="1000" step="1" value="0"></div>'+
   '<div><label class="workspace-label" for="ops-price-fare">Ticket price (USD)</label><input id="ops-price-fare" type="number" min="0" max="100000" value="0"></div>'+
   '<div><label class="workspace-label" for="ops-price-load">Assumed load factor (%)</label><input id="ops-price-load" type="number" min="0" max="100" value="0"></div>'+
   '<div><label class="workspace-label" for="ops-price-flights">Departures per week</label><input id="ops-price-flights" type="number" min="0" max="70" step="1" value="0"></div>'+
   '<div><label class="workspace-label" for="ops-price-cost">Operating cost per departure (USD)</label><input id="ops-price-cost" type="number" min="0" max="10000000" value="0"></div>'+
  '</div><div class="workspace-actions"><button id="ops-price-calc" type="button" class="primary">Calculate fare scenario</button>'+
  '<button id="ops-price-save" type="button" class="secondary">Save fare draft</button></div>'+
  '<p id="ops-price-feedback" role="status" class="hint"></p><div id="ops-price-results" class="workspace-detail"></div>',
  'FARE STRATEGY')+
  card('Pricing analysis',
  '<div class="workspace-task-list">'+
  '<div><strong>Fare classes</strong><span>Economy, Premium Economy, Business and First Class</span></div>'+
  '<div><strong>Revenue management</strong><span>Price adjustments, load factor and yield comparisons</span></div>'+
  '<div><strong>Competitor analysis</strong><span>Live competitor prices and real demand are not connected</span></div>'+
  '<div><strong>Sales channels</strong><span>Distribution, ancillaries and baggage fees will need transaction support</span></div></div>',
  'COMMERCIAL PLANNING');
 if(root.staff)root.staff.innerHTML=card('Personnel and organizational structure',
  '<p class="hint">Plan staffing across airline departments. Set positions, headcount and gross monthly salary in USD for budgeting. A zero here means no planned headcount, not a live employment count.</p>'+
  '<div class="workspace-kpis"><div><span>Real employees</span><strong>Not connected</strong></div>'+
  '<div><span>Planned positions filled</span><strong id="ops-staff-people">0</strong></div>'+
  '<div><span>Estimated monthly payroll</span><strong id="ops-staff-monthly">$0</strong></div>'+
  '<div><span>Estimated annual payroll</span><strong id="ops-staff-annual">$0</strong></div></div>'+
  '<div id="ops-staff-roles"></div>'+
  '<div class="workspace-actions"><button class="primary" id="ops-staff-save" type="button">Save staffing plan</button>'+
  '<button class="secondary" id="ops-staff-reset" type="button">Clear staffing plan</button></div>'+
  '<p id="ops-staff-feedback" class="hint" role="status"></p>'+
  '<p class="hint">Budget estimates only. No employees are hired, no salaries charged, and no staff market orders are placed.</p>',
  'STAFF AND SALARIES');
 let state={},playerStore=null;
 let cancelSelection=null,cancelBusy=false,cancelQuote=null,cancelRequestId=null,cancelTarget=null;
 const cancelOptions=$('operations-route-cancel-options'),cancelMode=$('operations-route-cancel-mode'),cancelFlight=$('operations-route-cancel-flight'),cancelFlightLabel=$('operations-route-cancel-flight-label');
 const cancelPreview=$('operations-route-cancel-preview'),cancelConfirm=$('operations-route-cancel-confirm-button');
 const invalidateCancellation=()=>{cancelQuote=null;cancelRequestId=null;if(cancelConfirm)cancelConfirm.disabled=true;const el=$('operations-route-cancel-quote');if(el)el.textContent='Click Review cancellation impact above to calculate the consequences and enable confirmation.';};
 cancelMode?.addEventListener('change',()=>{invalidateCancellation();const single=['today','flight'].includes(cancelMode.value);cancelFlight.hidden=!single;cancelFlightLabel.hidden=!single;cancelFlight.replaceChildren(new Option('Select a departure',''));});
 cancelFlight?.addEventListener('change',invalidateCancellation);
 const closeRouteCancellation=()=>{const dialog=$('operations-route-cancel-confirm');if(dialog?.open)dialog.close();cancelSelection=null;cancelQuote=null;cancelRequestId=null;cancelTarget=null;};
 const cancellationDialog=$('operations-route-cancel-confirm');
 if(cancellationDialog)$('player-main')?.append(cancellationDialog);
 cancellationDialog?.addEventListener('cancel',e=>{if(cancelBusy)e.preventDefault();});
 cancellationDialog?.addEventListener('close',()=>{cancelSelection=null;cancelTarget=null;});
 let remotePlans=[],remotePlanTicket=0,loadedPlanAirline=null,loadedPlanScheduler=null;
 const persist=async(...fields)=>{
  if(!playerStore?.ready('workplan'))return false;
  const patch=Object.fromEntries(fields.map(field=>[field,state[field]??null]));
  try{state=await playerStore.update('workplan',patch);return true}catch{return false}
 };
 const localRoutes=()=>Array.isArray(state.routes)&&state.routes.length?state.routes:
  state.route?[state.route]:[];
 const allRoutes=()=>{
  const remoteNumbers=new Set(remotePlans.map(x=>x.flightNumber));
  return [...remotePlans,...localRoutes().filter(x=>!remoteNumbers.has(x?.flightNumber))];
 };
 const normalizePlan=plan=>plan&&typeof plan.planId==='string'&&
  /^[A-Z0-9]{2}[0-9]{1,4}$/.test(plan.flightNumber||'')&&
  typeof plan.from?.key==='string'&&typeof plan.to?.key==='string'&&
  plan.from.key!==plan.to.key&&Array.isArray(plan.schedule)?{
   ...plan,...ownerPlanningEstimate(plan,state.routes),serverPlanningId:plan.planId,
   status:'planning',storage:'server-planning',
   operationallyVerified:plan.serverScheduleStatus==='active'&&
    plan.serverScheduleOperationallyVerified===true&&
    typeof plan.serverScheduleId==='string'&&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(plan.serverScheduleId),
   serverScheduleId:typeof plan.serverScheduleId==='string'&&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(plan.serverScheduleId)?
     plan.serverScheduleId:null,
   slotsReserved:plan.serverScheduleStatus==='active'&&plan.serverScheduleOperationallyVerified===true,
   flights:plan.schedule.length,aircraftId:'owned:'+plan.aircraftInventoryId
  }:null;
 async function loadRemotePlans(){
  const airlineId=server.airline?.id,scheduler=server.scheduler;
  const ticket=++remotePlanTicket;
  if(!server.connected||!airlineId||typeof scheduler?.list!=='function'){
   remotePlans=[];
   renderRoutes();return;
  }
  try{
   const reply=await scheduler.list(airlineId);
   if(ticket!==remotePlanTicket)return;
   if(!Array.isArray(reply?.plans))throw Error('Plan list unavailable');
   remotePlans=reply.plans.map(normalizePlan).filter(Boolean);
   renderRoutes();if(pendingRouteFlight&&!doc.querySelector('[data-player-view="route-details"]')?.hidden)restoreRouteDetails(pendingRouteFlight);
  }catch{
   if(ticket!==remotePlanTicket)return;
   remotePlans=[];
   renderRoutes();
   message('operations-routes-feedback',
    'Accepted routes could not be verified. Refresh when connected. Saved drafts remain in Route planning.');
  }
 }
 const message=(id,text)=>{if($(id))$(id).textContent=text};
 const partners=createSection9PartnerConsole({
  doc,host:$('operations-partner-console'),getServer:()=>server
 });
 const details=createSection9RouteDetails({
  doc,host:$('operations-route-detail'),getServer:()=>server,
  getRoutes:()=>allRoutes()
 });
 let pendingRouteFlight=null;
 function restoreRouteDetails(flightNumber){
  if(!/^[A-Z0-9]{2}[0-9]{1,4}$/.test(flightNumber||''))return;
  pendingRouteFlight=flightNumber;
  const index=allRoutes().findIndex(r=>r.flightNumber===flightNumber);
  if(index<0)return;
  pendingRouteFlight=null;
  void details.open(index);
  const plan=allRoutes()[index],saveButton=$('operations-route-publish-plan');
  if(saveButton){saveButton.hidden=Boolean(plan?.serverPlanningId||plan?.serverScheduleId)||typeof server.scheduler?.planSave!=='function';saveButton.disabled=false;}
  message('operations-route-detail-save-status','');
  closeRouteCancellation();
 }
 let routePage=1;
 const airportDirectoryProfiles=new Map();
 function directoryAirportProfile(airport){
  if(!airport?.key||!server.connected||typeof server.reader?.airportProfile!=='function')return Promise.resolve({});
  if(airport.icao&&airport.municipality)return Promise.resolve(airport);
  const key=airport.key;
  if(!airportDirectoryProfiles.has(key)){
   const pending=Promise.resolve().then(()=>server.reader.airportProfile(key)).then(reply=>{
    if(reply?.airport?.key!==key)throw Error('Airport profile mismatch');
    return reply.airport;
   }).catch(()=>{airportDirectoryProfiles.delete(key);return {};});
   airportDirectoryProfiles.set(key,pending);
  }
  return airportDirectoryProfiles.get(key);
 }
 function renderRoutes(){
  const root=$('operations-route-list');if(!root)return;
  root.replaceChildren();
  const all=allRoutes();
  const candidates=all.map((route,index)=>({route,index})).filter(({route})=>route.operationallyVerified===true&&route.serverScheduleStatus==='active'&&!!route.serverScheduleId);
  const drafts=$('operations-planning-drafts');
  if(drafts){drafts.replaceChildren();for(const [index,route] of all.entries()){if(route.serverScheduleStatus==='cancelled'||route.operationallyVerified===true||route.serverScheduleId&&route.serverScheduleStatus==='active')continue;const row=doc.createElement('div');row.className='workspace-actions';const label=doc.createElement('span');label.textContent=String(route.flightNumber||'Draft')+' · '+String(route.from?.name||route.from?.key||'—')+' → '+String(route.to?.name||route.to?.key||'—');const open=doc.createElement('button');open.type='button';open.className='secondary';open.dataset.opsRouteEdit=String(index);open.textContent='Review draft';row.append(label,open);drafts.append(row);}if(!drafts.childElementCount)drafts.textContent='No saved planning drafts.';}
  const pages=$('operations-route-pages'),page=routeDirectoryPage(candidates,routePage);
  routePage=page.current;
  if(pages){
   pages.replaceChildren();pages.hidden=page.pageCount<=1;
   if(page.pageCount>1){
    const button=(label,direction,disabled)=>{const b=doc.createElement('button');b.type='button';b.className='secondary';b.textContent=label;b.dataset.opsRoutePage=String(direction);b.disabled=disabled;return b;};
    const summary=doc.createElement('span');summary.textContent=(page.start+1)+'–'+(page.start+page.rows.length)+' of '+page.total+' routes · Page '+page.current+' / '+page.pageCount;
    pages.append(button('Previous',-1,page.current===1),summary,button('Next',1,page.current===page.pageCount));
   }
  }
  if(!candidates.length){
   const p=doc.createElement('p');p.className='hint';
   p.textContent='No accepted operational routes. Use Create a route to start an operational route.';
   root.append(p);return;
  }
  const grid=doc.createElement('div');grid.className='operations-route-directory';
  const headings=['Flight','City to city','Departure (local)','Arrival (local)','Aircraft','Weekly days','Status','More'];
  const head=doc.createElement('div');head.className='operations-route-directory-row is-heading';
  for(const label of headings){
   const col=doc.createElement('span');col.textContent=label;head.append(col);
  }
  grid.append(head);
  const days=['Mo','Tu','We','Th','Fr','Sa','Su'];
  for(const {index,route} of page.rows){
   if(!route?.from||!route?.to)continue;
   const row=doc.createElement('div');row.className='operations-route-directory-row';
   const add=text=>{
    const cell=doc.createElement('span');
    cell.textContent=String(text??'—');row.append(cell);return cell;
   };
   add(route.flightNumber||'—');
   const cityCell=add(routeDirectoryAirport(route.from)+' → '+routeDirectoryAirport(route.to));
   cityCell.className='operations-route-city';
   void Promise.all([directoryAirportProfile(route.from),directoryAirportProfile(route.to)]).then(([from,to])=>{
    cityCell.textContent=routeDirectoryAirport(route.from,from)+' → '+routeDirectoryAirport(route.to,to);
   });
   const schedule=Array.isArray(route.schedule)?route.schedule.filter(x=>
    Number.isInteger(x?.day)&&x.day>=0&&x.day<=6&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(x.time)):[];
   const times=[...new Set(schedule.map(x=>x.time))];
   add(times.length===1?times[0]:times.length>1?'Varies':'—');
   const estimate=planningClockEstimate(route.schedule,
    route.estimatedDurationMinutes,route.operation?.turnaroundMinutes);
   const timed=estimate?.sameDepartureTime?estimate.rows[0]:null;
   const savedArrival=Date.parse(route.referenceArrivalUtc||'');
   let savedArrivalLocal=null;
   if(Number.isFinite(savedArrival)&&typeof route.to.timezoneIana==='string'){
    try{savedArrivalLocal=new Intl.DateTimeFormat('en-GB',{timeZone:route.to.timezoneIana,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(savedArrival));}catch{}
   }
   add(savedArrivalLocal?(route.operationallyVerified?'':'~')+savedArrivalLocal:
    timed&&route.from.timezoneIana&&route.from.timezoneIana===route.to.timezoneIana?'~'+timed.arrivalClock:'—');
   add(routeDirectoryAircraft(route));
   const weekdays=doc.createElement('span');weekdays.className='operations-route-weekdays';
   weekdays.setAttribute('aria-label','Days: '+(schedule.length?schedule.map(x=>days[x.day]).join(', '):'None selected'));
   for(let day=0;day<7;day++){
    const cell=doc.createElement('span');
    const active=schedule.some(f=>f.day===day);
    cell.className='operations-route-day'+(active?' is-active':'');
    cell.textContent=days[day];weekdays.append(cell);
   }
   row.append(weekdays);
   const state=doc.createElement('span');
   state.className='operations-route-save-type';
   state.textContent=route.serverScheduleId?
    (route.serverScheduleStatus==='cancelled'?'Cancelled · history retained':route.routeClosure&&!route.routeClosure.closedAt?'Closing · '+formatPlayerDate(route.routeClosure.effectiveUtc,{timeZone:'UTC'}):route.operationallyVerified?'Active':
     'Server schedule draft · inactive'):
    route.serverPlanningId?'Airline planning draft':'Local planning draft';
   row.append(state);
   const link=doc.createElement('button');link.type='button';
   link.className='operations-route-open-text';
   link.dataset.opsRouteEdit=String(index);link.textContent='More information';
   row.append(link);grid.append(row);
  }
  root.append(grid);
 }
 function renderHubs(){
  const list=$('operations-hubs-list');if(!list)return;
  list.replaceChildren();
  const hubs=Array.isArray(state.hubs)?state.hubs:[];
  if(!hubs.length){const p=doc.createElement('p');p.className='hint';p.textContent='No planned additional hubs. Your verified home airport remains your current base.';list.append(p);}
  for(const [i,h] of hubs.entries()){
   const row=doc.createElement('div');row.className='operations-saved-row';
   const title=doc.createElement('strong');title.textContent=escText(h.name)+' ('+escText(h.code||'-')+')';
   const note=doc.createElement('span');note.textContent='Proposed hub - NOT OPEN';
   const del=doc.createElement('button');del.type='button';del.dataset.opsHubRemove=String(i);del.textContent='Remove';del.className='secondary';
   row.append(title,note,del);list.append(row);
  }
 }
 function countries(){
  const select=$('operations-hub-country');if(!select)return;
  const previous=select.value;
  select.replaceChildren(new Option('Choose country',''));
  const names=new Intl.DisplayNames(['en'],{type:'region'});
  for(const entry of [...server.countries].filter(c=>/^[A-Z]{2}$/.test(c.countryIso||'')).
    sort((a,b)=>names.of(a.countryIso).localeCompare(names.of(b.countryIso),'en'))){
   select.add(new Option(names.of(entry.countryIso)+' ('+entry.airportCount+' airports)',entry.countryIso));
  }
  if([...select.options].some(o=>o.value===previous))select.value=previous;
 }
 async function findHub(){
  const country=$('operations-hub-country')?.value,query=$('operations-hub-search')?.value.trim()||'';
  const select=$('operations-hub-result');select.replaceChildren(new Option('Search first',''));select.disabled=true;
  if(!/^[A-Z]{2}$/.test(country)){message('operations-hub-feedback','Choose a country first.');return;}
  if(!server.reader){message('operations-hub-feedback','Approved airport directory is not connected.');return;}
  message('operations-hub-feedback','Searching approved airports...');
  try{
   const response=await server.reader.airports({countryIso:country,search:query,offset:0});
   if(response.countryIso!==country||!Array.isArray(response.airports))throw Error('Unexpected response');
   select.replaceChildren(new Option('Select approved airport',''));
   for(const a of response.airports){
    if(typeof a.key!=='string'||typeof a.name!=='string')continue;
    const option=new Option(a.name+' ('+(a.code||'-')+')',a.key);
    option.dataset.name=a.name;option.dataset.code=a.code||'-';select.append(option);
   }
   select.disabled=response.airports.length===0;
   message('operations-hub-feedback',response.airports.length?'Select an airport and save a planned hub.':'No matching approved airports.');
  }catch{message('operations-hub-feedback','Airport search failed. Try again.');}
 }
 const staffRows=Object.entries(STAFF_DEPARTMENTS).flatMap(([dep,roles])=>roles.map(([title,desc])=>({dep,title,desc})));
 function formPayroll(){
  const result=staffRows.map((item,i)=>({count:Number($('ops-staff-count-'+i)?.value||0),salary:Number($('ops-staff-salary-'+i)?.value||0)}));
  return {rows:result,total:payrollEstimate(result)};
 }
 function updateStaffTotals(){
  const {total}=formPayroll();
  message('ops-staff-people',total?String(total.people):'Check amounts');
  message('ops-staff-monthly',total?money(total.monthly):'Invalid');
  message('ops-staff-annual',total?money(total.yearly):'Invalid');
 }
 function initStaff(){
  const host=$('ops-staff-roles');if(!host)return;
  host.replaceChildren();
  let cursor=0;
  for(const [department,roles] of Object.entries(STAFF_DEPARTMENTS)){
   const details=doc.createElement('details');details.className='operations-staff-department';
   if(cursor===0)details.open=true;
   const summary=doc.createElement('summary');summary.textContent=department+' ('+roles.length+' roles)';
   details.append(summary);
   const table=doc.createElement('div');table.className='operations-staff-table';
   const heading=doc.createElement('div');heading.className='operations-staff-heading';
   for(const label of ['Role and responsibilities','Planned staff','Monthly salary (USD)']){
    const cell=doc.createElement('strong');cell.textContent=label;heading.append(cell);
   }
   table.append(heading);
   for(const [title,desc] of roles){
    const i=cursor++;
    const row=doc.createElement('div');row.className='operations-staff-row';
    const name=doc.createElement('div'),strong=doc.createElement('strong'),hint=doc.createElement('small');
    strong.textContent=title;hint.textContent=desc;name.append(strong,hint);
    const count=doc.createElement('input');count.id='ops-staff-count-'+i;count.type='number';
    count.min='0';count.max='10000';count.step='1';count.value='0';
    count.setAttribute('aria-label',title+' planned headcount');
    const salary=doc.createElement('input');salary.id='ops-staff-salary-'+i;salary.type='number';
    salary.min='0';salary.max='1000000';salary.step='1';salary.value='0';
    salary.setAttribute('aria-label',title+' monthly salary USD');
    row.append(name,count,salary);table.append(row);
   }
   details.append(table);host.append(details);
  }
  const stored=Array.isArray(state.staff)?state.staff:[];
  stored.slice(0,staffRows.length).forEach((item,i)=>{
   if(Number.isInteger(item?.count)&&item.count>=0&&item.count<=10000)$('ops-staff-count-'+i).value=String(item.count);
   if(Number.isFinite(item?.salary)&&item.salary>=0&&item.salary<=1000000)$('ops-staff-salary-'+i).value=String(item.salary);
  });
  host.addEventListener('input',updateStaffTotals);
  updateStaffTotals();
 }
 function priceValues(){
  return {cabin:$('ops-price-class')?.value,
    seats:Number($('ops-price-seat')?.value),price:Number($('ops-price-fare')?.value),
    occupancy:Number($('ops-price-load')?.value),flights:Number($('ops-price-flights')?.value),
    cost:Number($('ops-price-cost')?.value)};
 }
 function priceResults(){
  const p=priceValues();
  const estimate=ticketRevenueEstimate(p);
  const target=$('ops-price-results');if(target)target.replaceChildren();
  if(!estimate){message('ops-price-feedback','Check seats, prices, load factor (0-100%), frequency and operating costs.');return null;}
  const rows=[
   ['Scenario passengers / week',String(estimate.passengers)],
   ['Scenario fare revenue / week',money(estimate.revenue)],
   ['Assumed flight costs / week',money(estimate.costs)],
   ['Scenario operating margin / week',money(estimate.net)]
  ];
  if(target)for(const [label,value] of rows){
   const div=doc.createElement('div');div.className='detail-row';
   const name=doc.createElement('span');name.textContent=label;
   const figure=doc.createElement('strong');figure.textContent=value;
   div.append(name,figure);target.append(div);
  }
  message('ops-price-feedback','Calculation uses your inputs only. It is not a live fare, booking or demand prediction.');
  return {values:p,estimate};
 }
 function updateData(value){
  if(value?.airline?.id!==server.airline?.id||value?.reader!==server.reader){routePage=1;airportDirectoryProfiles.clear();}
  server={...server,...value};
  playerStore=value?.playerDraftStore||null;
  state=playerStore?.ready('workplan')?playerStore.snapshot('workplan'):{};
  if(playerStore?.pendingMigration('workplan')){
   message('operations-routes-feedback',
    'SAVE BLOCKED — older browser planning data differs from Supabase. It was preserved for recovery and was NOT silently overwritten.');
   message('ops-price-feedback','SAVE BLOCKED — old browser draft needs database reconciliation.');
   message('ops-staff-feedback','SAVE BLOCKED — old browser draft needs database reconciliation.');
  }else if(!playerStore?.ready('workplan')){
   message('operations-routes-feedback','SAVING DISABLED — airline workspace database is unavailable.');
  }
  const savedPrice=state.ticketPrice;
  if(savedPrice&&typeof savedPrice==='object')
   for(const [id,key] of [['ops-price-seat','seats'],['ops-price-fare','price'],
    ['ops-price-load','occupancy'],['ops-price-flights','flights'],
    ['ops-price-cost','cost'],['ops-price-class','cabin']])
    if($(id)&&savedPrice[key]!==undefined)$(id).value=String(savedPrice[key]);
  initStaff();countries();
  const home=server.airline?.homeAirportName?
   server.airline.homeAirportName+' ('+(server.airline.homeAirportCode||'-')+')':
   'Not available';message('operations-home-airport',server.connected?home:'Not connected');
  renderRoutes();renderHubs();void partners.refresh();
  if(server.airline?.id!==loadedPlanAirline||server.scheduler!==loadedPlanScheduler){
   loadedPlanAirline=server.airline?.id||null;loadedPlanScheduler=server.scheduler;
   void loadRemotePlans();
  }
  airportOfficeController?.updateData(value);
 }
 const main=$('player-main');
 main?.addEventListener('click',async e=>{
  const target=e.target.closest('button');if(!target)return;
  if(target.dataset.opsRoutePage!==undefined){const direction=Number(target.dataset.opsRoutePage);if(!target.disabled&&[-1,1].includes(direction)){routePage+=direction;renderRoutes();}return;}
  if(target.dataset.opsPage){goTo?.(target.dataset.opsPage);return;}
  if(target.dataset.opsRouteEdit!==undefined){
   const i=Number(target.dataset.opsRouteEdit);
   const candidates=allRoutes();
   if(!Number.isInteger(i)||i<0||i>=candidates.length)return;
   goTo?.('route-details',{routeFlight:candidates[i].flightNumber});
   void details.open(i);
   const plan=allRoutes()[i];
   const saveButton=$('operations-route-publish-plan');
   if(saveButton){
    saveButton.hidden=Boolean(plan?.serverPlanningId||plan?.serverScheduleId)||
     typeof server.scheduler?.planSave!=='function';
    saveButton.disabled=false;
   }
   message('operations-route-detail-save-status','');
   closeRouteCancellation();
   return;
  }
  if(target.id==='operations-route-edit-from-details'){
   const i=details.index(),route=allRoutes()[i];
   if(Number.isInteger(i)&&route){
    goTo?.('routes');
    doc.dispatchEvent(new CustomEvent('airlinerra:edit-route-draft',{detail:{route}}));
   }
   return;
  }
  if(target.id==='operations-route-cancel-open'||target.id==='route-plan-cancel-existing'){
   const route=target.id==='route-plan-cancel-existing'?allRoutes().find(r=>r.flightNumber===target.dataset.flightNumber&&
    (r.serverScheduleId||'')===(target.dataset.scheduleId||'')&&(r.serverPlanningId||'')===(target.dataset.planId||'')):allRoutes()[details.index()];
   const dialog=$('operations-route-cancel-confirm'),confirm=$('operations-route-cancel-confirm-button'),dismiss=$('operations-route-cancel-dismiss');
   if(!route||!dialog||!confirm||!dismiss||cancelBusy||dialog.open)return;
   cancelTarget={flightNumber:route.flightNumber,scheduleId:route.serverScheduleId||null,planId:route.serverPlanningId||null};
   const number=String(route.flightNumber||'this route');
   if(route.serverScheduleId&&route.serverScheduleStatus==='active'&&route.operationallyVerified===true){
    if(route.routeClosure&&!route.routeClosure.closedAt){
     cancelOptions.hidden=true;cancelSelection=null;
     message('operations-route-cancel-title','Route closure already scheduled — '+number);
     message('operations-route-cancel-info','Effective game time: '+formatPlayerDate(route.routeClosure.effectiveUtc,{timeZone:'UTC',includeTime:true})+' UTC. Existing eligible flights before that time and final financial settlement must finish. The aircraft and recurring slots remain assigned until the game confirms closure.');
     confirm.hidden=true;dismiss.disabled=false;dismiss.textContent='Close';dialog.showModal();return;
    }
    const connected=typeof server.scheduler?.routeCancellationPreview==='function'&&!!server.airline?.id;
    const canConfirm=connected&&typeof server.scheduler?.routeCancellationConfirm==='function';
    cancelSelection=connected?{number,planId:route.serverPlanningId||null,scheduleId:route.serverScheduleId,airlineId:server.airline.id,scheduler:server.scheduler,canConfirm}:null;
    cancelOptions.hidden=false;cancelMode.value='notice';cancelMode.disabled=false;cancelFlight.hidden=true;cancelFlightLabel.hidden=true;cancelFlight.replaceChildren(new Option('Select a departure',''));cancelPreview.disabled=!connected;
    invalidateCancellation();
    message('operations-route-cancel-title','Cancel '+number+'?');
    message('operations-route-cancel-info',canConfirm?'Step 1 — Choose a cancellation type. Then review the impact before confirming your decision.':connected?'You can review the cancellation quote here. Confirming cancellation requires the protected operational service.':'Cancellation quote service unavailable. No route has been changed.');
    confirm.hidden=false;confirm.disabled=true;dismiss.disabled=false;dismiss.textContent=connected?'Keep route':'Close';
    dialog.showModal();return;
   }
   cancelOptions.hidden=true;cancelQuote=null;cancelRequestId=null;
   const blocked=route.serverScheduleId?(
    number+(route.serverScheduleStatus==='active'||route.operationallyVerified===true?' is an active route with a recurring flight schedule.':' has a protected flight schedule.')+'\n\n'+
    'Why is cancellation blocked? The game must safely stop future departures, handle any existing passenger bookings and release any reserved airport departure and arrival slots. Completed flight history must be preserved.\n\n'+
    'What should you do? There is no player action or other menu that can release this route at present. The game does not yet support cancellation of protected schedules. Once this feature is available, return to Operations → My routes → Route Details and select Cancel route.\n\n'+
    'Until then, the route remains assigned to its aircraft. No route, booking or aircraft assignment has been changed.'
   ):route.serverPlanningId&&(!server.airline?.id||typeof server.scheduler?.planDelete!=='function')?(
    number+' is a saved planning route. This preview cannot send a protected cancellation request to the airline database.\n\n'+
    'What should you do? If the game connection is unavailable, reconnect and reopen the route. If you are using the read-only local preview, test cancellation in a supported environment instead. No route has been changed.'
   ):null;
   cancelSelection=blocked?null:{number,planId:route.serverPlanningId||null,airlineId:server.airline?.id||null,scheduler:server.scheduler};
   message('operations-route-cancel-title',blocked?'Cancellation unavailable — '+number:'Cancel '+number+'?');
   message('operations-route-cancel-info',blocked||'Are you sure you want to cancel '+number+'? This inactive planning route and its planned departures will be removed.');
   confirm.hidden=!!blocked;confirm.disabled=!!blocked;dismiss.disabled=false;dismiss.textContent=blocked?'Close':'Keep route';
   dialog.showModal();
   return;
  }
  if(target.id==='operations-route-cancel-preview'){
   const sel=cancelSelection;
   if(cancelBusy||!sel?.scheduleId||!cancelMode||server.airline?.id!==sel.airlineId||server.scheduler!==sel.scheduler)return;
   const mode=cancelMode.value,occurrenceId=cancelFlight.hidden?null:cancelFlight.value||null;
   invalidateCancellation();cancelBusy=true;cancelPreview.disabled=true;cancelMode.disabled=true;cancelFlight.disabled=true;
   try{
    const reply=await sel.scheduler.routeCancellationPreview({airlineId:sel.airlineId,scheduleId:sel.scheduleId,mode,occurrenceId});
    if(cancelSelection!==sel||server.airline?.id!==sel.airlineId||server.scheduler!==sel.scheduler)return;
    if(reply?.status==='choose_flight'&&reply.scheduleId===sel.scheduleId&&Array.isArray(reply.flights)){
     cancelFlight.replaceChildren(new Option('Select a departure',''));
     for(const f of reply.flights){if(typeof f.occurrenceId==='string'&&Number.isFinite(Date.parse(f.departureUtc)))cancelFlight.append(new Option(formatPlayerDate(f.departureUtc,{timeZone:'UTC',includeTime:true})+' UTC · '+String(f.bookedSeats)+' passengers',f.occurrenceId));}
     message('operations-route-cancel-quote',reply.flights.length?'Select the departure, then review again.':'No cancellable departures are available for this selection.');return;
    }
    if(reply?.status!=='cancellation_preview'||reply.scheduleId!==sel.scheduleId||reply.mode!==mode||reply.confirmed!==false||!/^[a-f0-9]{32}$/.test(reply.quote||'')||!Number.isFinite(Date.parse(reply.effectiveUtc))||!Number.isInteger(reply.affectedFlights)||!Number.isInteger(reply.affectedSeats)||reply.refundUsd!==0){
     const hints={closure_already_scheduled:'Route closure is already scheduled. Aircraft and slots remain assigned until final commitments are cleared.',route_already_closed:'This route has already been closed.',paid_or_cargo_recovery_required:'Existing paid reservations or cargo require recovery before cancellation.',closed_unflown_flight_requires_recovery:'A closed, unflown departure requires recovery before cancellation.',unmatched_capacity_requires_recovery:'Existing capacity commitments require reconciliation before cancellation.'};
     message('operations-route-cancel-quote',hints[reply?.status]||'Cancellation preview unavailable. No route has been changed.');return;
    }
    const effectiveUtc=new Date(reply.effectiveUtc).toISOString().replace('.000Z','Z');
    cancelQuote=Object.freeze({mode,occurrenceId,effectiveUtc,quote:reply.quote});
    cancelRequestId=globalThis.crypto?.randomUUID?.()||null;

    const host=$('operations-route-cancel-quote');
    host.replaceChildren();
    const add=(parent,tag,value,cls)=>{
     const node=doc.createElement(tag);
     if(cls)node.className=cls;
     if(value!=null)node.textContent=value;
     parent.append(node);
     return node;
    };
    add(host,'h4','Operational impact');
    const metrics=add(host,'div',null,'cancel-impact-grid');
    for(const [label,value] of [
     ['Affected departures',reply.affectedFlights],
     ['Passenger reservations',reply.affectedSeats],
     ['Within 48 hours',reply.shortNoticeSeats??'Unknown']
    ]){
     const item=add(metrics,'div',null,'cancel-impact-item');
     add(item,'span',label);
     add(item,'div',String(value),'cancel-impact-value');
    }
    add(host,'h4','Financial impact');
    const money=n=>new Intl.NumberFormat('en-US',{
     style:'currency',currency:'USD'
    }).format(n);
    const revenue=reply.foregoneTicketQuoteUsd;
    for(const [label,value,cls] of [
     ['Foregone ticket revenue',revenue!=null&&Number.isFinite(Number(revenue))?money(-Math.abs(Number(revenue))):'Not verified','cancel-revenue'],
     ['Cash refunds',money(reply.refundUsd),''],
     ['Passenger compensation','Not defined',''],
     ['Total cancellation cost','Not verified','']
    ]){
     const row=add(host,'div',null,'cancel-financial-row');
     add(row,'span',label);
     add(row,'span',value,cls);
    }
    add(host,'p','Foregone ticket revenue is not a direct cash expense.','cancel-note');
    if(Array.isArray(reply.affectedDepartures)&&reply.affectedDepartures.length){
     add(host,'h4','Affected departures');
     for(const f of reply.affectedDepartures){
      const row=add(host,'div',null,'cancel-departure-row');
      add(row,'span',formatPlayerDate(f.departureUtc,{timeZone:'UTC',includeTime:true})+' UTC');
      add(row,'span',String(f.bookedSeats)+' reservations');
     }
    }
    const note=['notice','notice3','tomorrow'].includes(mode)?
     'Closure effective: '+formatPlayerDate(effectiveUtc,{timeZone:'UTC',includeTime:true})+' UTC. Existing commitments before the cutoff remain.':
     mode==='immediate'?'Closure requested immediately. In-flight aircraft and final settlement must finish.':
     'Only the selected departure will be cancelled. The recurring route remains active.';
    add(host,'p',note,'cancel-final-note');
    cancelConfirm.disabled=!cancelRequestId||!sel.canConfirm;
   }catch{message('operations-route-cancel-quote','Cancellation preview could not be verified. No changes were made.');}
   finally{cancelBusy=false;cancelPreview.disabled=false;cancelMode.disabled=false;cancelFlight.disabled=false;}
   return;
  }
  if(target.id==='operations-route-cancel-dismiss'){
   if(!cancelBusy)closeRouteCancellation();return;
  }
  if(target.id==='operations-route-cancel-confirm-button'){
   const selection=cancelSelection,route=cancelTarget&&allRoutes().find(r=>r.flightNumber===cancelTarget.flightNumber&&(r.serverScheduleId||null)===cancelTarget.scheduleId&&(r.serverPlanningId||null)===cancelTarget.planId);
   if(selection?.scheduleId){
    if(cancelBusy||target.disabled||!selection.canConfirm||!cancelQuote||!cancelRequestId||!route||route.serverScheduleId!==selection.scheduleId||server.airline?.id!==selection.airlineId||server.scheduler!==selection.scheduler)return;
    const q=cancelQuote,dismiss=$('operations-route-cancel-dismiss');
    cancelBusy=true;target.disabled=true;dismiss.disabled=true;cancelPreview.disabled=true;cancelMode.disabled=true;cancelFlight.disabled=true;
    message('operations-route-cancel-quote','Confirming cancellation with the airline database…');
    try{
     const response=await selection.scheduler.routeCancellationConfirm({airlineId:selection.airlineId,scheduleId:selection.scheduleId,...q,requestId:cancelRequestId});
     if(cancelSelection!==selection||server.airline?.id!==selection.airlineId||server.scheduler!==selection.scheduler)return;
     if(response?.confirmed!==true||response.scheduleId!==selection.scheduleId||response.mode!==q.mode||!['route_closed','closure_scheduled','awaiting_final_flights','flight_cancelled'].includes(response.status)){
      invalidateCancellation();message('operations-route-cancel-quote','Cancellation not confirmed: '+String(response?.status||'unverified response').replaceAll('_',' ')+'. Review again.');return;
     }
     const outcome=response.status==='route_closed'?'Route successfully cancelled. Recurring airport slots released.':response.status==='flight_cancelled'?'Selected departure successfully cancelled. The route remains active.':response.status==='closure_scheduled'?'Route closure confirmed for '+formatPlayerDate(response.effectiveUtc,{timeZone:'UTC',includeTime:true})+' UTC. Existing commitments before that time remain.':'Cancellation confirmed. Final flights or settlement must finish before the aircraft and slots can be released.';
     closeRouteCancellation();goTo?.('route-list');message('operations-routes-feedback',selection.number+' — '+outcome);
     await loadRemotePlans();doc.dispatchEvent(new CustomEvent('airlinerra:route-draft-cancelled',{detail:{flightNumber:selection.number,serverSaved:true}}));
    }catch{message('operations-route-cancel-quote','Cancellation result unavailable. Retry the same confirmation to check the original request.');target.disabled=false;}
    finally{cancelBusy=false;dismiss.disabled=false;cancelPreview.disabled=false;cancelMode.disabled=false;cancelFlight.disabled=false;}
    return;
   }
   if(cancelBusy||target.disabled||!selection||!route||route.serverScheduleId||route.flightNumber!==selection.number||(route.serverPlanningId||null)!==selection.planId||(server.airline?.id||null)!==selection.airlineId||server.scheduler!==selection.scheduler){
    message('operations-route-cancel-info','Cancellation not available. No route has been changed.');return;
   }
   const number=selection.number,serverPlanningId=selection.planId,dismiss=$('operations-route-cancel-dismiss');
   cancelBusy=true;target.disabled=true;dismiss.disabled=true;
   message('operations-route-cancel-info','Cancelling '+number+'…');
   let serverDeleted=false;
   try{
    if(serverPlanningId){
     const response=await selection.scheduler.planDelete({airlineId:selection.airlineId,planId:serverPlanningId});
     if(response?.deleted!==true||response.planId!==serverPlanningId)throw Error('Unconfirmed cancellation');
     serverDeleted=true;
     if(server.airline?.id!==selection.airlineId||server.scheduler!==selection.scheduler){closeRouteCancellation();return;}
     remotePlans=remotePlans.filter(p=>p.serverPlanningId!==serverPlanningId);
    }
    const previous=localRoutes(),next=previous.filter(r=>r?.flightNumber!==number);
    if(next.length!==previous.length){
     const oldState=state;
     state={...state,routes:next,route:state.route?.flightNumber===number?null:state.route};
     if(!await persist('routes','route')){state=oldState;throw Error('Workplan save not confirmed');}
    }else if(!serverDeleted){throw Error('Route no longer available');}
    closeRouteCancellation();
    renderRoutes();goTo?.('route-list');
    message('operations-routes-feedback',number+' — Route successfully cancelled. Planned departures removed.');
    doc.dispatchEvent(new CustomEvent('airlinerra:route-draft-cancelled',{detail:{flightNumber:number,serverSaved:serverDeleted}}));
    if(serverDeleted)void loadRemotePlans();
   }catch{
    message('operations-route-cancel-title',serverDeleted?'Route cancelled; refresh needed':'Cancellation not confirmed');
    message('operations-route-cancel-info',serverDeleted?number+' was cancelled by the database, but the workspace copy could not be updated. Refresh My routes to reconcile.':'The database did not confirm cancellation of '+number+'. The route has not been removed from this view.');
    target.hidden=true;dismiss.textContent='Close';
   }finally{cancelBusy=false;target.disabled=false;dismiss.disabled=false;}
   return;
  }
  if(target.dataset.opsRouteRemove!==undefined){
   const i=Number(target.dataset.opsRouteRemove);
   const rows=Array.isArray(state.routes)&&state.routes.length?state.routes:state.route?[state.route]:[];
   if(!Number.isInteger(i)||i<0||i>=rows.length)return;
   const previous=state;
    state={...state,routes:rows.filter((_,n)=>n!==i),route:null};
    if(!await persist('routes','route')){
     state=previous;message('operations-routes-feedback','NOT SAVED — database did not confirm draft deletion.');return;
    }
    renderRoutes();
   message('operations-routes-feedback','Route draft deleted from your Supabase workplan.');return;
  }
  if(target.id==='operations-route-publish-plan'){
   const i=details.index(),route=allRoutes()[i];
   const scheduler=server.scheduler,airlineId=server.airline?.id;
   if(!route||!airlineId||typeof scheduler?.planSave!=='function'||
      route.serverPlanningId||route.serverScheduleId)return;
   if(!route.aircraftId?.startsWith('owned:')||!route.operation||
      route.from?.key===route.to?.key){
    message('operations-route-detail-save-status','This workplan draft is missing a verified aircraft, two airports, or operating options.');
    return;
   }
   target.disabled=true;
   message('operations-route-detail-save-status','Saving your existing route to the airline database...');
   try{
    const result=await scheduler.planSave({
     airlineId,aircraftInventoryId:route.aircraftId.slice(6),
     flightNumber:route.flightNumber,originAirportKey:route.from.key,
     destinationAirportKey:route.to.key,weeklySchedule:route.schedule,
     departureStand:route.operation.departureStand??null,
     arrivalStand:route.operation.arrivalStand,
     turnaroundMinutes:route.operation.turnaroundMinutes,
     fares:route.operation.fares,service:route.operation.service,
     launchDelayDays:[0,3,7].includes(route.launchDelayDays)?route.launchDelayDays:0,
     referenceDepartureUtc:route.referenceDepartureUtc&&route.referenceArrivalUtc?
      route.referenceDepartureUtc:null,
     referenceArrivalUtc:route.referenceDepartureUtc&&route.referenceArrivalUtc?
      route.referenceArrivalUtc:null
    });
    if(result?.status!=='planning'||typeof result.planId!=='string'||
       result.canActivateNormalFlight!==false||result.slotsReserved!==false)
     throw Error('Unverified planning save');
    const local=localRoutes().map(x=>x.flightNumber===route.flightNumber?{
     ...x,serverPlanningId:result.planId,storage:'server-planning'
    }:x);
    state={...state,routes:local};
    const mirrored=await persist('routes');
    await loadRemotePlans();
    message('operations-route-detail-save-status',
     route.flightNumber+' is saved in your airline database. '+
      (mirrored?'Supporting draft details also saved.':'Supporting draft mirror could not be verified.')+
      ' No slots or flights activated.');
    target.hidden=true;
   }catch{
    message('operations-route-detail-save-status',
     'NOT SAVED — the airline server rejected this planning route. Review aircraft and airport permissions.');
    target.disabled=false;
   }
   return;
  }
  if(target.dataset.opsHubRemove!==undefined){
   const i=Number(target.dataset.opsHubRemove);
   const hubs=Array.isArray(state.hubs)?state.hubs:[];
   if(!Number.isInteger(i)||i<0||i>=hubs.length)return;
   const previous=state;state={...state,hubs:hubs.filter((_,n)=>n!==i)};
    if(!await persist('hubs')){state=previous;message('operations-hub-feedback','NOT SAVED — database hub draft deletion failed.');return}
    renderHubs();return;
  }
  const id=target.id;
  if(id==='operations-hub-find')await findHub();
  if(id==='operations-hub-save'){
   const select=$('operations-hub-result'),opt=select?.selectedOptions?.[0];
   if(!server.connected||!server.airline?.id||!opt||!select.value||select.disabled){
    message('operations-hub-feedback','Choose an approved airport first.');return;
   }
   const hubs=Array.isArray(state.hubs)?state.hubs:[];
   if(hubs.length>=10){message('operations-hub-feedback','Maximum 10 planned hubs per airline draft.');return;}
   const hub={key:select.value,name:opt.dataset.name,code:opt.dataset.code};
   if(hubs.some(x=>x.key===hub.key)||server.airline?.homeAirportKey===hub.key){
    message('operations-hub-feedback','That airport is already your home airport or planned hub.');return;
   }
   state={...state,hubs:[...hubs,hub]};
   const persisted=await persist('hubs');
   if(!persisted){state={...state,hubs};message('operations-hub-feedback','NOT SAVED — Supabase did not confirm this hub proposal.');return;}
   renderHubs();message('operations-hub-feedback','Hub proposal saved in Supabase as a draft. No real hub was opened.');
  }
  if(id==='ops-price-calc')priceResults();
  if(id==='ops-price-save'){
   const result=priceResults();if(!result)return;
   const previous=state;state={...state,ticketPrice:result.values};
    if(!await persist('ticketPrice')){state=previous;message('ops-price-feedback','NOT SAVED — Supabase did not confirm this fare scenario.');return}
   message('ops-price-feedback','Fare scenario saved in Supabase. No real prices were changed.');
  }
  if(id==='ops-staff-save'){
   const {rows,total}=formPayroll();
   if(!total){message('ops-staff-feedback','Enter valid non-negative headcounts and salaries.');return;}
   const previous=state;state={...state,staff:rows};
    if(!await persist('staff')){state=previous;message('ops-staff-feedback','NOT SAVED — Supabase did not confirm this staffing plan.');return}
    updateStaffTotals();
   message('ops-staff-feedback','Staffing plan saved in Supabase as a draft. No employee was hired or paid.');
  }
  if(id==='ops-staff-reset'){
   const previous=state;state={...state,staff:[]};
    if(!await persist('staff')){state=previous;message('ops-staff-feedback','NOT SAVED — database did not confirm staffing reset.');return}
   staffRows.forEach((_,i)=>{$('ops-staff-count-'+i).value='0';$('ops-staff-salary-'+i).value='0';});
   updateStaffTotals();message('ops-staff-feedback','Staffing plan cleared in Supabase.');return;
  }
 });
 // The schedule timetable links to the existing route-details page,
 // not to an unactivated live-flight simulator.
 doc.addEventListener('airlinerra:schedule-open-flight',event=>{
  const flightNumber=event.detail?.flightNumber;
  if(!/^[A-Z0-9]{2}[0-9]{1,4}$/.test(flightNumber||''))return;
  const routes=allRoutes();
  const index=routes.findIndex(x=>x.flightNumber===flightNumber);
  if(index<0){
   goTo?.('route-list');
   message('operations-routes-feedback',
    flightNumber+' has no matching saved route details here yet. Flight operation is not activated.');
   return;
  }
  goTo?.('route-details',{routeFlight:flightNumber});
  void details.open(index);
  const plan=routes[index],saveButton=$('operations-route-publish-plan');
  if(saveButton){
   saveButton.hidden=Boolean(plan?.serverPlanningId||plan?.serverScheduleId)||
    typeof server.scheduler?.planSave!=='function';
   saveButton.disabled=false;
  }
 });
 doc.addEventListener('airlinerra:route-draft-saved',event=>{
  state=playerStore?.ready('workplan')?playerStore.snapshot('workplan'):{};renderRoutes();void details.refresh();
  const flight=typeof event?.detail?.flightNumber==='string'?event.detail.flightNumber:'Route';
  message('operations-routes-feedback',event?.detail?.serverSaved?
   flight+' saved. Only server-confirmed active routes appear in My routes.':
   flight+' saved as a non-operational planning draft in Supabase. No server flight was created.');
  if(event?.detail?.serverSaved)void loadRemotePlans();
 });
 const prices=state.ticketPrice;
 if(prices&&typeof prices==='object'){
  for(const [id,key] of [['ops-price-seat','seats'],['ops-price-fare','price'],
   ['ops-price-load','occupancy'],['ops-price-flights','flights'],
   ['ops-price-cost','cost'],['ops-price-class','cabin']]){
   if($(id)&&prices[key]!==undefined)$(id).value=String(prices[key]);
  }
 }
 initStaff();renderRoutes();renderHubs();
 const airportOfficeController=createAirportOffice({doc,identity,session,goTo,getAirlineLogoUrl});
 return Object.freeze({updateData,restoreRouteDetails,openAirport:airport=>airportOfficeController.openAirport(airport),refreshAirlineLogo:()=>airportOfficeController.refreshAirlineLogo()});
}
