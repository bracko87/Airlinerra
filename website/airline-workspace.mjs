import {formatPlayerDate} from './player-app-model.mjs';
import {validateRouteFinancialDashboard,settledFlightFinancialLines,balanceClass} from './section9-route-finance-panel.mjs';
import {crewCapacityMarkup,managementResponsibilitiesMarkup,createStaffingOverview} from './staffing-overview.mjs';
import {crewHiringMarkup,createCrewHiringPanel} from './crew-hiring-panel.mjs';
import {routePlannerMarkup,createRoutePlanner} from './route-planner.mjs';
import {aircraftDisplayName} from './aircraft-library.mjs';
import {buildDatedCalendar,renderDatedCalendar} from './aircraft-dated-calendar.mjs';
import {rollingTwelveHourWindows} from './rolling-flight-calendar.mjs';
import {WORLD_TIME_URL,verifyWorldTimeResponse} from './world-time-client.mjs';
import {createCabinServiceManager} from './cabin-services-manager.mjs';
import {createCabinConfigurationManager} from './cabin-configuration-manager.mjs';
import {createAircraftConfigurationDialog} from './aircraft-configuration-dialog.mjs';
import {createReadonlyCabinViewer} from './aircraft-cabin-preview.mjs';
import {renderUsedAircraftProfile,acquisitionCrewPreview} from './used-aircraft-profile.mjs';
import {estimateFivePhaseFuel} from './flight-fuel-phase-engine.mjs';
import {isReturnedAircraft,fleetInventorySummary,fleetInventoryPage,fleetLocationFilterKey,cleanFleetGroups,factoryConfigurationLabel,usedAircraftMetricTone,acquisitionHandoverLabel,acquisitionTransferSummary,acquisitionTransferState,transferReasonLabel,acquisitionTransferNotice} from './fleet-inventory-status.mjs';
import {factoryCreditQuote,FACTORY_CREDIT_TERMS} from './factory-credit-calculator.mjs';
/** Airlinerra airline-management workspace.
 * Real server read models stay separate from local-only planning. All page
 * structure in this module is constant markup authored by the application.
 * Never interpolate untrusted names into innerHTML.
 */
/** Storage display never grants mutation authority. The private storage
 * read model is optional until the authenticated gateway is released. */
// Maintenance appointments use the authoritative Berlin game clock, never the device date.
const routineBerlinParts=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const routineParts=epoch=>Object.fromEntries(routineBerlinParts.formatToParts(new Date(epoch)).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
export function routineMaintenanceUtc(date,time){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time||''))return null;
 const civil=Date.parse(date+'T'+time+':00Z');if(!Number.isFinite(civil))return null;
 // Berlin uses CET/CEST. Reject nonexistent local times during the DST gap.
 for(const offset of [2,1]){
  const epoch=civil-offset*3600000,p=routineParts(epoch);
  if(p.year+'-'+p.month+'-'+p.day===date&&p.hour+':'+p.minute===time)return new Date(epoch).toISOString().replace('.000Z','Z');
 }
 return null;
}
export function nextRoutineMaintenanceDate(epoch,checkCode,time){
 if(!Number.isFinite(epoch)||!['daily','weekly'].includes(checkCode))return null;
 const p=routineParts(epoch),base=Date.parse(p.year+'-'+p.month+'-'+p.day+'T00:00:00Z');
 for(let i=0;i<=7;i++){
  const day=new Date(base+i*86400000);
  if(checkCode==='weekly'&&day.getUTCDay()!==1)continue;
  const date=day.toISOString().slice(0,10),stamp=routineMaintenanceUtc(date,time);
  if(stamp&&Date.parse(stamp)>=epoch+60000)return date;
 }
 return null;
}
export function scheduledFlightTicketLabel(event,occurrences){
 const matches=occurrences.filter(o=>Date.parse(o.departureUtc)===Date.parse(event.startUtc)&&Date.parse(o.arrivalUtc)===Date.parse(event.arrivalUtc));
 const o=matches.length===1?matches[0]:null;
 if(!o||!Number.isInteger(o.bookedSeats)||!Number.isInteger(o.capacity)||o.bookedSeats<0||o.capacity<0||o.bookedSeats>o.capacity)return 'Unavailable';
 return o.bookedSeats+' / '+o.capacity;
}
export function nextScheduledMaintenanceLabel(checkCode,jobs,nowUtc=null){
 const code=String(checkCode||'').toLowerCase();
 const active=(Array.isArray(jobs)?jobs:[]).filter(j=>String(j?.checkCode||'').toLowerCase()===code&&['scheduled','in_progress','payment_required'].includes(j.status)&&Number.isFinite(Date.parse(j.gameStartUtc))).sort((a,b)=>Date.parse(a.gameStartUtc)-Date.parse(b.gameStartUtc))[0];
 if(!active)return {label:code==='daily'?'Next day · 01:00':code==='weekly'?'Monday · 02:00':'Not scheduled',status:code==='daily'||code==='weekly'?'Default · not booked':''};
 const stamp=formatPlayerDate(active.gameStartUtc,{timeZone:'Europe/Berlin',includeTime:true});
 if(active.status!=='scheduled')return {label:stamp,status:active.status==='payment_required'?'Awaiting payment':'In progress'};
 if(code==='weekly')return {label:new Intl.DateTimeFormat('en-GB',{weekday:'long',timeZone:'Europe/Berlin'}).format(new Date(active.gameStartUtc))+' · '+stamp.slice(-5),status:'Booked'};
 if(code==='daily'){
  const today=nowUtc?formatPlayerDate(nowUtc,{timeZone:'Europe/Berlin'}):null;
  const civil=nowUtc&&Number.isFinite(Date.parse(nowUtc))?routineParts(Date.parse(nowUtc)):null;
  const tomorrow=civil?formatPlayerDate(Date.UTC(Number(civil.year),Number(civil.month)-1,Number(civil.day)+1),{timeZone:'UTC'}):null;
  const date=stamp.slice(0,10);
  return {label:date===today?'Today · '+stamp.slice(-5):date===tomorrow?'Next day · '+stamp.slice(-5):stamp,status:'Booked'};
 }
 return {label:stamp,status:'Booked'};
}
export function groupAircraftFlightFinancialLines(lines){
 const incomeLabels=new Set(['Ticket income','Cargo income','Other income']);
 const totals=new Set(['Airport and navigation total','Total operating cost','Total revenue','Balance']);
 const income=[],expenses=[],other=[],summary=[];
 for(const line of lines){
  if(totals.has(line[0]))summary.push(line);
  else if(incomeLabels.has(line[0]))income.push(line);
  else if(['Crew','Maintenance','Lease / aircraft ownership','Other expenses'].includes(line[0]))other.push(line);
  else expenses.push(line);
 }
 return [{title:'Direct operating expenses',lines:expenses},{title:'Other expenses',lines:other},{title:'Income',lines:income},{title:'Flight balance',lines:summary.sort((a,b)=>['Airport and navigation total','Total operating cost','Total revenue','Balance'].indexOf(a[0])-['Airport and navigation total','Total operating cost','Total revenue','Balance'].indexOf(b[0]))}].filter(g=>g.lines.length);
}
export function compactAircraftEngineLabel(value){
 if(typeof value!=='string'||!value.trim())return 'Not recorded';
 return value.replace(/\s*\(\s*model\s+choices\b[^)]*\)\s*$/iu,'').trim()||'Not recorded';
}
export function aircraftStoragePanelState(aircraft,airlineId,overview){
 const owned=aircraft?.ownershipType==='owned';
 const verified=!!(owned&&airlineId&&overview?.status==='storage_overview_verified'&&
  overview.airlineId===airlineId&&overview.aircraftId===aircraft.id&&
  overview.ownershipType==='owned'&&overview.readOnly===true&&
  overview.fleetStatus===aircraft.fleetStatus);
 const session=verified?overview.session:null;
 const pending=verified?overview.pendingRequest:null;
 const money=value=>value!==null&&value!==undefined&&Number.isFinite(Number(value))&&Number(value)>=0?
  new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}).format(Number(value)):'Not available';
 const date=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))?
  formatPlayerDate(value,{timeZone:'UTC',includeTime:true})+' UTC':'Not available';
 return Object.freeze({
  visible:!!owned,verified,storeDisabled:!(verified&&!pending&&aircraft.fleetStatus==='in_service'),reactivateDisabled:!(verified&&!pending&&aircraft.fleetStatus==='stored'&&session),
  status:!owned?'Storage is available only for owned aircraft.':
   pending?.departed===true?'Relocation flight in progress':
   pending?.purpose==='storage_reactivation'?'Reactivation requested':
   pending?.purpose==='storage_inbound'?'Storage relocation requested':
   aircraft?.fleetStatus==='stored'?'Stored':
   aircraft?.fleetStatus==='in_service'?'In service':'Aircraft unavailable',
  airport:session?.airportKey||'Not available',
  started:date(session?.startedUtc),
  monthly:money(session?.monthlyUsd),
  arrears:money(session?.billing?.arrearsUsd),
  nextDue:typeof session?.billing?.nextDueGameDate==='string'?session.billing.nextDueGameDate:'Not available',
  flight:pending?String(pending.originAirportKey||'—')+' → '+String(pending.destinationAirportKey||'—')+' · '+date(pending.departureUtc):'Not available',
  history:verified&&Array.isArray(overview.history)?overview.history.slice(0,10).map(h=>String(h.airportKey||'—')+' · '+date(h.startedUtc)+' – '+date(h.endedUtc)):[]
 });
}
export const AIRLINE_UI_DEFAULTS=Object.freeze({
 units:'km',time:'24',date:'dmy',timezone:'local',language:'en',
 density:'comfortable',motion:'normal',theme:'light',landing:'overview',
 hints:true
});
export const AIRLINE_UI_VIEWS=Object.freeze([
 'overview','airline','fleet','fleet-aircraft','routes','route-details','schedule','finances','worlds',
 'airports','staff','fleet-crew-capacity','management-responsibilities','salary-management','rankings','service','cabin-configurations','aircraft-new-orders','aircraft-market','maintenance',
 'settings','interface','notifications','help'
]);
export function cleanUiPreferences(value){
 const v=value&&typeof value==='object'?value:{};
 const allowed={
  units:['km','mi'],time:['24','12'],date:['dmy','mdy','ymd'],
  timezone:['local','utc'],language:['en'],density:['comfortable','compact'],
  motion:['normal','reduced'],theme:['light','dark'],
  landing:['overview','airline','fleet','routes','schedule','finances'],
  hints:[true,false]
 };
 return Object.freeze(Object.fromEntries(Object.entries(allowed).map(([key,choices])=>[
  key,choices.includes(v[key])?v[key]:AIRLINE_UI_DEFAULTS[key]
 ])));
}
/** Read-only factory quote: use server amounts, integer cents, never reserve stock. */
export function factoryLeaseBudget(offer,cashUsd,quantity=1){
 const cents=value=>{
  if(typeof value!=='string'&&typeof value!=='number')return null;
  const s=String(value);
  if(!/^\d{1,12}(?:\.\d{1,2})?$/.test(s))return null;
  const [whole,fraction='']=s.split('.');
  const n=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  return Number.isSafeInteger(n)?n:null;
 };
 if(offer?.transactionType!=='lease'||!Number.isInteger(quantity)||quantity<1||quantity>10)return null;
 const upfront=cents(offer.upfrontPriceUsd),monthly=cents(offer.recurringMonthlyUsd),cash=cents(cashUsd),months=offer.contractMonths;
 if(upfront===null||monthly===null||cash===null||monthly<=0||upfront<=0||!Number.isInteger(months)||months<1||months>240)return null;
 const upfrontTotal=upfront*quantity,monthlyTotal=monthly*quantity,firstMonthTotal=upfrontTotal+monthlyTotal,totalRent=monthlyTotal*months;
 if(![upfrontTotal,monthlyTotal,firstMonthTotal,totalRent,totalRent+upfrontTotal].every(Number.isSafeInteger))return null;
 return Object.freeze({quantity,months,upfrontUsd:upfrontTotal/100,monthlyUsd:monthlyTotal/100,
 firstMonthUsd:firstMonthTotal/100,cashAfterOrderUsd:(cash-upfrontTotal)/100,
 cashAfterFirstRentUsd:(cash-firstMonthTotal)/100,totalRentUsd:totalRent/100,
 affordableUpfront:cash>=upfrontTotal,affordableFirstMonth:cash>=firstMonthTotal});
}
export function financialScenario(data){
 const num=key=>{
  const value=Number(data?.[key]);
  return Number.isFinite(value)&&value>=0&&value<=10000000000?value:0;
 };
 const income=num('revenue');
 const categories=['leases','crew','fuel','maintenance','airportFees','services','marketing'];
 const expenses=categories.reduce((sum,k)=>sum+num(k),0);
 const net=income-expenses;
 const cash=num('cash');
 return Object.freeze({income,expenses,net,cash,months:net<0?cash/(-net):null});
}
export function validateRouteIdea(idea){
 if(!idea||typeof idea!=='object')return false;
 const source=idea.from,destination=idea.to;
 return !!(source&&destination&&typeof source.key==='string'&&
  typeof destination.key==='string'&&source.key!==destination.key&&
  Number.isInteger(Number(idea.flights))&&Number(idea.flights)>=1&&Number(idea.flights)<=28);
}
export function verifiedFinanceView(cash,entries,summary){
 const decimal=value=>value!==null&&value!==undefined&&/^-?\d+(\.\d+)?$/.test(String(value))&&Number.isFinite(Number(value))?Number(value):null;
 const cashValue=decimal(cash);
 const list=Array.isArray(entries)?entries.filter(e=>typeof e?.kind==='string'&&/^[A-Z][A-Z0-9_]{0,40}$/.test(e.kind)&&decimal(e.amountUsd)!==null&&Number.isFinite(Date.parse(e.recordedAt))):[];
 const available=Array.isArray(entries)&&list.length===entries.length;
 const full=available&&summary!=null&&Number.isSafeInteger(summary.transactionCount)&&summary.transactionCount>=list.length&&[summary.ledgerBalanceUsd,summary.postedIncomeUsd,summary.postedExpensesUsd].every(v=>decimal(v)!==null);
 const income=full?decimal(summary.postedIncomeUsd):available?list.filter(e=>e.kind==='REVENUE').reduce((n,e)=>n+Number(e.amountUsd),0):null;
 const expenses=full?decimal(summary.postedExpensesUsd):available?list.filter(e=>e.kind==='EXPENSE').reduce((n,e)=>n-Number(e.amountUsd),0):null;
 return {cash:cashValue,entries:list,available,full,count:full?summary.transactionCount:available?list.length:null,income,expenses,net:income===null||expenses===null?null:Math.round((income-expenses)*100)/100,reconciled:full&&decimal(summary.ledgerBalanceUsd)===cashValue};
}
const currency=value=>Number.isFinite(Number(value))
 ?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0,minimumFractionDigits:0}).format(Number(value)):'-';
const small=(text)=>'<p class="hint">'+text+'</p>';
const card=(title,content,kicker='WORKSPACE')=>'<article class="panel workspace-panel"><span class="panel-kicker">'+kicker+'</span><h2>'+title+'</h2>'+content+'</article>';
const button=(page,label)=>'<button type="button" class="secondary" data-workspace-go="'+page+'">'+label+'</button>';
const status=(text)=>'<p class="workspace-state">'+text+'</p>';
const field=(id,label,control)=>'<label class="workspace-label" for="'+id+'">'+label+'</label>'+control;
const optionSelect=(id,values)=>'<select id="'+id+'">'+values.map(o=>'<option value="'+o[0]+'">'+o[1]+'</option>').join('')+'</select>';
const navigation=()=>[
 '<div class="workspace-quick-links">',
 button('airline','Company'),button('fleet','Fleet'),button('aircraft-market','Aircraft market'),
 button('routes','Routes'),button('schedule','Schedule'),button('finances','Finances'),
 button('staff','Staff'),button('service','Passenger service')
 ,'</div>'].join('');
// Provisional position catalogue. Definitions only: no appointments, contracts,
// payroll, staffing minima or dispatch restrictions are created by this UI.
export const STAFF_COMPANY_TYPES=Object.freeze([{"id":"holding","label":"Holding","code":"HLD"},{"id":"pax","label":"Passenger airline","code":"PAX"},{"id":"reg","label":"Regional / low-cost airline","code":"REG"},{"id":"cgo","label":"Cargo airline","code":"CGO"},{"id":"vip","label":"Charter / VIP airline","code":"VIP"},{"id":"mro","label":"Maintenance company","code":"MRO"},{"id":"aca","label":"Flight academy (future subsidiary)","code":"ACA"},{"id":"lsg","label":"Aircraft leasing company (future subsidiary)","code":"LSG"}].map(Object.freeze));
export const STAFF_POSITION_GROUPS=Object.freeze([
 {
  "id": "holding",
  "title": "Holding executives",
  "scope": "Holding level only",
  "positions": [
   {
    "id": "ceo",
    "title": "Chief Executive Officer (CEO)",
    "responsibility": "Group leadership",
    "companyTypes": [
     "holding"
    ]
   },
   {
    "id": "cfo",
    "title": "Chief Financial Officer (CFO)",
    "responsibility": "Group finances",
    "companyTypes": [
     "holding"
    ]
   },
   {
    "id": "coo",
    "title": "Chief Operating Officer (COO)",
    "responsibility": "Group operations",
    "companyTypes": [
     "holding"
    ]
   },
   {
    "id": "cco",
    "title": "Chief Commercial Officer (CCO)",
    "responsibility": "Commercial strategy",
    "companyTypes": [
     "holding"
    ]
   },
   {
    "id": "chro",
    "title": "Chief Human Resources Officer (CHRO)",
    "responsibility": "Group personnel",
    "companyTypes": [
     "holding"
    ]
   },
   {
    "id": "cto",
    "title": "Chief Technical Officer (CTO)",
    "responsibility": "Technical strategy",
    "companyTypes": [
     "holding"
    ]
   },
   {
    "id": "cso",
    "title": "Chief Strategy Officer (CSO)",
    "responsibility": "Group development",
    "companyTypes": [
     "holding"
    ]
   },
   {
    "id": "csao",
    "title": "Chief Safety Officer (CSaO)",
    "responsibility": "Safety oversight",
    "companyTypes": [
     "holding"
    ]
   }
  ]
 },
 {
  "id": "airline",
  "title": "Company management",
  "scope": "Original airline and each airline subsidiary; specialist companies have their own management",
  "positions": [
   {
    "id": "managing_director",
    "title": "Managing Director",
    "responsibility": "Company leadership",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca",
     "lsg"
    ]
   },
   {
    "id": "ground_operations_manager",
    "title": "Ground Operations Manager",
    "responsibility": "Authorized station and airline-employed ground operations recruitment",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip"
    ]
   },
   {
    "id": "customer_service_manager",
    "title": "Customer Service Manager",
    "responsibility": "Authorized customer service staffing",
    "companyTypes": [
     "pax",
     "reg",
     "vip"
    ]
   },
   {
    "id": "hr_manager",
    "title": "HR Manager",
    "responsibility": "Authorized administrative staffing and personnel coordination",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca",
     "lsg"
    ]
   },
   {
    "id": "crew_staffing_manager",
    "title": "Crew & Staffing Manager",
    "responsibility": "Crew capacity, automatic rotations and authorized operational recruitment",
    "companyTypes": ["pax","reg","cgo","vip"]
   },
   {
    "id": "flight_operations_manager",
    "title": "Flight Operations Manager",
    "responsibility": "Flight operations and crew",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip"
    ]
   },
   {
    "id": "commercial_manager",
    "title": "Commercial Manager",
    "responsibility": "Commercial performance",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro"
    ]
   },
   {
    "id": "technical_manager",
    "title": "Technical Manager",
    "responsibility": "Fleet and technical oversight",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "aca",
     "lsg"
    ]
   },
   {
    "id": "cargo_operations_manager",
    "title": "Cargo Operations Manager",
    "responsibility": "Cargo operations",
    "companyTypes": [
     "cgo"
    ]
   },
   {
    "id": "maintenance_manager",
    "title": "Maintenance Manager",
    "responsibility": "Maintenance delivery",
    "companyTypes": [
     "mro"
    ]
   },
   {
    "id": "quality_manager",
    "title": "Quality Manager",
    "responsibility": "Maintenance quality",
    "companyTypes": [
     "mro"
    ]
   },
   {
    "id": "training_manager",
    "title": "Training Manager",
    "responsibility": "Academy training",
    "companyTypes": [
     "aca"
    ]
   },
   {
    "id": "chief_flight_instructor",
    "title": "Chief Flight Instructor",
    "responsibility": "Instructor supervision",
    "companyTypes": [
     "aca"
    ]
   },
   {
    "id": "asset_manager",
    "title": "Asset Manager",
    "responsibility": "Aircraft assets",
    "companyTypes": [
     "lsg"
    ]
   },
   {
    "id": "leasing_manager",
    "title": "Leasing Manager",
    "responsibility": "Lease portfolio",
    "companyTypes": [
     "lsg"
    ]
   }
  ]
 },
 {
  "id": "pilots",
  "title": "Pilot positions",
  "scope": "Individual career profiles planned",
  "positions": [
   {
    "id": "captain",
    "title": "Captain",
    "responsibility": "Aircraft commander",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip"
    ]
   },
   {
    "id": "first_officer",
    "title": "First Officer",
    "responsibility": "Co-pilot",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip"
    ]
   },
   {
    "id": "senior_first_officer",
    "title": "Senior First Officer",
    "responsibility": "Experienced co-pilot",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip"
    ]
   },
   {
    "id": "second_officer",
    "title": "Second Officer",
    "responsibility": "Additional junior pilot",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip"
    ]
   },
   {
    "id": "training_captain",
    "title": "Training Captain",
    "responsibility": "Pilot training",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "aca"
    ]
   },
   {
    "id": "flight_instructor",
    "title": "Flight Instructor",
    "responsibility": "Flight instruction",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "aca"
    ]
   },
   {
    "id": "examiner",
    "title": "Examiner",
    "responsibility": "Qualification assessment",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "aca"
    ]
   }
  ]
 },
 {
  "id": "cabin",
  "title": "Cabin crew and services",
  "scope": "Passenger-carrying companies",
  "positions": [
   {
    "id": "flight_attendant",
    "title": "Flight Attendant",
    "responsibility": "Cabin service and safety",
    "companyTypes": [
     "pax",
     "reg",
     "vip"
    ]
   },
   {
    "id": "cabin_supervisor",
    "title": "Cabin Supervisor",
    "responsibility": "Cabin crew coordination",
    "companyTypes": [
     "pax",
     "reg",
     "vip"
    ]
   },
   {
    "id": "purser",
    "title": "Purser",
    "responsibility": "Lead cabin service",
    "companyTypes": [
     "pax",
     "reg",
     "vip"
    ]
   },
   {
    "id": "cabin_service_coordinator",
    "title": "Cabin Service Coordinator",
    "responsibility": "Onboard service coordination",
    "companyTypes": [
     "pax",
     "reg",
     "vip"
    ]
   },
   {
    "id": "flight_catering_coordinator",
    "title": "Flight Catering Coordinator",
    "responsibility": "Catering supplier coordination",
    "companyTypes": [
     "pax",
     "reg",
     "vip"
    ]
   }
  ]
 },
 {
  "id": "operations",
  "title": "Flight operations",
  "scope": "Flight operators and training",
  "positions": [
   {
    "id": "flight_dispatcher",
    "title": "Flight Dispatcher",
    "responsibility": "Flight planning and release",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "aca"
    ]
   },
   {
    "id": "crew_scheduler",
    "title": "Crew Scheduler",
    "responsibility": "Crew rosters",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "aca"
    ]
   },
   {
    "id": "operations_controller",
    "title": "Operations Controller",
    "responsibility": "Operational monitoring",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip"
    ]
   }
  ]
 },
 {
  "id": "technical",
  "title": "Technical services",
  "scope": "Aircraft and maintenance companies",
  "positions": [
   {
    "id": "maintenance_engineer",
    "title": "Maintenance Engineer",
    "responsibility": "Engineering",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca",
     "lsg"
    ]
   },
   {
    "id": "aircraft_mechanic",
    "title": "Aircraft Mechanic",
    "responsibility": "Aircraft maintenance",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca"
    ]
   },
   {
    "id": "maintenance_technician",
    "title": "Maintenance Technician",
    "responsibility": "Technical inspections",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca"
    ]
   },
   {
    "id": "maintenance_planner",
    "title": "Maintenance Planner",
    "responsibility": "Maintenance planning",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca",
     "lsg"
    ]
   },
   {
    "id": "technical_records_specialist",
    "title": "Technical Records Specialist",
    "responsibility": "Technical records",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca",
     "lsg"
    ]
   },
   {
    "id": "avionics_technician",
    "title": "Avionics Technician",
    "responsibility": "Avionics maintenance",
    "companyTypes": [
     "mro"
    ]
   },
   {
    "id": "parts_materials_specialist",
    "title": "Parts & Materials Specialist",
    "responsibility": "Parts inventory",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca"
    ]
   },
   {
    "id": "aircraft_asset_specialist",
    "title": "Aircraft Asset Specialist",
    "responsibility": "Aircraft asset oversight",
    "companyTypes": [
     "lsg"
    ]
   }
  ]
 },
 {
  "id": "cargo",
  "title": "Cargo operations",
  "scope": "Cargo airline",
  "positions": [
   {
    "id": "cargo_operations_specialist",
    "title": "Cargo Operations Specialist",
    "responsibility": "Cargo business coordination",
    "companyTypes": [
     "cgo"
    ]
   }
  ]
 },
 {
  "id": "commercial",
  "title": "Commercial",
  "scope": "Company commercial activities",
  "positions": [
   {
    "id": "sales_agent",
    "title": "Sales Specialist",
    "responsibility": "Sales",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca",
     "lsg"
    ]
   },
   {
    "id": "marketing_specialist",
    "title": "Marketing Specialist",
    "responsibility": "Marketing",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca",
     "lsg"
    ]
   },
   {
    "id": "revenue_analyst",
    "title": "Revenue Management Analyst",
    "responsibility": "Revenue analysis",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip"
    ]
   },
   {
    "id": "network_planning_analyst",
    "title": "Network Planning Analyst",
    "responsibility": "Route planning",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip"
    ]
   },
   {
    "id": "leasing_specialist",
    "title": "Leasing Specialist",
    "responsibility": "Lease contracts",
    "companyTypes": [
     "lsg"
    ]
   }
  ]
 },
 {
  "id": "administration",
  "title": "Administration and compliance",
  "scope": "Company support",
  "positions": [
   {
    "id": "accountant",
    "title": "Accountant",
    "responsibility": "Accounting",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca",
     "lsg"
    ]
   },
   {
    "id": "hr_specialist",
    "title": "HR Specialist",
    "responsibility": "Human resources",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca",
     "lsg"
    ]
   },
   {
    "id": "admin_assistant",
    "title": "Administrative Assistant",
    "responsibility": "Administration",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca",
     "lsg"
    ]
   },
   {
    "id": "safety_compliance_specialist",
    "title": "Safety & Compliance Specialist",
    "responsibility": "Safety and compliance support",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca",
     "lsg"
    ]
   }
  ]
 },
 {
  "id": "customer",
  "title": "Customer service",
  "scope": "Company customer support",
  "positions": [
   {
    "id": "customer_support_agent",
    "title": "Customer Support Agent",
    "responsibility": "Customer support",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca",
     "lsg"
    ]
   }
  ]
 },
 {
  "id": "training",
  "title": "Training",
  "scope": "Crew and technical training",
  "positions": [
   {
    "id": "cabin_crew_instructor",
    "title": "Cabin Crew Instructor",
    "responsibility": "Cabin training",
    "companyTypes": [
     "pax",
     "reg",
     "vip",
     "aca"
    ]
   },
   {
    "id": "training_coordinator",
    "title": "Training Coordinator",
    "responsibility": "Training administration",
    "companyTypes": [
     "pax",
     "reg",
     "cgo",
     "vip",
     "mro",
     "aca"
    ]
   }
  ]
 }
].map(group=>Object.freeze({...group,positions:Object.freeze(group.positions.map(position=>Object.freeze({...position,companyTypes:Object.freeze(position.companyTypes)})))})));
export const STAFF_SECTIONS=Object.freeze([
 Object.freeze({id:'management',label:'Board & Management',groups:Object.freeze(['holding','airline'])}),
 Object.freeze({id:'pilots',label:'Pilots',groups:Object.freeze(['pilots'])}),
 Object.freeze({id:'other',label:'Other Staff',groups:Object.freeze(['cabin','operations','technical','cargo','commercial','administration','customer','training'])})
]);
export function staffPositionEligible(positionId,companyType){
 const position=STAFF_POSITION_GROUPS.flatMap(group=>group.positions).find(p=>p.id===positionId);
 return !!position&&(companyType==='all'||position.companyTypes.includes(companyType));
}
const staffTypeOptions=()=>'<option value="all">All company types (reference)</option>'+STAFF_COMPANY_TYPES.map(t=>'<option value="'+t.id+'">'+t.label+'</option>').join('');
export function staffEligibilityReferenceMarkup(){
 return '<details class="staff-eligibility-reference"><summary>ⓘ Position eligibility by company type</summary><p class="hint">✓ = applicable position. — = not applicable. This is a game design catalogue, not a list of mandatory hires. Future subsidiary types are shown for reference only. Airport-provided ramp, baggage, check-in, gate, cleaning and handling services are covered separately.</p>'+
 '<div class="fleet-table-scroll"><table class="salary-planning-table staff-eligibility-table" aria-label="Staff position eligibility by company type"><thead><tr><th scope="col">Position</th>'+STAFF_COMPANY_TYPES.map(t=>'<th scope="col" title="'+t.label+'">'+t.code+'</th>').join('')+'</tr></thead><tbody>'+
 STAFF_POSITION_GROUPS.map(g=>'<tr><th scope="rowgroup" colspan="'+(STAFF_COMPANY_TYPES.length+1)+'">'+g.title+'</th></tr>'+g.positions.map(p=>'<tr><th scope="row">'+p.title+'</th>'+STAFF_COMPANY_TYPES.map(t=>'<td aria-label="'+(p.companyTypes.includes(t.id)?'Applicable':'Not applicable')+'">'+(p.companyTypes.includes(t.id)?'✓':'—')+'</td>').join('')+'</tr>').join('')).join('')+
 '</tbody></table></div><p class="hint">'+STAFF_COMPANY_TYPES.map(t=>t.code+' = '+t.label).join(' · ')+'</p></details>';
}
const navigationSalaryLink=()=>'<div class="workspace-actions">'+button('salary-management','Salary Management')+'</div>';
export function staffCatalogueMarkup(){
 const groupMarkup=group=>'<section class="staff-position-group" data-staff-group="'+group.id+'"><h3>'+group.title+'</h3><p class="hint">'+group.scope+'</p><div class="workspace-task-list">'+
 group.positions.map(position=>'<div data-staff-position="'+position.id+'"><strong>'+position.title+'</strong><span>'+position.responsibility+'</span></div>').join('')+'</div></section>';
 return '<label class="workspace-label">Company type<select id="staff-company-type">'+staffTypeOptions()+'</select></label>'+staffEligibilityReferenceMarkup()+'<p class="hint">Initial staff structure. Position definitions are provisional; hiring, salaries, staffing requirements and career mechanics are not activated here.</p>'+
 '<div class="workspace-quick-links" role="group" aria-label="Staff sections">'+STAFF_SECTIONS.map((section,index)=>'<button type="button" class="'+(index===0?'primary':'secondary')+'" data-staff-section="'+section.id+'" aria-pressed="'+(index===0)+'" aria-controls="staff-section-'+section.id+'">'+section.label+'</button>').join('')+'</div>'+
 STAFF_SECTIONS.map((section,index)=>'<section id="staff-section-'+section.id+'" data-staff-section-panel="'+section.id+'"'+(index===0?'':' hidden')+'>'+
 (section.id==='management'?'<p class="hint">Holding executives belong to the holding only. The original airline and every airline subsidiary have their own airline management positions.</p>':section.id==='pilots'?'<p class="hint">Individual profiles, flight hours, aircraft qualifications, employment history and career progression will be defined in a later phase.</p>':'<p class="hint">Department and station roles. Employee counts, hiring and staffing rules will be defined later.</p>')+
 section.groups.map(id=>groupMarkup(STAFF_POSITION_GROUPS.find(group=>group.id===id))).join('')+'</section>').join('');
}
// Salary planning is deliberately non-persistent until employment mechanics exist.
export function previewStaffSalary(base,percent){
 if(base===null||base===undefined||String(base).trim()===''||percent===null||percent===undefined||String(percent).trim()==='')return null;
 const amount=Number(base),change=Number(percent);
 if(!Number.isFinite(amount)||amount<0||amount>1000000||!Number.isFinite(change)||change< -100||change>1000)return null;
 return Math.round(amount*(1+change/100)*100)/100;
}
export function salaryManagementMarkup(){
 const rows=STAFF_POSITION_GROUPS.flatMap(group=>group.positions.map(position=>{
  const category=STAFF_SECTIONS.find(section=>section.groups.includes(group.id)).id;
  return '<tr data-salary-row="'+position.id+'" data-salary-category="'+category+'" data-salary-scope="'+(group.id==='holding'?'holding':'airline')+'">'+
   '<td><strong>'+position.title+'</strong><br><span class="hint">'+group.title+'</span></td>'+
   '<td><input type="number" min="0" max="1000000" step="0.01" data-salary-base aria-label="Illustrative monthly salary for '+position.title+'" placeholder="Enter USD"></td>'+
   '<td><input type="number" min="-100" max="1000" step="0.1" value="0" data-salary-adjustment aria-label="Percentage adjustment for '+position.title+'"></td>'+
   '<td data-salary-result>—</td></tr>';
 })).join('');
 return '<p class="hint">Salary planning preview only. Enter illustrative monthly salaries; no employment contracts, real payroll or game balances are changed. The catalogue is shared with Staff &amp; Management.</p>'+
 staffEligibilityReferenceMarkup()+'<div class="workspace-money-grid">'+
 '<label class="workspace-label">Company type<select id="salary-scope">'+staffTypeOptions()+'</select></label>'+
 '<label class="workspace-label">Staff category<select id="salary-category"><option value="all">All positions</option><option value="management">Board &amp; Management</option><option value="pilots">Pilots</option><option value="other">Other Staff</option></select></label>'+
 '<label class="workspace-label">Bulk adjustment (%)<input id="salary-bulk-percent" type="number" min="-100" max="1000" step="0.1" value="5"></label></div>'+
 '<div class="workspace-actions"><button id="salary-apply-preview" type="button" class="primary">Apply to displayed positions</button><button id="salary-reset-preview" type="button" class="secondary">Reset adjustments</button></div>'+
 '<p id="salary-preview-status" class="hint" role="status" aria-live="polite">Position adjustments are editable individually. Individual employee contracts and actual company payroll will be connected later.</p>'+
 '<div class="fleet-table-scroll"><table class="salary-planning-table" aria-label="Monthly salary planning by position"><thead><tr><th scope="col">Position</th><th scope="col">Illustrative salary (USD/month)</th><th scope="col">Adjustment (%)</th><th scope="col">New salary (USD/month)</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
}
const pages=Object.freeze({
 'fleet-crew-capacity':crewCapacityMarkup,
 'management-responsibilities':managementResponsibilitiesMarkup,
 'airline':()=>card('Company identity',
   '<div class="detail-row"><span>Airline</span><strong id="office-airline">Not created</strong></div>'+
   '<div class="detail-row"><span>ICAO airline code</span><strong id="office-icao">-</strong></div>'+
   '<div class="detail-row"><span>IATA airline code</span><strong id="office-iata">-</strong></div>'+
   '<div class="detail-row"><span>World</span><strong id="office-world">-</strong></div>'+
   '<div class="detail-row"><span>Home airport</span><strong id="office-home">-</strong></div>'+
   '<div class="detail-row"><span>Available cash</span><strong id="office-cash">-</strong></div>'+
   small('Airline name, ICAO/IATA codes and home airport remain fixed to protect company identity and existing game operations.'),
   'AIRLINE IDENTITY')+
   card('Airline logo',
    '<div class="manage-airline-logo-layout">'+
    '<div class="manage-airline-logo-frame"><img id="manage-airline-logo-preview" alt="Current airline logo" hidden>'+
    '<span id="manage-airline-logo-placeholder">No logo uploaded</span></div>'+
    '<div class="manage-airline-logo-control">'+
    '<label for="manage-airline-logo-file">Replace company logo</label>'+
    '<input id="manage-airline-logo-file" type="file" accept="image/png,image/jpeg,image/webp">'+
    '<p class="hint">PNG, JPG or WebP up to 6 MB. Converted to WebP (max 1 MB). The new logo replaces the old file.</p>'+
    '<button class="primary" type="button" id="manage-airline-logo-save" disabled>Save new logo</button>'+
    '<p id="manage-airline-logo-status" class="hint" role="status" aria-live="polite"></p>'+
    '</div></div>',
    'COMPANY BRANDING')+
   card('Public airline presentation',
    '<p>A future airline homepage will be visible to other players. This editor is not active yet.</p>'+
    '<div class="workspace-task-list">'+
    '<div><strong>Company profile</strong><span>Name, logo, headquarters, country and short description</span></div>'+
    '<div><strong>Operational overview</strong><span>Verified fleet, passenger totals, destinations and newest routes</span></div>'+
    '<div><strong>Optional gallery</strong><span>Aircraft photos managed by the airline owner</span></div></div>'+
    '<p class="hint">The public page will use actual game data. Manager hometown, email and other personal account information remain private.</p>',
    'FUTURE FEATURE'),
  'fleet':()=>card('Fleet inventory',"<div class=\"workspace-kpis fleet-summary-kpis\">\n<div><span>Owned aircraft</span><strong id=\"fleet-owned-count\">—</strong></div>\n<div><span>Leased aircraft</span><strong id=\"fleet-leased-count\">—</strong></div>\n<div><span>Fleet status</span><strong id=\"fleet-real-status\">Not loaded</strong></div></div>\n<details id=\"fleet-transfer-notices\" hidden><summary id=\"fleet-transfer-notice-count\">Transfer notifications</summary><ul id=\"fleet-transfer-notice-list\"></ul></details><div id=\"crew-fleet-alert\" class=\"hint\" role=\"status\" aria-live=\"polite\"></div>\n<div class=\"fleet-filter-bar\"><label>Search<input id=\"fleet-filter-search\" type=\"search\" placeholder=\"Aircraft or registration\"></label><label>Status<select id=\"fleet-filter-status\"></select></label><label>Ownership<select id=\"fleet-filter-ownership\"></select></label><label>Location<select id=\"fleet-filter-location\"></select></label><label>Group<select id=\"fleet-filter-group\"></select></label><button type=\"button\" class=\"secondary\" id=\"fleet-filter-clear\">Clear filters</button></div><div class=\"fleet-group-bar\"><label>Manage groups<select id=\"fleet-group-manage\"></select></label><label>Group name<input id=\"fleet-group-name\" maxlength=\"40\" placeholder=\"e.g. Long haul\"></label><button type=\"button\" class=\"secondary\" id=\"fleet-group-add\">Create</button><button type=\"button\" class=\"secondary\" id=\"fleet-group-rename\">Rename</button><button type=\"button\" class=\"secondary\" id=\"fleet-group-remove\">Remove</button><span id=\"fleet-group-feedback\" class=\"hint\" role=\"status\">Groups saved in this browser.</span></div><div class=\"fleet-table-scroll\">\n<div class=\"fleet-inventory-table\" role=\"table\" aria-label=\"Owned and leased aircraft\">\n<div class=\"fleet-inventory-row fleet-inventory-head\" role=\"row\"><span role=\"columnheader\">Aircraft / registration</span><span role=\"columnheader\" title=\"Economy – Business – First Class\">Passenger seats</span><span role=\"columnheader\">Cargo</span><span role=\"columnheader\">Current location</span><span role=\"columnheader\">Status</span><span role=\"columnheader\">Ownership</span><span role=\"columnheader\">Group</span><span role=\"columnheader\">Actions</span></div>\n<div id=\"fleet-owned-aircraft\" class=\"fleet-inventory-body\" role=\"rowgroup\" aria-live=\"polite\">Loading verified fleet...</div>\n</div></div><div class=\"fleet-pagination\"><button id=\"fleet-page-prev\" type=\"button\" class=\"secondary\">Previous</button><span id=\"fleet-page-label\" aria-live=\"polite\"></span><button id=\"fleet-page-next\" type=\"button\" class=\"secondary\">Next</button></div><p id=\"fleet-delivery-feedback\" class=\"hint\" role=\"status\" aria-live=\"polite\"></p>\n<div class=\"fleet-toolbar\"><button type=\"button\" class=\"secondary\" data-workspace-go=\"aircraft-market\">View market offers</button><button type=\"button\" class=\"secondary\" data-workspace-go=\"maintenance\">Maintenance planning</button></div>",'AIRCRAFT FLEET'),
 'fleet-aircraft':()=>card('Aircraft details',`<div class="fleet-profile-heading"><div class="fleet-detail-back"><button type="button" class="route-text-action" data-workspace-go="fleet">← Back to my fleet</button></div><div class="fleet-profile-title"><h3 id="fleet-detail-name">Select an aircraft</h3><p id="fleet-detail-subtitle" class="hint"></p></div></div>
<div class="fleet-aircraft-profile-top">
  <div class="fleet-aircraft-identity-panel">
    <section class="fleet-detail-section"><h4>Registration and status</h4><div class="fleet-detail-grid"><div class="fleet-detail-row"><span>Aircraft registration</span><strong id="fleet-detail-registration">—</strong></div>
<div class="fleet-detail-row"><span>Ownership</span><strong id="fleet-detail-ownership">—</strong></div>
<div class="fleet-detail-row"><span>Configuration</span><div class="fleet-configuration-value"><strong id="fleet-detail-configuration">—</strong><button id="fleet-configuration-change" type="button" class="secondary fleet-configuration-change-button" disabled>Change configuration</button><button id="fleet-view-cabin" type="button" class="secondary fleet-configuration-change-button" disabled>View cabin</button></div></div>
<div class="fleet-detail-row"><span>Cabin / seat condition</span><strong id="fleet-detail-cabin-condition">—</strong></div>
<div class="fleet-detail-row"><span>Current location / delivery</span><div><strong id="fleet-detail-location">—</strong></div></div>
</div></section>
    <div class="fleet-nickname-editor">
      <label class="workspace-label" for="fleet-detail-nickname">Aircraft nickname (optional)</label>
      <div class="fleet-nickname-controls">
        <input id="fleet-detail-nickname" type="text" maxlength="40" autocomplete="off" placeholder="Give this aircraft a nickname">
        <button id="fleet-detail-save" type="button" class="primary">Save nickname</button>
      </div>
      <p class="hint">Nickname and image belong only to this aircraft. Its official model and registration do not change.</p>
      <p id="fleet-detail-feedback" class="hint" role="status" aria-live="polite"></p>
    </div>
  </div>
<section id="fleet-operational-reliability" class="fleet-maintenance-preview" aria-label="Aircraft operational reliability">
 <h4>Operational reliability</h4>
 <div class="fleet-detail-grid">
  <div class="fleet-detail-row"><span>Aircraft condition</span><strong id="fleet-reliability-condition">—</strong></div>
  <div class="fleet-detail-row"><span>Actual utilization (last 24h)</span><strong id="fleet-reliability-utilization">—</strong></div>
  <div class="fleet-detail-row"><span>Operational reliability</span><strong id="fleet-reliability-rating">—</strong></div>
  <div class="fleet-detail-row"><span>Estimated technical-delay risk</span><strong id="fleet-reliability-risk">—</strong></div>
 </div>
 <p id="fleet-reliability-notice" class="hint" role="status" aria-live="polite"></p>
</section>

</div>
<dialog id="fleet-configuration-dialog" class="fleet-configuration-dialog" aria-labelledby="fleet-configuration-dialog-heading">
  <div class="fleet-configuration-dialog-inner">
    <div class="fleet-configuration-dialog-title">
      <h3 id="fleet-configuration-dialog-heading">Change aircraft configuration</h3>
      <button type="button" class="secondary" id="fleet-configuration-close" aria-label="Close configuration options">Close</button>
    </div>
    <p id="fleet-configuration-aircraft-label" class="hint"></p>
    <p id="fleet-configuration-load-status" class="hint" role="status" aria-live="polite">Loading company configurations...</p>
    <div class="fleet-configuration-current-summary">
      <div class="fleet-detail-row"><span>Current configuration</span><strong id="fleet-configuration-current">—</strong></div>
      <div class="fleet-detail-row"><span>Current seat condition</span><strong id="fleet-configuration-current-condition">—</strong></div>
    </div>
    <label class="workspace-label" for="fleet-configuration-choice">New configuration</label>
    <select id="fleet-configuration-choice" disabled><option value="">Loading...</option></select>
    <div id="fleet-configuration-preview" class="fleet-configuration-preview" aria-live="polite"></div>
    <label class="workspace-label" for="fleet-configuration-facility">Refit facility</label>
    <select id="fleet-configuration-facility" disabled><option value="">No confirmed refit appointment</option></select>
    <div class="fleet-refit-datetime">
      <div><label class="workspace-label" for="fleet-configuration-date">Refit start date (game UTC)</label><select id="fleet-configuration-date" required><option value="">Select date</option></select></div>
      <div><label class="workspace-label" for="fleet-configuration-time">Start time (UTC)</label><select id="fleet-configuration-time" required><option value="">Select time</option></select></div>
    </div>
    <p id="fleet-configuration-slot-status" class="hint" role="status" aria-live="polite"></p>
    <div id="fleet-configuration-conflicts" class="fleet-refit-conflicts" hidden>
      <strong id="fleet-configuration-conflict-heading">Booking unavailable</strong>
      <p id="fleet-configuration-conflict-message" role="status" aria-live="polite"></p>
      <ul id="fleet-configuration-conflict-routes"></ul>
      <button type="button" class="route-text-action" id="fleet-configuration-go-routes" hidden>Open My routes</button>
    </div>
    <div id="fleet-configuration-replacement-warning" class="fleet-seat-replacement-warning" hidden><p id="fleet-configuration-replacement-message"></p><label><input id="fleet-configuration-acknowledge" type="checkbox"> I confirm that I want to replace the existing seats.</label></div>
    <div class="fleet-configuration-dialog-actions profile-action-footer">
      <button type="button" class="primary" id="fleet-configuration-confirm" disabled>Change aircraft configuration</button>
    </div>
    <p id="fleet-configuration-feedback" class="hint" role="status" aria-live="polite"></p>
  </div>
</dialog>

<div class="fleet-profile-facts-columns"><div class="fleet-profile-facts-left"><section class="fleet-detail-section"><h4>Airframe condition and usage</h4><div class="fleet-detail-grid"><div class="fleet-detail-row"><span>Individual aircraft manufacture year</span><strong id="fleet-detail-manufacture-year">—</strong></div>
<div class="fleet-detail-row"><span>Individual aircraft age</span><strong id="fleet-detail-aircraft-age">—</strong></div>
<div class="fleet-detail-row"><span>Verified condition</span><strong id="fleet-detail-condition">—</strong></div>
<div class="fleet-detail-row"><span>Tracked flight hours</span><strong id="fleet-detail-flight-hours">—</strong></div>
<div class="fleet-detail-row"><span>Tracked flight cycles</span><strong id="fleet-detail-flight-cycles">—</strong></div>
<div class="fleet-detail-row"><span>Tracking started</span><strong id="fleet-detail-tracking-start">—</strong></div>
<div class="fleet-detail-row"><span>Added to fleet</span><strong id="fleet-detail-fleet-added">—</strong></div></div></section>
<section class="fleet-detail-section"><h4>Aircraft acquisition and operating costs</h4><div class="fleet-detail-grid"><div class="fleet-detail-row"><span>Acquisition type</span><strong id="fleet-detail-acquisition-type">—</strong></div>
<div class="fleet-detail-row"><span>Recorded acquisition date</span><strong id="fleet-detail-acquisition-date">—</strong></div>
<div class="fleet-detail-row"><span>Recorded upfront payment</span><strong id="fleet-detail-upfront">—</strong></div>
<div class="fleet-detail-row"><span>Recorded monthly lease amount</span><strong id="fleet-detail-monthly-lease">—</strong></div>
<div class="fleet-detail-row"><span>Recorded lease contract</span><strong id="fleet-detail-contract-months">—</strong></div>
<div class="fleet-detail-row"><span>Current individual aircraft market value</span><strong id="fleet-detail-market-value">—</strong></div>
<div class="fleet-detail-row"><span>Verified operating cost per flight</span><strong id="fleet-detail-operating-cost">—</strong></div></div></section>
</div><div class="fleet-profile-facts-right"><section class="fleet-detail-section"><h4>Aircraft technical specifications</h4><div class="fleet-detail-grid"><div class="fleet-detail-row"><span>Model family</span><strong id="fleet-detail-family">—</strong></div>
<div class="fleet-detail-row"><span>Passenger seats (model reference)</span><strong id="fleet-detail-seats">—</strong></div>
<div class="fleet-detail-row"><span>Cargo capacity (model reference)</span><strong id="fleet-detail-cargo">—</strong></div>
<div class="fleet-detail-row"><span>Model engine option</span><strong id="fleet-detail-engine">—</strong></div>
<div class="fleet-detail-row"><span>Model production years</span><strong id="fleet-detail-production-years">—</strong></div>
<div class="fleet-detail-row"><span>Reference crew required</span><strong id="fleet-detail-crew">—</strong></div>
<div class="fleet-detail-row"><span>Cruise speed (reference)</span><strong id="fleet-detail-cruise-speed">—</strong></div>
<div class="fleet-detail-row"><span>Estimated cruise fuel burn</span><strong id="fleet-detail-fuel-burn">—</strong></div>
<div class="fleet-detail-row"><span>Fuel tank capacity (game reference)</span><strong id="fleet-detail-fuel-tank">—</strong></div>
<div class="fleet-detail-row"><span>Fuel consumption evidence</span><strong id="fleet-detail-fuel-evidence">—</strong></div>
<div class="fleet-detail-row"><span>Fuel type</span><strong id="fleet-detail-fuel-type">—</strong></div>
<div class="fleet-detail-row"><span>Range (reference)</span><strong id="fleet-detail-range">—</strong></div>
<div class="fleet-detail-row"><span>Maximum takeoff weight</span><strong id="fleet-detail-mtow">—</strong></div>
<div class="fleet-detail-row"><span>Maximum landing weight</span><strong id="fleet-detail-mlw">—</strong></div>
<div class="fleet-detail-row"><span>Wingspan</span><strong id="fleet-detail-wingspan">—</strong></div>
<div class="fleet-detail-row"><span>Aircraft length</span><strong id="fleet-detail-length">—</strong></div>
<div class="fleet-detail-row"><span>Aircraft height</span><strong id="fleet-detail-height">—</strong></div>
<div class="fleet-detail-row"><span>Takeoff runway (reference)</span><strong id="fleet-detail-takeoff-runway">—</strong></div>
<div class="fleet-detail-row"><span>Landing runway (reference)</span><strong id="fleet-detail-landing-runway">—</strong></div>
</div></section></div></div>

<section id="fleet-next-flights" class="fleet-maintenance-preview" aria-label="Next 10 scheduled flights"><h3>Next 10 scheduled flights</h3><div id="fleet-next-flights-content" aria-live="polite">Loading verified flight schedule…</div></section>
<section id="fleet-flight-history" class="fleet-maintenance-preview" aria-label="Last 10 flights"><h3>Last 10 flights</h3><div id="fleet-flight-history-content" aria-live="polite">Loading verified flight history…</div></section>
<section id="fleet-transfer-plan" class="fleet-maintenance-preview fleet-transfer-panel" hidden>
 <h3>Aircraft transfer</h3>
 <div id="fleet-transfer-controls" hidden>
 <div class="workspace-actions"><label>Find destination airport<input type="search" id="fleet-transfer-search" maxlength="60" placeholder="Airport name or code"></label><button type="button" class="secondary" id="fleet-transfer-find">Search</button></div>
 <div class="workspace-actions"><label>Destination<select id="fleet-transfer-destination" aria-label="Transfer destination"></select></label><button type="button" class="secondary" id="fleet-transfer-save">Save destination</button><button type="button" class="primary" id="fleet-transfer-confirm">Start transfer now</button></div>
 <p id="fleet-transfer-feedback" role="status" aria-live="polite" class="hint"></p>
 </div>
 <details class="fleet-transfer-info"><summary>Transfer details</summary>
 <p id="fleet-detail-acquisition-transfer" class="hint" hidden></p>
 <p id="fleet-transfer-planning-status" class="hint" aria-live="polite"></p>
 <p id="fleet-transfer-review" class="hint"></p>
 </details><p id="fleet-transfer-booking-status" class="hint" aria-live="polite"></p>
 </section>
<section id="fleet-maintenance-preview" class="fleet-maintenance-preview" aria-label="Aircraft maintenance cycle" aria-live="polite">Maintenance information loads when you open this aircraft.</section>
  <section class="fleet-aircraft-image-panel" aria-label="Aircraft photo or livery">
    <details id="fleet-aircraft-picture-disclosure" class="fleet-aircraft-picture-disclosure">
      <summary class="fleet-aircraft-picture-summary"><span>Aircraft picture and livery</span><span class="fleet-aircraft-picture-chevron" aria-hidden="true"></span></summary>
      <div class="fleet-aircraft-picture-content">
    <div class="fleet-aircraft-image-frame">
      <img id="fleet-aircraft-image" alt="Current aircraft photo or custom livery" hidden>
      <p id="fleet-aircraft-image-empty" class="hint">Aircraft image unavailable</p>
    </div>
    <div class="fleet-aircraft-image-actions">
      <label class="workspace-label" for="fleet-aircraft-image-file">Aircraft picture or livery (only this airplane)</label>
      <input id="fleet-aircraft-image-file" type="file" accept="image/png,image/jpeg,image/webp" aria-describedby="fleet-aircraft-image-help">
      <div class="fleet-aircraft-image-buttons">
        <button id="fleet-aircraft-image-save" type="button" class="primary" disabled>Save this aircraft image</button>
        <button id="fleet-aircraft-image-reset" type="button" class="secondary" disabled>Use standard picture</button>
      </div>
      <p id="fleet-aircraft-image-help" class="hint">PNG, JPG or WebP up to 6 MB. Your uploaded image is private and applies only to this registered aircraft.</p>
      <p id="fleet-aircraft-image-status" class="hint" role="status" aria-live="polite"></p>
    </div>
      </div>
    </details>
  </section>
<section id="fleet-storage-panel" class="fleet-detail-section" hidden>
 <h4>Long-term aircraft storage</h4>
 <p id="fleet-storage-release-note" class="hint" role="status">Storage actions are not released yet.</p>
 <div class="fleet-detail-grid">
 <div class="fleet-detail-row"><span>Storage status</span><strong id="fleet-storage-state">—</strong></div>
 <div class="fleet-detail-row"><span>Storage airport</span><strong id="fleet-storage-airport">—</strong></div>
 <div class="fleet-detail-row"><span>Stored since</span><strong id="fleet-storage-started">—</strong></div>
 <div class="fleet-detail-row"><span>Monthly storage fee</span><strong id="fleet-storage-monthly">—</strong></div>
 <div class="fleet-detail-row"><span>Outstanding storage fees</span><strong id="fleet-storage-arrears">—</strong></div>
 <div class="fleet-detail-row"><span>Next payment date (game)</span><strong id="fleet-storage-due">—</strong></div>
 <div class="fleet-detail-row"><span>Pending relocation</span><strong id="fleet-storage-flight">—</strong></div>
 </div>

 <dialog id="fleet-storage-dialog" class="fleet-configuration-dialog" aria-labelledby="fleet-storage-dialog-title">
 <div class="fleet-configuration-dialog-inner">
 <div class="fleet-configuration-dialog-title"><h3 id="fleet-storage-dialog-title">Storage relocation preview</h3><button type="button" class="secondary" id="fleet-storage-close">Close</button></div>
 <p id="fleet-storage-planning-origin" class="hint"></p>
 <label class="workspace-label" for="fleet-storage-search">Search destination airport</label>
 <div class="workspace-actions"><input id="fleet-storage-search" type="search" maxlength="80" placeholder="Airport name or code"><button type="button" class="secondary" id="fleet-storage-search-button">Search</button></div>
 <label class="workspace-label" for="fleet-storage-destination">Destination airport</label>
 <select id="fleet-storage-destination" disabled><option value="">Select an airport</option></select>
 <label class="workspace-label" for="fleet-storage-departure">Departure (UTC, game time)</label>
 <input id="fleet-storage-departure" type="datetime-local" step="60">
 <div class="workspace-actions"><button type="button" class="secondary" id="fleet-storage-quote" disabled>Calculate relocation cost</button></div>
 <p id="fleet-storage-planning-feedback" class="hint" role="status" aria-live="polite"></p>
 <div id="fleet-storage-quote-result" class="fleet-detail-grid" aria-live="polite"></div>
 <button type="button" class="primary" disabled id="fleet-storage-book">Confirm relocation booking</button>
 <p class="hint">Preview does not reserve slots or charge money. Confirmation requires verified operational clearance.</p>
 </div></dialog>
 <p class="hint">Unlimited storage duration. A physical relocation flight is required; creating a request alone does not change aircraft location or status.</p>
 <details><summary>Storage history</summary><div id="fleet-storage-history" class="hint">Storage history unavailable.</div></details>
</section>
<section id="fleet-profile-actions" class="fleet-detail-section" hidden aria-label="Aircraft actions">
 <p id="fleet-storage-booking-feedback" class="hint" role="status" aria-live="polite"></p>
 <p id="fleet-action-availability" class="hint" role="status" aria-live="polite">Checking aircraft availability…</p>
 <div class="workspace-actions profile-action-footer">
  <button type="button" class="secondary profile-action-button" id="fleet-store-aircraft" disabled>Store aircraft</button>
  <button type="button" class="secondary profile-action-button" id="fleet-reactivate-aircraft" disabled>Reactivate aircraft</button>
  <button type="button" class="secondary profile-action-button" id="fleet-sell-aircraft" disabled>Sell aircraft</button>
  <button type="button" class="secondary profile-action-button" id="fleet-scrap-aircraft" disabled>Scrap aircraft</button>
  <button type="button" class="secondary profile-action-button" id="fleet-end-lease" disabled>Cancel leasing</button>
 </div>
</section>`,'AIRCRAFT PROFILE'),
 'aircraft-new-orders':()=>card('New factory aircraft orders',"<p class=\"hint\">Select a current-production aircraft and its cabin or cargo configuration. Delivery depends on available factory stock and manufacturer orders.</p>\n<p id=\"market-state\" class=\"workspace-state\" role=\"status\">Loading factory catalog…</p>\n<div class=\"aircraft-market-filter-grid\" aria-label=\"Choose new aircraft\">\n<label>Manufacturer<select id=\"new-maker\"><option value=\"\">Choose manufacturer</option></select></label>\n<label>Family<select id=\"new-family\" disabled><option value=\"\">Choose family</option></select></label>\n<label>Model<select id=\"new-model\" disabled><option value=\"\">Choose model</option></select></label>\n<label>Configuration<select id=\"new-configuration\" disabled><option value=\"\">Choose configuration</option></select></label>\n<label>Payment<select id=\"new-payment\"><option value=\"cash\">Pay cash</option><option value=\"credit\">Buy on credit (preview)</option><option value=\"lease\">Lease (not yet active)</option></select></label><label id=\"new-credit-term-label\" hidden>Repayment period<select id=\"new-credit-term\"><option value=\"12\">12 months</option><option value=\"24\">24 months</option><option value=\"36\">36 months</option><option value=\"60\" selected>60 months</option><option value=\"120\">120 months</option></select></label><label>Quantity<input id=\"new-cash-quantity\" type=\"number\" value=\"1\" min=\"1\" max=\"10\" step=\"1\" disabled></label>\n</div>\n<div id=\"new-aircraft-quote\" class=\"aircraft-market-quote\" role=\"status\" aria-live=\"polite\">Choose manufacturer, family, model and configuration to see prices and delivery.</div>\n<section id=\"factory-lease-budget\" class=\"aircraft-market-quote factory-lease-budget\" aria-label=\"Lease budget preview\" hidden>\n<h3>Lease budget preview</h3><p class=\"hint\">Planning only. No reservation, order or payment is created.</p>\n<label>Aircraft quantity <input id=\"factory-lease-quantity\" type=\"number\" min=\"1\" max=\"10\" step=\"1\" value=\"1\"></label>\n<div id=\"factory-lease-budget-details\" aria-live=\"polite\"></div>\n</section>\n<div id=\"new-aircraft-crew-preview\" class=\"aircraft-market-quote\" role=\"status\" aria-live=\"polite\">Select an aircraft to see crew requirements.</div>\n<div id=\"factory-cabin-customizer\" class=\"factory-cabin-customizer\" aria-label=\"Factory cabin preview\"></div>\n<div class=\"workspace-actions aircraft-market-actionbar\"><button type=\"button\" id=\"new-aircraft-view-cabin\" class=\"route-text-action\" disabled>View default cabin layout</button></div>\n<div class=\"workspace-actions aircraft-market-actionbar\">\n<button type=\"button\" class=\"primary aircraft-market-compact-button\" id=\"market-acquire\" disabled>Confirm cash order</button>\n<button type=\"button\" class=\"secondary aircraft-market-compact-button\" data-workspace-go=\"fleet\">My fleet</button>\n<button type=\"button\" class=\"secondary aircraft-market-compact-button\" data-workspace-go=\"aircraft-market\">Used aircraft market</button>\n</div>\n<p id=\"market-feedback\" class=\"hint\" role=\"status\" aria-live=\"polite\"></p>\n<p class=\"hint\">Aircraft prices are game estimates, not manufacturer offers. Cash, lease and credit orders require separate backend authorization.</p>\n<div id=\"market-offers\" hidden></div><select id=\"market-offer-select\" hidden aria-label=\"Selected server offer\"><option value=\"\"></option></select>",'NEW AIRCRAFT'),
 'aircraft-market':()=>card('Used aircraft auctions',"<section id=\"used-aircraft-profile\" class=\"used-aircraft-profile\" role=\"region\" aria-label=\"Selected used aircraft details\" hidden></section>\n<p class=\"hint\">Every offer represents one fictional game aircraft. You can filter by manufacturer, family, model and configuration. Sellers are fictional market companies until player-to-player trading is enabled.</p>\n<p id=\"used-market-state\" class=\"workspace-state\" role=\"status\" aria-live=\"polite\">Loading used-aircraft listings…</p>\n<div class=\"aircraft-market-filter-grid\" aria-label=\"Filter used aircraft\">\n<label>Manufacturer<select id=\"used-maker\"><option value=\"\">All manufacturers</option></select></label>\n<label>Family<select id=\"used-family\"><option value=\"\">All families</option></select></label>\n<label>Model<select id=\"used-model\"><option value=\"\">All models</option></select></label>\n<label>Configuration<select id=\"used-configuration\"><option value=\"\">All configurations</option></select></label>\n</div>\n<div class=\"aircraft-market-search-row\">\n<label>Search<input id=\"used-market-search\" type=\"search\" maxlength=\"60\" autocomplete=\"off\" placeholder=\"Aircraft or seller\"></label>\n<label>Offer type<select id=\"used-market-mode\"><option value=\"all\">All listings</option><option value=\"purchase\">Purchase</option><option value=\"lease\">Leasing</option></select></label>\n<label>Payment method<select id=\"used-market-payment\"><option value=\"cash\">Cash (purchase auction)</option><option value=\"credit\">Credit (not yet active)</option><option value=\"lease\">Leasing (not yet active)</option></select></label>\n<div class=\"aircraft-market-search-actions\">\n<button id=\"used-market-find\" type=\"button\" class=\"secondary aircraft-market-compact-button\">Search</button>\n<button id=\"used-market-refresh\" type=\"button\" class=\"secondary aircraft-market-compact-button\">Refresh</button>\n</div></div>\n<div id=\"used-market-lots\" class=\"used-market-list\" role=\"list\" aria-live=\"polite\"></div>\n<div class=\"used-market-pagination\">\n<button id=\"used-market-prev\" type=\"button\" class=\"secondary aircraft-market-compact-button\" disabled>Previous</button>\n<span id=\"used-market-page\">Page 1</span>\n<button id=\"used-market-next\" type=\"button\" class=\"secondary aircraft-market-compact-button\" disabled>Next</button></div>\n<section id=\"used-market-bid-panel\" class=\"used-market-bid-panel\" hidden>\n<h3 id=\"used-market-bid-title\">Bid on aircraft</h3><p id=\"used-market-bid-info\" class=\"hint\"></p>\n<div class=\"aircraft-market-finance-row\">\n<label>Your bid (USD)<input id=\"used-market-bid-amount\" type=\"number\" min=\"100\" step=\"0.01\" autocomplete=\"off\" inputmode=\"decimal\"></label>\n<label>Aircraft registration<input id=\"used-market-bid-registration\" type=\"text\" maxlength=\"20\" autocomplete=\"off\" placeholder=\"e.g. D-ABCD\"></label>\n</div><div class=\"workspace-actions aircraft-market-actionbar\">\n<button id=\"used-market-bid-confirm\" type=\"button\" class=\"primary aircraft-market-compact-button\" disabled>Confirm cash bid</button>\n<button id=\"used-market-bid-cancel\" type=\"button\" class=\"secondary aircraft-market-compact-button\">Cancel</button></div>\n<p id=\"used-market-bid-feedback\" class=\"hint\" role=\"status\" aria-live=\"polite\"></p></section>\n<p class=\"hint\">Unsold listings have no expiry. The first accepted bid starts 15 minutes; each higher bid restarts the countdown. A cash bid holds your funds and refunds the previous highest bidder. Real-money transactions do not occur.</p>\n<div class=\"workspace-actions aircraft-market-actionbar\">\n<button type=\"button\" class=\"secondary aircraft-market-compact-button\" data-workspace-go=\"aircraft-new-orders\">New aircraft orders</button>\n<button type=\"button\" class=\"secondary aircraft-market-compact-button\" data-workspace-go=\"fleet\">My fleet</button></div>",'SECOND-HAND AVIATION MARKET'),
 'maintenance':()=>card('Aircraft maintenance locations',
   '<p class="hint">Explore real maintenance providers across six continents. Daily and Weekly checks are available at every approved game airport. Heavy checks and cabin refits require a provider matched to your exact aircraft type.</p>'+
   '<div id="mro-directory" aria-label="Worldwide maintenance facilities" role="region"></div>'+
   '<p class="hint">Provider-supported does not mean every aircraft/check can be booked. Research-pending sites remain unavailable for bookings. No payment or flight is changed by browsing.</p>'+
   button('fleet','Return to my fleet'),'MAINTENANCE NETWORK'),
 'routes':()=>routePlannerMarkup(),
 'schedule':()=>card('Aircraft flight schedule',
   '<p class="hint">Confirmed flights and maintenance · Rolling 12-hour view from the current game time. Times shown in UTC. Unconfirmed route plans are excluded.</p>'+ 
   '<div class="schedule-board-toolbar">'+

    '<div class="workspace-actions schedule-board-actions">'+
     '<button type="button" class="secondary" id="schedule-refresh">Refresh timetable</button>'+
     button('routes','Create a route')+'</div>'+
   '</div>'+
   '<p id="schedule-status" role="status" class="hint">Loading confirmed flights and maintenance…</p>'+
   '<div id="schedule-aircraft-board" class="schedule-aircraft-board" aria-label="Airline aircraft rolling 12-hour flight timetable"></div>'),
 'finances':()=>card('Financial position',
   '<div class="workspace-kpis"><div><span>Available cash</span><strong id="finance-live-cash">-</strong></div>'+
   '<div><span>Transactions</span><strong id="finance-live-count">—</strong></div>'+
   '<div><span>Posted income less expenses</span><strong id="finance-live-net">—</strong></div></div>'+
   '<div class="workspace-kpis"><div><span>Posted income</span><strong id="finance-live-income">—</strong></div><div><span>Posted expenses</span><strong id="finance-live-expenses">—</strong></div></div>'+
   '<p id="finance-live-status" role="status" class="hint">Loading verified ledger…</p>'+
   '<div class="workspace-actions"><button type="button" class="secondary" id="finance-refresh">Refresh finances</button></div>'+
   '<h3>Recent transactions</h3><div id="finance-live-ledger"></div>',
   'SERVER FINANCES')+
  card('Monthly budget scenario',
   '<p>Enter your own assumptions to estimate operating cash needs. All numbers here are hypothetical and do not change game finances.</p>'+
   '<div class="workspace-money-grid">'+
   [['revenue','Passenger and cargo revenue'],['leases','Aircraft leases'],
    ['crew','Salaries and crew'],['fuel','Fuel'],['maintenance','Maintenance'],
    ['airportFees','Airport handling and fees'],['services','Onboard and ground services'],
    ['marketing','Marketing']].map(([id,label])=>
    field('budget-'+id,label,'<input id="budget-'+id+'" type="number" min="0" step="100" max="10000000000" value="0">')).join('')+
   '</div><div class="workspace-actions"><button type="button" class="primary" id="budget-calc">Calculate scenario</button></div>'+
   '<div id="budget-result" class="workspace-detail" role="status"></div>'+
   small('The scenario uses user-entered monthly figures and latest displayed cash. It is not the actual income statement, balance sheet or cash flow.'),
   'PLANNING TOOL'),
 'staff':()=>card('Staff & Management',"<section class=\"workspace-task-list\" aria-label=\"Crew recruitment\"><h3>Automatic crew recruitment</h3><p class=\"hint\">Save an airline-level preference and monthly additional salary budget. Automatic contracts and payments are not enabled yet.</p><div class=\"workspace-money-grid\"><label class=\"workspace-label\">Recruitment mode<select id=\"crew-recruit-mode\"><option value=\"manual\">Manual recruitment</option><option value=\"automatic_minimum\">Automatic minimum</option><option value=\"automatic_reserves\">Automatic with reserves</option></select></label><label class=\"workspace-label\">Reserve percentage<select id=\"crew-recruit-reserve\"><option value=\"5\">5%</option><option value=\"10\">10%</option><option value=\"15\">15%</option><option value=\"20\">20%</option><option value=\"25\">25%</option><option value=\"30\">30%</option></select></label><label class=\"workspace-label\">Monthly additional salary budget (USD)<input id=\"crew-recruit-budget\" type=\"number\" min=\"0\" max=\"1000000000\" step=\"1\" value=\"0\"></label></div><div class=\"workspace-actions\"><button type=\"button\" class=\"primary\" id=\"crew-recruit-save\" disabled>Save recruitment preferences</button><button type=\"button\" class=\"secondary\" id=\"crew-recruit-refresh\">Refresh</button></div><p id=\"crew-recruit-status\" class=\"hint\" role=\"status\" aria-live=\"polite\">Loading preferences…</p><div id=\"crew-recruit-notices\"></div></section>"+crewHiringMarkup()+staffCatalogueMarkup()+navigationSalaryLink(),'PERSONNEL STRUCTURE'),
 'salary-management':()=>card('Salary Management',salaryManagementMarkup(),'SALARY PLANNING'),
 'rankings':()=>card('World rankings',
   '<p>Compete with airlines in the same world. When the live ranking engine is available, this page will show verified airline positions and performance.</p>'+
   '<div class="workspace-kpis"><div><span>Airlines ranked</span><strong>Not published</strong></div>'+
   '<div><span>Your position</span><strong>-</strong></div>'+
   '<div><span>World</span><strong>World 1</strong></div></div>'+
   '<div class="workspace-task-list">'+
   '<div><strong>Airline scale</strong><span>Active fleet, destinations and capacity</span></div>'+
   '<div><strong>Financial performance</strong><span>Revenue, profitability and cash</span></div>'+
   '<div><strong>Operational quality</strong><span>On-time performance and reliability</span></div>'+
   '<div><strong>Customer satisfaction</strong><span>Passenger service and reputation</span></div></div>'+
   status('No verified competitor rankings are available. Nothing in this view is an invented live leaderboard.'),
   'MULTIPLAYER'),
 'service':()=>card('Flight services',
   '<p class="hint">Configure meals, drinks and other on-board flight services for each cabin class. These are independent of the installed seats.</p>'+
   '<div id="cabin-services-manager" aria-label="Flight services and passenger offers"></div>',
   'FLIGHT SERVICES'),
 'cabin-configurations':()=>card('Cabin configurations',
   '<p class="hint">Every registered aircraft has its own installed cabin. Design a proposed replacement and save a draft here. An actual refit needs approved maintenance downtime.</p>'+
   '<div id="cabin-configuration-manager" aria-label="Individual aircraft cabin editor"></div>',
   'AIRCRAFT CABIN'),
 'worlds':()=>card('World structure',
   '<div class="workspace-task-list">'+
   '<div><strong>Horizon - World 1</strong><span>Private owner testing, real-time world, independent airline ledger</span></div>'+
   '<div><strong>Atlas - World 2</strong><span>Separate economy, not open yet</span></div>'+
   '<div><strong>Odyssey - World 3</strong><span>Separate economy, not open yet</span></div></div>'+
   small('One real day equals one game day. Future worlds are not selectable until server authorization allows them.'),
   'SIMULATION STRUCTURE'),
 'airport-insights':()=>card('Understanding the airport catalog',
   '<p>Approved airports have a six-level category: Local, Regional, Medium, Large, Major Hub and Mega Hub. Check runway length, surface and route eligibility before selecting a home base.</p>'+
   '<div class="workspace-task-list"><div><strong>Runways</strong><span>Qualifying lengths and verified surfaces</span></div>'+
   '<div><strong>Traffic</strong><span>Passenger, cargo or both where the airport classification is approved</span></div>'+
   '<div><strong>Demand</strong><span>Calculated airport demand is not yet available</span></div></div>'+
   button('routes','Plan a route using approved airports'),'WORLD 1 DATA'),
 'interface':()=>card('Interface preferences',
   '<p>Change how your manager dashboard looks. Changes apply instantly on this browser.</p>'+
   field('pref-theme','Color theme',optionSelect('pref-theme',[['light','Light'],['dark','Dark']]))+
   field('pref-density','Information density',optionSelect('pref-density',[['comfortable','Comfortable'],['compact','Compact']]))+
   field('pref-motion','Animations',optionSelect('pref-motion',[['normal','Standard'],['reduced','Reduced motion']]))+
   field('pref-landing','Starting page',optionSelect('pref-landing',[
    ['overview','Dashboard'],['airline','Manage airline'],['fleet','Fleet'],['routes','Routes'],
    ['schedule','Flight schedule'],['finances','Finances']]))+
   '<div class="workspace-actions"><button class="primary" id="interface-save" type="button">Save interface</button>'+
   '<button class="secondary" type="button" id="interface-reset">Restore defaults</button></div>'+
   '<p class="hint" id="interface-status" role="status"></p>'+
   small('Default page applies to returning managers who have already created an airline. New accounts still start with airline setup.'),
   'PERSONAL DISPLAY')+
  card('Accessibility',
   '<p>Native keyboard navigation, clearly labeled form fields and the reduced-motion option are supported throughout this management interface.</p>'+
   '<p>Dark mode and compact density are local display settings. Airline activity and server records are unaffected.</p>',
   'USABILITY'),
 'notifications':()=>card('Notification preferences',
   '<p>Essential account and security emails are managed by the authentication service and cannot be disabled here.</p>'+
   '<div class="workspace-task-list">'+
   '<div><strong>Account verification and recovery</strong><span>Essential - always enabled</span></div>'+
   '<div><strong>Fleet and maintenance alerts</strong><span>Not connected</span></div>'+
   '<div><strong>Flight and route disruptions</strong><span>Not connected</span></div>'+
   '<div><strong>Finance and operations notices</strong><span>Not connected</span></div>'+
   '<div><strong>Messages from other managers</strong><span>Not connected</span></div></div>'+
   status('Game alert delivery, in-game inbox and email subscriptions require server-side notification policies. These switches will become available only when delivery filtering is implemented.'),
   'DELIVERY STATUS')+
  card('On-screen guidance',
   '<label class="workspace-checkbox"><input type="checkbox" id="pref-hints" checked> Show guidance notes on management pages</label>'+
   '<div class="workspace-actions"><button class="primary" id="notification-save" type="button">Save guidance preference</button></div>'+
   '<p id="notification-status" class="hint" role="status"></p>'+
   small('This only controls local guidance text, not email or in-game notification delivery.'),
   'LOCAL PREFERENCE'),
 'help':()=>card('First airline - start here',
   '<p>Airlinerra is a real-time multiplayer airline-management game. The right order is to register the company, secure aircraft, set routes, and create a reliable schedule.</p>'+
   '<div class="workspace-task-list">'+
   '<div><strong>1. Create your airline</strong><span>Pick World 1, your country, home airport and company identity</span></div>'+
   '<div><strong>2. Protect your opening cash</strong><span>Start with $5,000,000 and no aircraft</span></div>'+
   '<div><strong>3. Find an aircraft</strong><span>Compare range, runway, price, seats and service costs</span></div>'+
   '<div><strong>4. Build your network</strong><span>Find approved destinations and assess passenger/cargo demand</span></div>'+
   '<div><strong>5. Create a weekly timetable</strong><span>Plan routes, turnarounds and operating windows</span></div>'+
   '<div><strong>6. Operate and compete</strong><span>Monitor bookings, costs, quality and rankings as live systems launch</span></div></div>'+
   button('airline','Manage airline')+button('routes','Route workshop')+button('finances','Finance planning'),
   'GETTING STARTED')+
  card('Frequently asked questions',
   '<details class="workspace-faq"><summary>How does time work?</summary><p>One real day equals one in-game day. Each world has an independent economy.</p></details>'+
   '<details class="workspace-faq"><summary>Do I receive an aircraft when registering?</summary><p>No. Each new airline starts with exactly $5,000,000 and zero aircraft.</p></details>'+
   '<details class="workspace-faq"><summary>Are route drafts and financial scenarios real?</summary><p>No. Drafts are local planning data, not bookings, orders, or financial transactions.</p></details>'+
   '<details class="workspace-faq"><summary>What happens after the seven-day trial?</summary><p>There is no automatic charge or paid subscription. Paid membership is optional once billing is offered.</p></details>'+
   '<p class="workspace-support"><a href="/terms.html">Terms</a> <a href="/privacy.html">Privacy</a> <a href="mailto:contact@nextqueststudio.net">Contact support</a></p>',
   'HELP AND ACCOUNT')
});
const DRAFT_KEY='airlinerra.local.workplan.v1.';
const PREF_KEY='airlinerra.ui.preferences.v1.';
export function createAirlineWorkspace({doc,identity,storage,session,goTo,readLocalReviewClock}={}){
 if(!doc||typeof identity!=='string'||!/^[\w-]{3,128}$/.test(identity))
  throw Error('A verified account is required for airline workspace');
 const prefKey=PREF_KEY+identity,draftKey=DRAFT_KEY+identity;
 let preferences=cleanUiPreferences({});
 let data={connected:false,airline:null,countries:[],worlds:[],reader:null},draft={};
 const getDraft=()=>data.playerDraftStore?.snapshot('workplan')||draft;
 const $=id=>doc.getElementById(id);
 const crewHiringPanel=createCrewHiringPanel({doc,getData:()=>data});
 const staffingOverview=createStaffingOverview({doc,getData:()=>data});
 let crewSettings=null,crewFetchVersion=0,crewBusy=false;
 let marketSnapshot=null;
 let fleetCabinsById=new Map(),fleetPage=0,fleetFilters={},fleetGroups=cleanFleetGroups(null);
 const fleetGroupKey=()=>data.connected&&data.airline?.id?'airlinerra:fleet-groups:v1:'+identity+':'+data.airline.id:null;
 function saveFleetGroups(){
  const key=fleetGroupKey();let saved=false;
  try{if(key&&storage){storage.setItem(key,JSON.stringify(fleetGroups));saved=true;}}catch{}
  const hint=$('fleet-group-feedback');if(hint)hint.textContent=saved?'Groups saved in this browser.':'Groups saved for this session only.';
 }
 function loadFleetGroups(){
  fleetGroups=cleanFleetGroups(null);
  try{const key=fleetGroupKey();if(key&&storage)fleetGroups=cleanFleetGroups(JSON.parse(storage.getItem(key)||'null'));}catch{}
  fleetPage=0;fleetFilters={};fleetCabinsById=new Map();
  if($('fleet-filter-search'))$('fleet-filter-search').value='';
  if($('fleet-group-name'))$('fleet-group-name').value='';
  if($('fleet-group-feedback'))$('fleet-group-feedback').textContent='Groups saved in this browser.';
 }
 let usedMarketSnapshot=null;
 let usedMarketFetchVersion=0;
 let usedMarketPage=0;
 let usedMarketFilter='all';
 let usedMarketSearch='';
 const usedMarketChoice={maker:'',family:'',model:'',configuration:'',payment:'cash'};
 let selectedUsedListingId=null;
 const pendingUsedBids=new Map();
 let selectedUsedProfileId=null,usedProfileFetchVersion=0;
 let selectedFleetAircraftId=null;
 let transferFormOrder=null,transferBusy=false;
 let configurationDialogContext=null,configurationDialogVersion=0;
 let marketFetchVersion=0;
 let maintenanceFetchVersion=0;
 let maintenanceLast=null;
 let commissioningFetchVersion=0;
 let gameServiceFetchVersion=0,gameServiceSelectedCheck='daily';
 let gameServiceQuotes={},gameServiceHasActive=false;
 let aircraftPhotoToken=0,aircraftPhotoId=null,aircraftCustomPhoto=false,photoBlob=null,photoPreviewUrl=null,photoPendingId=null;
 let scheduleSnapshot=null;
 let scheduleFetchVersion=0;
 let scheduleReadError=false;
 let cabinManager=null;
 let cabinConfigurationManager=null;
 let aircraftConfigurationDialog=null;
 const cabinViewer=createReadonlyCabinViewer({doc});
 let scheduleCalendar=[],scheduleDateLoading=false;
 async function syncScheduleCalendar(){
  if(scheduleDateLoading)return;
  scheduleDateLoading=true;
  try{
   const fetcher=doc.defaultView?.fetch?.bind(doc.defaultView)||globalThis.fetch;
   const response=typeof readLocalReviewClock==='function'&&['localhost','127.0.0.1'].includes(doc.defaultView?.location?.hostname)?await readLocalReviewClock():await fetcher(WORLD_TIME_URL,{
    method:'GET',headers:{Accept:'application/json'},cache:'no-store',
    credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'
   });
   if(!response?.ok)throw Error('Verified game time unavailable');
   const epoch=verifyWorldTimeResponse(await response.json());
   if(epoch===null)throw Error('Invalid game date response');
   const windows=rollingTwelveHourWindows(epoch);
   if(!windows.length)throw Error('Invalid calendar');
   const changedDate=scheduleCalendar.length>0&&windows[0].coverageStart!==scheduleCalendar[0].coverageStart;
   scheduleCalendar=windows;
   if(changedDate&&data.connected&&data.airline?.id)void loadAirlineSchedule();
  }catch{
   scheduleCalendar=[];
  }finally{scheduleDateLoading=false;renderSchedule();}
 }
 // Recheck the trusted time source, including at the next Berlin midnight.
 doc.defaultView?.setInterval?.(()=>{void syncScheduleCalendar();},60000);
 doc.defaultView?.setInterval?.(async()=>{
  if(transferBusy||!marketSnapshot?.fleet?.some(a=>a.acquisitionTransfer?.planningStartsAt&&a.deliveryStatus==='awaiting_delivery'))return;
  const views=['fleet','fleet-aircraft'].map(v=>doc.querySelector('[data-player-view="'+v+'"]'));
  if(!views.some(v=>v&&!v.hidden)||!data.connected||!data.fleetClient?.list)return;
  const airlineId=data.airline?.id,version=marketFetchVersion;
  try{const r=await data.fleetClient.list(airlineId);if(version!==marketFetchVersion||transferBusy||r.airlineId!==data.airline?.id||!Array.isArray(r.fleet))return;
   const old=marketSnapshot?.fleet?.find(a=>a.id===selectedFleetAircraftId)?.acquisitionTransfer;
   marketSnapshot={...marketSnapshot,...r};
   if(views[0]&&!views[0].hidden&&!doc.querySelector('.fleet-row-menu[open]'))renderFleetInventory(marketSnapshot);
   if(views[1]&&!views[1].hidden){
    const aircraft=r.fleet.find(a=>a.id===selectedFleetAircraftId);
    if(aircraft){
     $('fleet-detail-location').textContent=fleetLocationLabel(aircraft);
     const summary=$('fleet-detail-acquisition-transfer');summary.textContent=acquisitionTransferSummary(aircraft);summary.hidden=!summary.textContent;
     renderHybridTransfer(aircraft);
    }
   }
   const updated=r.fleet.find(a=>a.id===selectedFleetAircraftId)?.acquisitionTransfer;
   if(views[1]&&!views[1].hidden&&JSON.stringify(old)!==JSON.stringify(updated)){void loadAircraftUpcomingFlights(selectedFleetAircraftId,true);void loadAircraftHistory(selectedFleetAircraftId,true);}
  }catch{/* Preserve the last confirmed state; explicit refresh handles failures. */}
 },60000);

 for(const [name,render] of Object.entries(pages)){
  const el=$('workspace-'+name);if(el)el.innerHTML=render();
 }
 // The cabin manager's DOM host is created by the service page renderer above.
 // Cabin services are optional UI: never reject a verified player's entire
 // account session if a secondary feature cannot initialize.
 const cabinHost=$('cabin-services-manager');
 if(cabinHost){
  try{
   cabinManager=createCabinServiceManager({doc,host:cabinHost,storage,identity});
  }catch{
   console.warn('Airlinerra cabin service interface unavailable');
  }
 }
 // Optional feature: constructed only after the page hosts exist.
 const configurationHost=$('cabin-configuration-manager');
 if(configurationHost){
  try{
   cabinConfigurationManager=createCabinConfigurationManager({
    doc,host:configurationHost,factoryHost:$('factory-cabin-customizer'),
    onDirectoryUpdate:()=>{renderMroDirectory();const disclosure=$('fleet-maintenance-preview')?.querySelector('.fleet-maintenance-airport-disclosure');if(disclosure)renderMaintenanceAirportNetwork(disclosure,maintenanceLast?.maintenanceSites||[]);},
    onFactoryLayoutChange:()=>{
     const buy=$('market-acquire');
     if(buy)buy.disabled=!factoryOrderAllowed(currentFactoryOffer());
    }
   });
  }catch{console.warn('Cabin configuration editor unavailable')}
 }
 // Configuration popup is optional; failures must never block airline login.
 try{
  aircraftConfigurationDialog=createAircraftConfigurationDialog({
   doc,
   getAirline:()=>data.airline,
   getAircraft:()=>marketSnapshot?.fleet?.find(a=>a.id===selectedFleetAircraftId&&!isReturnedAircraft(a))||null,
   getFleetClient:()=>data.fleetClient,
   onRoutes:()=>goTo?.('route-list'),
   onSaved:()=>{cabinConfigurationManager?.updateData(data);void loadRealFleetMarket();void syncScheduleCalendar();void loadAirlineSchedule();}
  });
 }catch{console.warn('Aircraft configuration popup unavailable')}
 function applyPreferences(){
  doc.documentElement.dataset.uiTheme=preferences.theme;
  doc.documentElement.dataset.uiDensity=preferences.density;
  doc.documentElement.dataset.uiMotion=preferences.motion;
  for(const [id,key] of Object.entries({
   'settings-units':'units','settings-time':'time','settings-date':'date',
   'settings-timezone':'timezone','settings-language':'language',
   'pref-theme':'theme','pref-density':'density','pref-motion':'motion',
   'pref-landing':'landing'
  })){if($(id))$(id).value=preferences[key];}
  if($('pref-hints'))$('pref-hints').checked=preferences.hints;
  doc.documentElement.dataset.uiHints=preferences.hints?'show':'hide';
  examples();
 }
 function examples(){
  const field=(id)=>$(id)?.value;
  const units=field('settings-units')||preferences.units;
  if($('settings-distance-example'))$('settings-distance-example').textContent=units==='mi'?'746 mi':'1,200 km';
  if($('settings-clock-example'))$('settings-clock-example').textContent=field('settings-time')==='12'?'2:30 PM':'14:30';
  const dates={dmy:'29/10/2026',mdy:'10/29/2026',ymd:'2026-10-29'};
  if($('settings-date-example'))$('settings-date-example').textContent=dates[field('settings-date')]||dates.dmy;
 }
 async function savePreferences(next,statusId){
  const database=data.playerDraftStore;
  if(!database?.ready('preferences')){
   $(statusId).textContent='NOT SAVED — the airline database is unavailable.';
   return false;
  }
  const old=preferences;preferences=cleanUiPreferences(next);applyPreferences();
  $(statusId).textContent='Saving account preferences in Supabase…';
  try{
   await database.update('preferences',preferences);
   $(statusId).textContent='Preferences saved to your account in Supabase.';
   return true;
  }catch{
   preferences=old;applyPreferences();
   $(statusId).textContent='NOT SAVED — Supabase could not confirm the preferences.';
   return false;
  }
 }
 async function writePreferences(keys,statusId){
  const next={...preferences};
  for(const [id,key] of Object.entries(keys))next[key]=$(id).type==='checkbox'?$(id).checked:$(id).value;
  return savePreferences(next,statusId);
 }
 async function resetPreferences(statusId){
  return savePreferences(cleanUiPreferences({}),statusId);
 }
 async function draftWrite(key,val){
  const database=data.playerDraftStore;
  if(!database?.ready('workplan'))return false;
  try{draft=await database.update('workplan',{[key]:val});return true}
  catch{return false}
 }
 function populateCountries(){
  for(const id of ['route-from-country','route-to-country']){
   const el=$(id);if(!el)continue;
   const previous=el.value;
   el.replaceChildren(new Option('Choose country',''));
   const names=new Intl.DisplayNames(['en'],{type:'region'});
   const sorted=data.countries.filter(c=>/^[A-Z]{2}$/.test(c.countryIso||''))
    .sort((a,b)=>names.of(a.countryIso).localeCompare(names.of(b.countryIso),'en'));
   for(const c of sorted)el.add(new Option(names.of(c.countryIso)+' ('+c.airportCount+')',c.countryIso));
   if([...el.options].some(o=>o.value===previous))el.value=previous;
  }
 }
 async function findAirport(side){
  const select=$('route-'+side+'-airport'),country=$('route-'+side+'-country').value;
  const query=$('route-'+side+'-search').value.trim(),feedback=$('route-feedback');
  select.replaceChildren(new Option('Search first',''));select.disabled=true;
  if(!/^[A-Z]{2}$/.test(country)){feedback.textContent='Choose a country first.';return;}
  if(!data.reader){feedback.textContent='Approved airport search is temporarily unavailable.';return;}
  feedback.textContent='Searching approved airports...';
  try{
   const response=await data.reader.airports({countryIso:country,search:query,offset:0});
   if(!Array.isArray(response.airports)||response.countryIso!==country)throw Error('Invalid airport response');
   const list=response.airports;
   select.replaceChildren(new Option('Select airport',''));
   for(const a of list){
    if(typeof a.key==='string'&&typeof a.name==='string'){
     const option=new Option(a.name+' ('+(a.code||'-')+')',a.key);
     option.dataset.code=a.code||'';
     option.dataset.airportName=a.name;
     select.append(option);
    }
   }
   select.disabled=list.length===0;
   feedback.textContent=list.length?'Select an airport from the results. Refine the search to see more.':'No matching airports.';
  }catch{feedback.textContent='Airport lookup failed. Check your connection and retry.';}
 }
 function selected(side){
  const item=$('route-'+side+'-airport');
  const opt=item?.selectedOptions?.[0];
  if(!item||item.disabled||!item.value||!opt)return null;
  return {key:item.value,name:opt.dataset.airportName,code:opt.dataset.code,
   countryIso:$('route-'+side+'-country').value};
 }
 function showRoute(){
  const el=$('route-draft-review');if(!el)return;
  el.replaceChildren();
  if(!draft.route?.from||!draft.route?.to)return;
  const title=doc.createElement('strong');title.textContent='Saved route idea';
  const line=doc.createElement('p');
  line.textContent=draft.route.from.name+' ('+draft.route.from.code+') - '+
   draft.route.to.name+' ('+draft.route.to.code+') - '+draft.route.flights+' departures/week';
  el.append(title,line);
 }
 function renderSchedule(){
  const host=$('schedule-aircraft-board');
  if(!host)return;
  const selectedDate=scheduleCalendar[0];
  if(!selectedDate){
   host.textContent='Verifying the current game time. Refresh the timetable to retry.';
   const status=$('schedule-status');
   if(status){status.hidden=false;status.textContent='The server game time is not verified.';}
   return;
  }
  const enriched=Array.isArray(scheduleSnapshot?.fleet)?scheduleSnapshot.fleet.map(a=>({...marketSnapshot?.fleet?.find(f=>f.id===a.id),...a})):null;
  const coverageGap=selectedDate.start<selectedDate.coverageStart&&scheduleSnapshot?.calendarCoverage!=='includes_previous_utc_day';
  const rows=scheduleReadError||coverageGap?null:buildDatedCalendar(enriched,scheduleSnapshot?.events,selectedDate);
  renderDatedCalendar(doc,host,rows,selectedDate);
  const status=$('schedule-status');
  if(status){
   status.hidden=rows!==null;
   status.textContent=coverageGap?'Calendar service does not yet cover the first UTC hour(s) of the Berlin day. Refresh after updating the service.':rows===null?'Verified calendar data unavailable. Refresh to retry.':'';
  }
 }
 async function loadAirlineSchedule(){
  const ticket=++scheduleFetchVersion;
  const airlineId=data.airline?.id,scheduler=data.scheduler;
  scheduleSnapshot=null;scheduleReadError=false;
  renderSchedule();
  if(!data.connected||!airlineId||typeof scheduler?.aircraftCalendar!=='function'){
   scheduleReadError=true;renderSchedule();return;
  }
  try{
   const result=await scheduler.aircraftCalendar(airlineId);
   if(ticket!==scheduleFetchVersion||data.airline?.id!==airlineId)return;
   if(result?.status!=='verified_aircraft_calendar'||result.readOnly!==true||!Array.isArray(result.fleet)||!Array.isArray(result.events))throw Error('Invalid calendar response');
   scheduleSnapshot=result;scheduleReadError=false;renderSchedule();
   if(selectedFleetAircraftId)void loadAircraftUpcomingFlights(selectedFleetAircraftId);
  }catch{
   if(ticket!==scheduleFetchVersion)return;
   scheduleSnapshot=null;scheduleReadError=true;renderSchedule();
  }
 }
 function loadDraftForms(){
  for(const key of ['economy','premium','business','first']){
   if($('cabin-'+key)&&draft.cabin?.[key]!==undefined)$('cabin-'+key).value=draft.cabin[key];
  }
  for(const key of ['revenue','leases','crew','fuel','maintenance','airportFees','services','marketing']){
   if($('budget-'+key)&&draft.budget?.[key]!==undefined)$('budget-'+key).value=draft.budget[key];
  }
  showRoute();renderSchedule();
 }
 const prettyFleetText=value=>String(value||'—').replace(/[-_]/gu,' ').replace(/\b\w/gu,m=>m.toUpperCase());
 const fleetSeatLabel=a=>a.useType==='cargo'?'—':
  Number.isInteger(Number(a.referenceSeats))&&a.referenceSeats!==null?
   new Intl.NumberFormat('en-US').format(Number(a.referenceSeats))+' ref.':'Not verified';
 const fleetConfigurationLabel=a=>{
  if(!a)return '—';
  if(typeof a.cabinConfigurationLabel==='string'&&a.cabinConfigurationLabel)return a.cabinConfigurationLabel;
  const code=String(a.configuration||'').trim();
  return /^(?:PASSENGER|CARGO)[- _]BASE$/i.test(code)?'Default':
   code?prettyFleetText(code):'Not recorded';
 };
 const fleetCargoLabel=a=>a.cargoKg!==null&&a.cargoKg!==undefined&&
  Number.isFinite(Number(a.cargoKg))&&Number(a.cargoKg)>0?
  new Intl.NumberFormat('en-US').format(Number(a.cargoKg))+' kg max':'Not verified';
 const fleetLocationLabel=a=>{
  if(a.locationStatus==='in_flight')return 'In flight';
  if(a.locationStatus==='grounded'&&a.locationAirportKey)
   return (a.locationAirportCode||a.locationAirportName||a.locationAirportKey)+' · At airport';
  if(a.deliveryStatus==='awaiting_delivery')return acquisitionHandoverLabel(a)||'Awaiting delivery · location unverified';
  return 'Location not verified';
 };
 const fleetStateLabel=a=>prettyFleetText(a.fleetStatus||'Unknown')+' · '+
  prettyFleetText(a.ownershipType||'Fleet');
 const usd=n=>{
  const amount=Number(n);
  return n===null||n===undefined||!Number.isFinite(amount)?'Not available':
   new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',
    maximumFractionDigits:0}).format(amount);
 };
 function resetPhotoDraft(){
  if(photoPreviewUrl){URL.revokeObjectURL(photoPreviewUrl);photoPreviewUrl=null;}
  photoBlob=null;photoPendingId=null;
  const field=$('fleet-aircraft-image-file');if(field)field.value='';
  const save=$('fleet-aircraft-image-save');if(save)save.disabled=true;
 }
 function catalogPhotoUrl(a){
  const p=a?.catalogImagePath;
  if(a?.catalogImageBucket!=='Admin'||typeof p!=='string'||
     p.length>300||p.includes('..')||/[?#\\\\]/.test(p))return null;
  return 'https://hwllkabgzaynalahvkpz.supabase.co/storage/v1/object/public/Admin/'+
   p.split('/').map(encodeURIComponent).join('/');
 }
 function setAircraftPhoto(url){
  const img=$('fleet-aircraft-image'),empty=$('fleet-aircraft-image-empty');
  if(!img||!empty)return;
  if(url){img.src=url;img.hidden=false;empty.hidden=true;}
  else{img.hidden=true;img.removeAttribute('src');empty.hidden=false;}
 }
 async function refreshAircraftPhoto(a,force=false){
  const id=a?.id||null,airlineId=data.airline?.id;
  if(!force&&aircraftPhotoId===id)return;
  const token=++aircraftPhotoToken;
  resetPhotoDraft();aircraftPhotoId=id;aircraftCustomPhoto=false;
  setAircraftPhoto(catalogPhotoUrl(a));
  const media=data.aircraftMedia,field=$('fleet-aircraft-image-file');
  const reset=$('fleet-aircraft-image-reset'),status=$('fleet-aircraft-image-status');
  if(status)status.textContent='';
  if(field)field.disabled=!id||!airlineId||isReturnedAircraft(a)||typeof media?.uploadAircraftImage!=='function';
  if(reset)reset.disabled=true;
  if(!id||!airlineId||typeof media?.getAircraftImageUrl!=='function')return;
  try{
   const url=await media.getAircraftImageUrl({airlineId,aircraftInventoryId:id});
   if(token!==aircraftPhotoToken||selectedFleetAircraftId!==id||data.airline?.id!==airlineId)return;
   if(url){setAircraftPhoto(url);aircraftCustomPhoto=true;if(reset)reset.disabled=isReturnedAircraft(marketSnapshot?.fleet?.find(x=>x.id===id));}
  }catch{
   if(token===aircraftPhotoToken&&status)status.textContent='Custom picture unavailable. The catalog picture is displayed.';
  }
 }
 async function processAircraftPhoto(file){
  if(!file||!['image/png','image/jpeg','image/webp'].includes(file.type)||
     file.size<1||file.size>6000000)throw Error('Select PNG, JPG or WebP up to 6 MB.');
  const source=URL.createObjectURL(file);
  try{
   const Img=doc.defaultView?.Image||Image,img=new Img();
   await new Promise((resolve,reject)=>{
    img.onload=resolve;img.onerror=()=>reject(Error('The image could not be read.'));
    img.src=source;
   });
   if(!img.naturalWidth||!img.naturalHeight||
      img.naturalWidth>10000||img.naturalHeight>10000)throw Error('Invalid image dimensions.');
   for(const [size,quality] of [[1700,.9],[1400,.84],[1050,.78]]){
    const ratio=Math.min(1,size/Math.max(img.naturalWidth,img.naturalHeight));
    const canvas=doc.createElement('canvas');
    canvas.width=Math.max(1,Math.round(img.naturalWidth*ratio));
    canvas.height=Math.max(1,Math.round(img.naturalHeight*ratio));
    const ctx=canvas.getContext('2d');
    if(!ctx)throw Error('Image processing is unavailable.');
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const result=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',quality));
    if(result?.type==='image/webp'&&result.size>0&&result.size<=1048576)return result;
   }
   throw Error('The picture could not be compressed below 1 MB.');
  }finally{URL.revokeObjectURL(source);}
 }
 function fmtAircraftNumber(value,unit=''){
  if(value===null||value===undefined||value==='')return 'Not recorded';
  const n=Number(value);
  return Number.isFinite(n)&&n>=0?
   new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(n)+unit:'Not recorded';
 }
 function fmtAircraftDate(v){
  if(!v)return 'Not recorded';
  const d=new Date(v);return Number.isNaN(d.getTime())?'Not recorded':formatPlayerDate(d);
 }
 function updateAirframeDetails(entry){
  const year=Number(entry?.manufactureYear);
  const known=entry?.manufactureYear!==null&&entry?.manufactureYear!==undefined&&
   Number.isInteger(year)&&year>=1900&&year<=new Date().getFullYear();
  const values={
   'fleet-detail-manufacture-year':known?String(year):'Not recorded',
   'fleet-detail-aircraft-age':known?String(new Date().getFullYear()-year)+' years':'Not recorded',
   'fleet-detail-condition':fmtAircraftNumber(entry?.conditionPct,'%'),
   'fleet-detail-flight-hours':fmtAircraftNumber(entry?.trackedFlightHours,' h'),
   'fleet-detail-flight-cycles':fmtAircraftNumber(entry?.trackedFlightCycles),
   'fleet-detail-tracking-start':fmtAircraftDate(entry?.verifiedTrackingStartedUtc)
  };
  for(const [id,value] of Object.entries(values))if($(id))$(id).textContent=value;
 }
 function renderMroDirectory(){
  const host=$('mro-directory');if(!host)return;
  const catalog=cabinConfigurationManager?.getDirectory()||[];
  if(!catalog.length){host.textContent='Loading source-linked MRO directory…';return;}
  host.replaceChildren();
  const choose=doc.createElement('div');choose.className='mro-directory-controls';
  const label=doc.createElement('label');label.textContent='Continent';
  const select=doc.createElement('select');
  select.append(new Option('All continents',''));
  for(const continent of [...new Set(catalog.map(x=>x.continent))].sort())
   select.append(new Option(continent,continent));
  label.append(select);choose.append(label);host.append(choose);
  const count=doc.createElement('p');count.className='hint';host.append(count);
  const list=doc.createElement('div');list.className='mro-directory-list';host.append(list);
  const display=()=>{
   list.replaceChildren();
   const filtered=catalog.filter(x=>!select.value||x.continent===select.value);
   count.textContent=new Set(filtered.map(x=>x.airportKey)).size+' airports · '+
    filtered.length+' provider records. Model-specific approval still required.';
   for(const facility of filtered){
    const row=doc.createElement('div');row.className='mro-directory-line';
    const continent=doc.createElement('strong');continent.textContent=facility.continent;
    const airport=doc.createElement('span');
    airport.textContent=facility.airportName+' ('+facility.airportCode+')';
    const provider=doc.createElement('span');provider.textContent=facility.provider;
    const proof=doc.createElement('span');const status=doc.createElement('small');
    status.textContent=facility.researchStatus==='provider_supported'?
     'Source-supported provider · type approval required':'Research pending · no booking';
    proof.append(status);
    if(typeof facility.sourceUrl==='string'&&/^https:\/\//u.test(facility.sourceUrl)){
     const link=doc.createElement('a');link.textContent='Source';
     link.href=facility.sourceUrl;link.target='_blank';link.rel='noopener noreferrer';
     proof.append(doc.createTextNode(' · '),link);
    }
    row.append(continent,airport,provider,proof);list.append(row);
   }
  };
  select.addEventListener('change',display);display();
 }
 function renderMaintenancePreview(){
  const host=$('fleet-maintenance-preview');
  if(!host)return;
  const aircraft=marketSnapshot?.fleet?.find(x=>x.id===selectedFleetAircraftId);
  if(!aircraft){host.textContent='Select an aircraft from your fleet.';return;}
  if(!maintenanceLast||maintenanceLast.aircraftInventoryId!==aircraft.id){
   host.textContent='Maintenance data loading…';return;
  }
  host.replaceChildren();
  const heading=doc.createElement('h3');heading.textContent='Maintenance cycle';
  host.append(heading);
  const rows=maintenanceLast.checks||[];
  if(rows.length!==6){
   const msg=doc.createElement('p');msg.textContent='Maintenance cycle information is incomplete.';
   host.append(msg);return;
  }
  updateAirframeDetails(rows[0]);
   const details=doc.createElement('p');details.className='hint';
  const condition=rows[0].conditionPct;
  const year=rows[0].manufactureYear;
  details.textContent='Category: '+String(rows[0].groupName||'Unassigned')+
   ' · Overall condition: '+(condition===null||condition===undefined?'Not recorded':condition+'%')+
   ' · Build year: '+(year===null||year===undefined?'Not recorded':year)+
   ' · Tracked flight hours: '+
   (rows[0].trackedFlightHours===null||rows[0].trackedFlightHours===undefined?
    'Not started':rows[0].trackedFlightHours);
  host.append(details);
  const tableWrap=doc.createElement('div');tableWrap.className='fleet-maintenance-scroll';
  const table=doc.createElement('table');table.className='fleet-maintenance-table fleet-maintenance-cycle-table';
  const top=doc.createElement('thead'),header=doc.createElement('tr');
  for(const label of ['Check','Required interval','Downtime','Last completed','Next scheduled','Base cost']){
   const th=doc.createElement('th');th.textContent=label;header.append(th);
  }
  top.append(header);table.append(top);
  const body=doc.createElement('tbody');
  for(const check of rows){
   const tr=doc.createElement('tr');
   let interval='Not configured';
   if(check.calendarIntervalHours)interval=check.calendarIntervalHours===24?
    'Every 24 hours':check.calendarIntervalHours===168?
    'Every 7 days':check.calendarIntervalHours+' hours';
   if(check.flightHourInterval)interval=
    (check.calendarIntervalMonths?check.calendarIntervalMonths+' months OR ':'')+
    Number(check.flightHourInterval).toLocaleString('en-US')+' flight hours';
   if(!check.flightHourInterval&&check.calendarIntervalMonths)interval=
    check.calendarIntervalMonths===96?'Every 8 years':
    'Every '+check.calendarIntervalMonths+' months';
   const duration=check.durationHours===168?'7 days':
    check.durationHours===504?'21 days':
    check.durationHours===24?'24 hours':check.durationHours+' hour'+
     (check.durationHours===1?'':'s');
   const last=check.lastCompletedUtc?
    formatPlayerDate(check.lastCompletedUtc):'Not recorded';
   for(const [index,label] of [String(check.label||check.checkCode),interval,duration,last,'Checking…',usd(check.baseEstimateUsd)].entries()){
    const td=doc.createElement('td');td.textContent=label;
    if(index===3)td.dataset.maintenanceCompleted=String(check.checkCode);
    if(index===4)td.dataset.maintenanceNext=String(check.checkCode);
    tr.append(td);
   }
   body.append(tr);
  }
  table.append(body);tableWrap.append(table);host.append(tableWrap);
  renderRoutineMaintenanceAppointments(host,aircraft);
  void refreshMaintenanceNext(aircraft.id,host);
  const sites=Array.isArray(maintenanceLast.maintenanceSites)?maintenanceLast.maintenanceSites:[];
  const quotePanel=doc.createElement('div');quotePanel.className='fleet-maintenance-site-quote';
  const checkLabel=doc.createElement('label');checkLabel.textContent='Maintenance check';
  const checkSelect=doc.createElement('select');checkSelect.id='fleet-maintenance-check-choice';
  for(const check of rows.filter(c=>['a','b','c','d'].includes(c.checkCode))){
   checkSelect.append(new Option(check.label,check.checkCode));
  }
  checkSelect.value='c';checkLabel.append(checkSelect);
  const siteLabel=doc.createElement('label');siteLabel.textContent='Choose maintenance airport';
  const siteSelect=doc.createElement('select');siteSelect.id='fleet-maintenance-site-choice';
  siteLabel.append(siteSelect);
  const result=doc.createElement('p');result.className='hint';
  const renderQuote=()=>{
   const selectedCheck=rows.find(c=>c.checkCode===checkSelect.value);
   const old=siteSelect.value;siteSelect.replaceChildren(new Option('Choose approved airport',''));
   for(const site of sites.filter(x=>x.checkCode===checkSelect.value)){
    const o=new Option(site.airportName+' ('+site.airportCode+') · '+site.provider,
     site.airportKey+'|'+site.provider);
    siteSelect.append(o);
   }
   if([...siteSelect.options].some(o=>o.value===old))siteSelect.value=old;
   const chosen=sites.find(x=>x.checkCode===checkSelect.value&&
    x.airportKey+'|'+x.provider===siteSelect.value);
   if(!chosen){result.textContent='Select a model-approved maintenance airport to compare costs. Daily and Weekly checks remain available at every approved airport.';return}
   const base=Number(selectedCheck?.baseEstimateUsd);
   const multiplier=Number(chosen.siteMultiplier);
   const quote=Number.isFinite(base)&&Number.isFinite(multiplier)?usd(Math.round(base*multiplier)):'Not available';
   result.textContent='Estimated '+selectedCheck.label+' at '+chosen.provider+
    ' · '+quote+' base and location factor included · '+selectedCheck.durationHours+
    ' hours downtime. Aircraft age and additional repair costs are not included. '+
    'This is only a game estimate. No maintenance visit is reserved.';
  };
  checkSelect.addEventListener('change',renderQuote);
  siteSelect.addEventListener('change',renderQuote);
  quotePanel.append(checkLabel,siteLabel,result);host.append(quotePanel);renderQuote();
  // Retain a single booking path for major checks, in the existing selector.
  // This replaces the removed legacy booking/provider panels, not the backend.
  const bookingControls=doc.createElement('div');bookingControls.className='workspace-actions fleet-major-check-actions';
  const dateLabel=doc.createElement('label');dateLabel.textContent='Start (Berlin game time) ';
  const date=doc.createElement('input');date.type='datetime-local';date.setAttribute('aria-label','Maintenance start, Berlin game time');dateLabel.append(date);
  const review=doc.createElement('button');review.type='button';review.className='secondary';review.textContent='Review booking';
  const confirm=doc.createElement('button');confirm.type='button';confirm.className='primary';confirm.textContent='Confirm booking';confirm.hidden=true;
  const feedback=doc.createElement('p');feedback.className='hint';feedback.setAttribute('role','status');
  bookingControls.append(dateLabel,review,confirm);quotePanel.append(bookingControls,feedback);
  let request=null,requestVersion=0,busy=false;
  const airlineId=data.airline?.id,scheduler=data.scheduler,aircraftId=aircraft.id;
  const current=()=>selectedFleetAircraftId===aircraftId&&data.airline?.id===airlineId&&quotePanel.isConnected!==false;
  const reset=()=>{requestVersion++;request=null;confirm.hidden=true;confirm.disabled=true;feedback.textContent='';review.disabled=busy||!siteSelect.value||!data.connected||typeof scheduler?.maintenanceProviderQuotes!=='function';};
  checkSelect.addEventListener('change',reset);siteSelect.addEventListener('change',reset);date.addEventListener('change',reset);reset();
  review.addEventListener('click',async()=>{
   if(!current()||busy||review.disabled)return;
   const version=++requestVersion;request=null;confirm.hidden=true;
   const chosen=sites.find(x=>x.checkCode===checkSelect.value&&x.airportKey+'|'+x.provider===siteSelect.value);
   const startUtc=date.value?routineMaintenanceUtc(date.value.slice(0,10),date.value.slice(11,16)):null;
   if(!chosen||!startUtc){feedback.textContent='Choose an approved airport and a valid maintenance start.';return;}
   review.disabled=true;
   try{
    const reply=await scheduler.maintenanceProviderQuotes({airlineId,aircraftInventoryId:aircraftId,checkCode:chosen.checkCode,airportKey:chosen.airportKey});
    if(!current()||version!==requestVersion)return;
    if(reply?.status!=='ai_maintenance_quote_directory'||reply.readOnly!==true||!Array.isArray(reply.quotes))throw Error('Unverified quote');
    const providers=reply.quotes.filter(q=>q.airportKey===chosen.airportKey&&typeof q.providerKey==='string'&&q.providerName===chosen.provider&&Number(q.priceUsd)>0&&Number(q.durationMinutes)>0);
    if(providers.length!==1){feedback.textContent='A matching bookable provider quote is unavailable for this facility.';return;}
    const offer=providers[0];
    request={airlineId,aircraftInventoryId:aircraftId,checkCode:chosen.checkCode,airportKey:chosen.airportKey,providerKey:offer.providerKey,startUtc};
    feedback.textContent=formatPlayerDate(startUtc,{timeZone:'Europe/Berlin',includeTime:true})+' Berlin · '+offer.providerName+' · '+usd(offer.priceUsd)+' · '+offer.durationMinutes+' minutes. Position and schedule checked on confirmation.';
    confirm.hidden=false;confirm.disabled=typeof scheduler.maintenanceProviderBook!=='function';
    if(confirm.disabled)feedback.textContent+=' Booking service unavailable.';
   }catch{if(current()&&version===requestVersion)feedback.textContent='Verified provider quote unavailable.';}
   finally{if(current()&&version===requestVersion)review.disabled=false;}
  });
  confirm.addEventListener('click',async()=>{
   if(!current()||!request||busy||confirm.disabled)return;
   const booking=request;busy=true;confirm.disabled=true;review.disabled=true;checkSelect.disabled=siteSelect.disabled=date.disabled=true;
   try{
    const result=await scheduler.maintenanceProviderBook(booking);
    if(!current())return;
    if(result?.status!=='scheduled'||result.created!==true||result.checkCode!==booking.checkCode||result.providerKey!==booking.providerKey||result.airportKey!==booking.airportKey||Date.parse(result.startUtc)!==Date.parse(booking.startUtc)||result.ledgerPosted!==false){
     const reasons={maintenance_relocation_required:'Aircraft must travel to the selected facility first.',aircraft_already_booked_for_maintenance:'An existing maintenance booking must finish or be cancelled first.',maintenance_flight_conflict:'Maintenance overlaps a flight or turnaround.',provider_capacity_unavailable:'Provider unavailable at this time.',game_maintenance_insufficient_funds:'Insufficient available funds.'};
     feedback.textContent=reasons[result?.status]||'Booking not confirmed: '+String(result?.status||'unverified').replaceAll('_',' ');return;
    }
    request=null;confirm.hidden=true;feedback.textContent='Maintenance confirmed. Updating the aircraft timeline.';
    void loadAirlineSchedule();void refreshMaintenanceNext(aircraftId);
   }catch{if(current())feedback.textContent='Booking unavailable in this session. Refresh the schedule before retrying.';}
   finally{busy=false;if(current()){review.disabled=false;checkSelect.disabled=siteSelect.disabled=date.disabled=false;confirm.disabled=true;}}
  });
  const notice=doc.createElement('p');notice.className='hint';
  notice.textContent='A–D checks require an eligible maintenance facility and a confirmed aircraft ground window. The existing operational booking restrictions still apply.';
  host.append(notice);
  const airportDisclosure=doc.createElement('details');airportDisclosure.className='fleet-maintenance-airport-disclosure';
  const summary=doc.createElement('summary');summary.textContent='Eligible maintenance airports';airportDisclosure.append(summary);
  const pricing=doc.createElement('p');pricing.className='hint';
  pricing.textContent='Base prices are provisional; final prices depend on aircraft age and provider. Missing maintenance records do not indicate completion.';
  airportDisclosure.append(pricing);
  const line=doc.createElement('p');line.className='hint';
  line.textContent='Daily and Weekly: every approved game airport. A–D: aircraft-type-approved facilities listed below.';
  airportDisclosure.append(line);
  const grouped=new Map();
  for(const site of sites){
   if(!site?.airportKey||!site?.checkCode)continue;
   const key=site.airportKey+'|'+site.provider;
   if(!grouped.has(key))grouped.set(key,{...site,codes:new Set()});
   grouped.get(key).codes.add(String(site.checkCode).toUpperCase());
  }
  if(!grouped.size){const none=doc.createElement('p');none.className='hint';none.textContent='No aircraft-type-approved base-maintenance facility has been loaded yet.';airportDisclosure.append(none);}
  else{
   const ul=doc.createElement('ul');ul.className='fleet-maintenance-location-list fleet-maintenance-location-columns';
   for(const item of [...grouped.values()].sort((a,b)=>String(a.airportName||a.airportKey).localeCompare(String(b.airportName||b.airportKey)))){
    const li=doc.createElement('li');
    li.textContent=String(item.airportName||item.airportKey)+' ('+String(item.airportCode||'—')+') — '+[...item.codes].sort().join(', ')+' · '+String(item.provider||'Approved provider');
    ul.append(li);
   }
   airportDisclosure.append(ul);
  }
  renderMaintenanceAirportNetwork(airportDisclosure,sites);
  host.append(airportDisclosure);
 }
 function renderMaintenanceAirportNetwork(airportDisclosure,sites){
  const existing=airportDisclosure.querySelector('.fleet-maintenance-worldwide');if(existing)existing.remove();
  const network=cabinConfigurationManager?.getDirectory()||[];
  if(network.length){
   const worldwide=doc.createElement('div');worldwide.className='fleet-maintenance-worldwide';airportDisclosure.append(worldwide);
   const h=doc.createElement('h4');h.textContent='Worldwide maintenance network';worldwide.append(h);
   const p=doc.createElement('p');p.className='hint';p.textContent='Directory facilities are not automatically approved for this aircraft.';worldwide.append(p);
   const ul=doc.createElement('ul');ul.className='fleet-maintenance-location-list fleet-maintenance-location-columns';
   const approved=new Set(sites.map(s=>s.airportKey+'|'+s.provider));
   for(const facility of network.filter(x=>!approved.has(x.airportKey+'|'+x.provider)).sort((a,b)=>String(a.airportName).localeCompare(String(b.airportName)))){
    const li=doc.createElement('li');li.textContent=facility.airportName+' ('+facility.airportCode+') · '+facility.provider+' — '+(facility.researchStatus==='provider_supported'?'Type approval required':'Research pending');ul.append(li);
   }
   worldwide.append(ul);
  }
 }
 async function verifiedRoutineClock(){
  const fetcher=doc.defaultView?.fetch?.bind(doc.defaultView)||globalThis.fetch;
  const response=await fetcher(WORLD_TIME_URL,{method:'GET',headers:{Accept:'application/json'},cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
  if(!response?.ok)throw Error('Game time unavailable');
  const epoch=verifyWorldTimeResponse(await response.json());
  if(epoch===null)throw Error('Game time unavailable');
  return epoch;
 }
 async function refreshMaintenanceNext(aircraftId,host=$('fleet-maintenance-preview')){
  if(!host||!aircraftId)return;
  const airlineId=data.airline?.id,scheduler=data.scheduler;
  const cells=[...host.querySelectorAll('[data-maintenance-next]')];
  const current=()=>selectedFleetAircraftId===aircraftId&&data.airline?.id===airlineId&&cells.every(cell=>cell.isConnected!==false);
  const paint=(jobs,now,verified)=>{
   if(!current())return;
   for(const cell of cells){
    const code=cell.dataset.maintenanceNext;
    const label=nextScheduledMaintenanceLabel(code,jobs,now);
    cell.replaceChildren();
    const text=doc.createElement('span');text.textContent=verified||code==='daily'||code==='weekly'?label.label:'Unavailable';cell.append(text);
    const status=doc.createElement('small');status.className='fleet-maintenance-next-status';status.textContent=verified?label.status:code==='daily'||code==='weekly'?'Default · booking unverified':'';
    if(status.textContent)cell.append(status);
   }
  };
  if(!data.connected||!airlineId||typeof scheduler?.maintenanceJobStatus!=='function'){paint([],null,false);return;}
  try{
   const result=await scheduler.maintenanceJobStatus({airlineId,aircraftInventoryId:aircraftId});
   if(result?.status!=='game_maintenance_jobs'||result.flightActivated!==false||result.ledgerPosted!==false||!Array.isArray(result.jobs))throw Error('Unverified jobs');
   paint(result.jobs,result.gameNowUtc,true);
  }catch{paint([],null,false);}
 }
 const routineSelections=new Map();
 function renderRoutineMaintenanceAppointments(host,aircraft){
  const root=doc.createElement('div');root.className='fleet-routine-maintenance';
  const heading=doc.createElement('h4');heading.textContent='Schedule daily and weekly checks';root.append(heading);
  const note=doc.createElement('p');note.className='hint';note.textContent='Berlin game time. Confirmed bookings appear in Flight schedule. Default times are not reservations; recurring automatic booking is not yet supported.';root.append(note);
  const airlineId=data.airline?.id,aircraftId=aircraft.id,scheduler=data.scheduler;
  const valid=()=>selectedFleetAircraftId===aircraftId&&data.airline?.id===airlineId&&root.isConnected!==false;
  const columns=doc.createElement('div');columns.className='fleet-routine-columns';root.append(columns);
  const indicators=new Map();
  async function refreshRoutineStatus(){
   if(!data.connected||!airlineId||typeof scheduler?.aircraftCalendar!=='function')return;
   try{
    const result=await scheduler.aircraftCalendar(airlineId);
    if(!valid())return;
    if(result?.status!=='verified_aircraft_calendar'||result.readOnly!==true||!Array.isArray(result.events))throw Error('Unverified calendar');
    for(const [code,indicator] of indicators){
     const booking=result.events.filter(e=>e.aircraftInventoryId===aircraftId&&e.kind==='maintenance'&&['scheduled','in_progress','payment_required','reserved'].includes(e.status)&&String(e.label||'').toLowerCase().startsWith(code+' check')).sort((a,b)=>Date.parse(a.startUtc)-Date.parse(b.startUtc))[0];
     indicator.textContent=booking?prettyFleetText(booking.status)+' · '+formatPlayerDate(booking.startUtc,{timeZone:'Europe/Berlin',includeTime:true})+' Berlin':'Not booked in the current calendar';
    }
   }catch{if(valid())for(const indicator of indicators.values())indicator.textContent='Booking status unavailable';}
  }
  for(const code of ['daily','weekly']){
   const key=aircraftId+':'+code,previous=routineSelections.get(key);
   const row=doc.createElement('div');row.className='fleet-routine-check';
   const label=doc.createElement('strong');label.textContent=code==='daily'?'Daily check':'Weekly check';
   const time=doc.createElement('input');time.type='time';time.value=previous?.time||(code==='daily'?'01:00':'02:00');time.setAttribute('aria-label',label.textContent+' time (Berlin)');
   const day=doc.createElement('input');day.type='date';day.className='fleet-routine-date';day.setAttribute('aria-label','Weekly check date (Berlin)');day.hidden=code==='daily';day.value=previous?.date||'';
   const review=doc.createElement('button');review.type='button';review.className='secondary aircraft-market-compact-button';review.textContent='Review booking';
   const confirm=doc.createElement('button');confirm.type='button';confirm.className='primary aircraft-market-compact-button';confirm.textContent='Confirm booking';confirm.hidden=true;
   const feedback=doc.createElement('p');feedback.className='hint';feedback.setAttribute('role','status');
   const indicator=doc.createElement('p');indicator.className='hint fleet-routine-status';indicator.textContent='Booking status unavailable';indicator.setAttribute('role','status');indicators.set(code,indicator);
   row.append(label,time,day,review,confirm,indicator,feedback);columns.append(row);
   let quote=null,generation=0;
   const invalidate=()=>{generation++;quote=null;confirm.hidden=true;confirm.disabled=true;feedback.textContent='';routineSelections.set(key,{time:time.value,date:day.value});};
   time.addEventListener('change',invalidate);day.addEventListener('change',invalidate);
   void verifiedRoutineClock().then(epoch=>{if(!valid()||code!=='weekly')return;const p=routineParts(epoch),base=Date.parse(p.year+'-'+p.month+'-'+p.day+'T00:00:00Z');day.min=new Date(base).toISOString().slice(0,10);day.max=new Date(base+7*86400000).toISOString().slice(0,10);if(!day.value)day.value=nextRoutineMaintenanceDate(epoch,code,time.value)||'';}).catch(()=>{});
   review.disabled=!data.connected||!airlineId||typeof scheduler?.maintenanceProviderQuotes!=='function';
   if(review.disabled)feedback.textContent='Maintenance quote service unavailable.';
   review.addEventListener('click',async()=>{
    if(!valid()||review.disabled)return;
    const generationId=++generation;quote=null;confirm.hidden=true;review.disabled=true;feedback.textContent='Checking appointment and provider…';
    try{
     const epoch=await verifiedRoutineClock();
     const date=code==='daily'?nextRoutineMaintenanceDate(epoch,code,time.value):day.value;
     const startUtc=routineMaintenanceUtc(date,time.value);
     if(!startUtc||Date.parse(startUtc)<epoch+60000||Date.parse(startUtc)>epoch+7*86400000)throw Error('Select a valid appointment within the next seven game days.');
     const currentAircraft=marketSnapshot?.fleet?.find(x=>x.id===aircraftId);
     if(currentAircraft?.locationStatus!=='grounded'||!currentAircraft.locationAirportKey)throw Error('The aircraft must have a verified ground airport. Use the maintenance provider planner for other locations.');
     const airportKey=currentAircraft.locationAirportKey;
     const q=await scheduler.maintenanceProviderQuotes({airlineId,aircraftInventoryId:aircraftId,checkCode:code,airportKey});
     if(!valid()||generationId!==generation)return;
     if(q?.status!=='ai_maintenance_quote_directory'||q.readOnly!==true||q.bookable!==false||!Array.isArray(q.quotes))throw Error('Provider quote unavailable.');
     const offers=q.quotes.filter(x=>x.airportKey===airportKey&&typeof x.providerKey==='string'&&Number(x.priceUsd)>0&&Number(x.durationMinutes)>0);
     const provider=offers.find(x=>x.providerKey===airportKey+':standard')||offers.sort((a,b)=>Number(a.priceUsd)-Number(b.priceUsd))[0];
     if(!provider)throw Error('No compatible local maintenance provider.');
     quote={airlineId,aircraftInventoryId:aircraftId,checkCode:code,airportKey,providerKey:provider.providerKey,startUtc};
     feedback.textContent=formatPlayerDate(startUtc,{timeZone:'Europe/Berlin',includeTime:true})+' Berlin · '+provider.providerName+' · '+usd(provider.priceUsd)+' · '+provider.durationMinutes+' minutes. Schedule conflicts are checked on confirmation.';
     confirm.hidden=false;confirm.disabled=typeof scheduler.maintenanceProviderBook!=='function';
     if(confirm.disabled)feedback.textContent+=' Booking service unavailable.';
     else if(doc.defaultView?.location?.hostname==='localhost')feedback.textContent+=' Confirming can create a real game reservation if local maintenance booking is enabled.';
    }catch(error){if(valid()&&generationId===generation)feedback.textContent=error?.message||'Appointment quote unavailable.';}
    finally{if(valid())review.disabled=false;}
   });
   confirm.addEventListener('click',async()=>{
    if(!valid()||confirm.disabled||!quote||typeof scheduler.maintenanceProviderBook!=='function')return;
    const request=quote;confirm.disabled=true;review.disabled=true;time.disabled=true;day.disabled=true;feedback.textContent='Checking aircraft availability and confirming the appointment…';
    try{
     const result=await scheduler.maintenanceProviderBook(request);
     if(!valid())return;
     if(result?.status!=='scheduled'||result.created!==true){
      const reason={maintenance_relocation_required:'The aircraft must travel to the provider first.',future_aircraft_position_not_confirmed:'Future aircraft location cannot be verified.',maintenance_flight_conflict:'The appointment overlaps a flight or turnaround.',provider_capacity_unavailable:'The provider is unavailable at this time.',aircraft_already_booked_for_maintenance:'This aircraft already has a maintenance booking.',game_maintenance_insufficient_funds:'Insufficient available funds.',invalid_maintenance_start:'The appointment is outside the allowed booking window.'};
      feedback.textContent=reason[result?.status]||'Booking was not confirmed. No new appointment is shown.';return;
     }
     if(result.checkCode!==request.checkCode||result.providerKey!==request.providerKey||result.airportKey!==request.airportKey||Date.parse(result.startUtc)!==Date.parse(request.startUtc)||result.chargedNow!==false||result.ledgerPosted!==false)throw Error('Unverified maintenance booking');
     feedback.textContent='Maintenance appointment confirmed. Updating the aircraft timeline.';quote=null;confirm.hidden=true;
     void loadGameMaintenanceJobs(aircraftId);void loadAirlineSchedule();void refreshMaintenanceCompleted(aircraftId);void refreshRoutineStatus();void refreshMaintenanceNext(aircraftId);
    }catch(error){if(valid())feedback.textContent=error?.message==='LOCAL_MAINTENANCE_BOOKINGS_DISABLED'?'Local booking is disabled. Start the preview with AIRLINERRA_LOCAL_MAINTENANCE_BOOKINGS=1 to allow real maintenance reservations.':'Booking confirmation could not be verified. Refresh the schedule before retrying.';}
    finally{if(valid()){review.disabled=false;time.disabled=false;day.disabled=false;confirm.disabled=true;}}
   });
  }
  host.append(root);void refreshRoutineStatus();
 }
 let completedRefreshBusy=false;
 async function refreshMaintenanceCompleted(aircraftId){
  if(completedRefreshBusy||!aircraftId||selectedFleetAircraftId!==aircraftId||!data.connected||!data.airline?.id||typeof data.fleetClient?.maintenancePreview!=='function')return;
  const airlineId=data.airline.id;
  completedRefreshBusy=true;
  try{
   const result=await data.fleetClient.maintenancePreview({airlineId,aircraftInventoryId:aircraftId});
   if(selectedFleetAircraftId!==aircraftId||data.airline?.id!==airlineId||result?.airlineId!==airlineId||result.aircraftInventoryId!==aircraftId||result.previewOnly!==true||!Array.isArray(result.checks)||result.checks.length!==6)return;
   for(const check of result.checks){
    const cell=[...($('fleet-maintenance-preview')?.querySelectorAll('[data-maintenance-completed]')||[])].find(el=>el.dataset.maintenanceCompleted===String(check.checkCode));
    if(cell)cell.textContent=check.lastCompletedUtc?formatPlayerDate(check.lastCompletedUtc):'Not recorded';
   }
  }catch{}finally{completedRefreshBusy=false;}
 }
 doc.defaultView?.setInterval?.(()=>{const view=doc.querySelector('[data-player-view="fleet-aircraft"]');if(view&&!view.hidden){void refreshMaintenanceCompleted(selectedFleetAircraftId);void refreshMaintenanceNext(selectedFleetAircraftId);}},60000);
 let upcomingFlightVersion=0,upcomingFlightUpdated=0;
 const UPCOMING_BOOKING_REFRESH_MS=8*60*60*1000;
 doc.defaultView?.setInterval?.(()=>{const view=doc.querySelector('[data-player-view="fleet-aircraft"]');if(view&&!view.hidden&&selectedFleetAircraftId&&Date.now()-upcomingFlightUpdated>=UPCOMING_BOOKING_REFRESH_MS)void loadAircraftUpcomingFlights(selectedFleetAircraftId,true);},60000);
 async function loadAircraftUpcomingFlights(aircraftId,background=false){
  const ticket=++upcomingFlightVersion,airlineId=data.airline?.id,scheduler=data.scheduler,host=$('fleet-next-flights-content');
  if(!host)return;
  if(!background)host.textContent='Loading verified flight schedule…';
  const current=()=>ticket===upcomingFlightVersion&&selectedFleetAircraftId===aircraftId&&data.airline?.id===airlineId;
  if(!data.connected||!airlineId||!aircraftId||typeof scheduler?.aircraftCalendar!=='function'){host.textContent='Verified flight schedule unavailable.';return;}
  try{
   const fetcher=doc.defaultView?.fetch?.bind(doc.defaultView)||globalThis.fetch;
   const r=await scheduler.aircraftCalendar(airlineId);
   const time=r?.localWorld1?Date.now():await fetcher(WORLD_TIME_URL,{method:'GET',headers:{Accept:'application/json'},cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'}).then(async response=>response.ok?verifyWorldTimeResponse(await response.json()):null).catch(()=>null);
   if(!current())return;
   if(r?.status!=='verified_aircraft_calendar'||r.readOnly!==true||!Array.isArray(r.fleet)||!Array.isArray(r.events)||(!r.localWorld1&&!Number.isFinite(time)))throw Error('Unverified calendar');
   const cutoff=r.localWorld1?Date.now():time;
   const events=r.events.filter(e=>e.aircraftInventoryId===aircraftId&&['flight','relocation','transfer'].includes(e.kind)&&!['arrived','completed','cancelled','in_flight','departed','closed'].includes(e.status)&&(e.kind==='transfer'||Date.parse(e.startUtc)>=cutoff&&Date.parse(e.arrivalUtc)>Date.parse(e.startUtc))).sort((a,b)=>(Date.parse(a.startUtc)||Infinity)-(Date.parse(b.startUtc)||Infinity)||String(a.id).localeCompare(String(b.id))).slice(0,10);
   upcomingFlightUpdated=Date.now();
   host.replaceChildren();
   const el=(parent,tag,label,cls)=>{const n=doc.createElement(tag);if(label!=null)n.textContent=String(label);if(cls)n.className=cls;parent.append(n);return n;};
   if(!events.length){el(host,'p',r.commercialCalendarAvailable===false?'No verified transfer bookings. Commercial calendar temporarily unavailable.':'No upcoming scheduled aircraft movements in the available seven-day calendar.','hint');return;}
   const table=el(el(host,'div',null,'fleet-maintenance-scroll'),'table',null,'fleet-maintenance-table fleet-history-table');
   table.classList.add('fleet-flight-aligned');
   const cols=el(table,'colgroup');for(let i=0;i<8;i++)el(cols,'col');
   const header=el(el(table,'thead'),'tr');
   for(const label of ['Flight','From','To','Departure (UTC)','Arrival (UTC)','Airborne time','Sold tickets','Details'])el(header,'th',label);
   const body=el(table,'tbody'),stamp=v=>Number.isFinite(Date.parse(v))?formatPlayerDate(v,{timeZone:'UTC',includeTime:true}):'Awaiting time',bookingCells=[];
   for(const e of events){
    const row=el(body,'tr'),minutes=e.kind==='transfer'?Number(e.airborneMinutes):Math.round((Date.parse(e.arrivalUtc)-Date.parse(e.startUtc))/60000);
    for(const value of [e.label||'Relocation',e.fromCode||'—',e.toCode||'—',stamp(e.startUtc),stamp(e.arrivalUtc),Number.isFinite(minutes)?Math.floor(minutes/60)+'h '+String(minutes%60).padStart(2,'0')+'m':'Not recorded',e.kind==='flight'?'Loading…':'—'])el(row,'td',value);
    if(e.kind==='flight')bookingCells.push({event:e,cell:row.lastElementChild});
    const cell=el(row,'td');
    if(e.kind==='flight'&&/^[A-Z0-9]{2}[0-9]{1,4}$/.test(e.label||'')){const b=el(cell,'button','View','fleet-history-open');b.type='button';b.dataset.scheduleFlight=e.label;}
    else el(cell,'span',String(e.status||'Scheduled').replaceAll('_',' '));
   }
   el(host,'p',(r.commercialCalendarAvailable===false?'Commercial calendar temporarily unavailable. ':'Commercial calendar: seven game days. ')+'Transfer bookings show verified planned times; departure remains subject to delivery and airport restrictions.','hint');
   if(bookingCells.length){
    const showUnavailable=()=>{for(const entry of bookingCells)entry.cell.textContent='Unavailable';};
    try{
     if(typeof scheduler.list!=='function'||typeof scheduler.operationalBookings!=='function')throw Error('Bookings unavailable');
     const list=await scheduler.list(airlineId);
     if(!current())return;
     const plans=Array.isArray(list?.plans)?list.plans:[];
     const cached=new Map();
     await Promise.all(bookingCells.map(async({event:e,cell})=>{
      try{
       const matches=plans.filter(p=>p.aircraftInventoryId===aircraftId&&p.flightNumber===e.label&&p.serverScheduleStatus==='active'&&p.serverScheduleOperationallyVerified===true&&typeof p.serverScheduleId==='string');
       if(matches.length!==1)throw Error('Schedule identity unavailable');
       const id=matches[0].serverScheduleId;
       if(!cached.has(id))cached.set(id,scheduler.operationalBookings({airlineId,scheduleId:id}));
       const q=await cached.get(id);
       if(!current())return;
       if(q?.status!=='operating_booking_window'||q.readOnly!==true||q.scheduleId!==id||!Array.isArray(q.occurrences))throw Error('Unverified bookings');
       cell.textContent=scheduledFlightTicketLabel(e,q.occurrences);
      }catch{if(current())cell.textContent='Unavailable';}
     }));
    }catch{if(current())showUnavailable();}
   }
  }catch{if(current()&&!background)host.textContent='Verified flight schedule unavailable. Reopen this aircraft to retry.';}
 }
 let historyFetchVersion=0;
 async function loadAircraftHistory(aircraftId,background=false){
  const ticket=++historyFetchVersion,airlineId=data.airline?.id,scheduler=data.scheduler,host=$('fleet-flight-history-content'),cost=$('fleet-detail-operating-cost');
  if(!host||!cost)return;
  if(!background){host.textContent='Loading verified flight history…';cost.textContent='Loading verified operating costs…';}
  const current=()=>ticket===historyFetchVersion&&selectedFleetAircraftId===aircraftId&&data.airline?.id===airlineId;
  const unavailable=()=>{if(background)return;host.textContent='Verified flight history unavailable. Reopen this aircraft to retry.';cost.textContent='Verified operating costs unavailable';};
  if(!data.connected||!airlineId||!aircraftId||typeof scheduler?.aircraftHistory!=='function'){unavailable();return;}
  try{
   const r=await scheduler.aircraftHistory({airlineId,aircraftInventoryId:aircraftId});
   if(!current())return;
   if(r?.status!=='verified_aircraft_history'||r.readOnly!==true||r.aircraftInventoryId!==aircraftId||!Array.isArray(r.flights)||r.flights.length>10||!Number.isInteger(r.completedCount)||!Number.isInteger(r.settledCount)||r.completedCount<r.flights.length||r.settledCount<0||r.settledCount>r.completedCount)throw Error('Invalid history');
   const money=n=>n===null||n===undefined?'Not settled':usd(n);
   cost.textContent=r.settledCount>0&&r.averageCostUsd!=null?usd(r.averageCostUsd)+' · '+r.settledCount+' settled flight'+(r.settledCount===1?'':'s'):r.completedCount===0?'Not calculated — no operated flights':'Awaiting flight settlement';
   const starter=r.starterAllocation;
   const aircraft=marketSnapshot?.fleet?.find(x=>x.id===aircraftId);
   if(starter?.kind==='original_airline_starter_allocation'&&Number.isFinite(Date.parse(starter.assignedAt))&&!aircraft?.acquisitionType){
    $('fleet-detail-acquisition-type').textContent='Starter aircraft allocation';
    $('fleet-detail-acquisition-date').textContent=fmtAircraftDate(starter.assignedAt);
    $('fleet-detail-upfront').textContent='$0.00 (no purchase charge)';
    $('fleet-detail-monthly-lease').textContent='Not applicable';
    $('fleet-detail-contract-months').textContent='Not applicable';
   }
   host.replaceChildren();
   const el=(parent,tag,label,cls)=>{const n=doc.createElement(tag);if(label!=null)n.textContent=String(label);if(cls)n.className=cls;parent.append(n);return n;};
   if(r.flights.length===0){el(host,'p','No completed flights recorded for this aircraft.','hint');return;}
   const stamp=v=>Number.isFinite(Date.parse(v))?formatPlayerDate(v,{timeZone:'UTC',includeTime:true}):'Not recorded';
   const duration=n=>Number.isInteger(n)&&n>0?Math.floor(n/60)+'h '+String(n%60).padStart(2,'0')+'m':'Not recorded';
   const scroll=el(host,'div',null,'fleet-maintenance-scroll');
   const table=el(scroll,'table',null,'fleet-maintenance-table fleet-history-table');
   table.classList.add('fleet-flight-aligned');
   const cols=el(table,'colgroup');for(let i=0;i<9;i++)el(cols,'col');
   table.classList.add('fleet-flight-aligned-history');
   const header=el(el(table,'thead'),'tr');
   for(const label of ['Flight','From','To','Departure (UTC)','Arrival (UTC)','Airborne time','Passengers','Operating cost','Details'])el(header,'th',label);
   const body=el(table,'tbody'),financialRequests=new Map();
   const modal=el(host,'dialog',null,'route-calculator-dialog fleet-flight-financial-dialog');modal.setAttribute('aria-label','Completed flight financial details');
   for(const flight of r.flights){
    if(typeof flight?.occurrenceId!=='string'||!Number.isInteger(flight.airborneMinutes)||flight.airborneMinutes<=0||!Number.isFinite(Date.parse(flight.departureUtc))||!Number.isFinite(Date.parse(flight.arrivalUtc)))throw Error('Unverified flight row');
    const row=el(body,'tr');
    const flightLabel=flight.flightNumber||flight.movementLabel||'Relocation';
    for(const value of [flightLabel,flight.fromCode,flight.toCode,stamp(flight.departureUtc),stamp(flight.arrivalUtc),duration(flight.airborneMinutes),flight.passengers??'—',money(flight.costUsd)])el(row,'td',value);
    const cell=el(row,'td');const more=el(cell,'button','View','fleet-history-open');
    more.type='button';more.setAttribute('aria-haspopup','dialog');
    const details=doc.createElement('div');details.className='fleet-flight-dialog-content';
    el(details,'h3',flightLabel+' · '+flight.fromCode+' → '+flight.toCode);
    el(details,'p',stamp(flight.departureUtc)+' UTC → '+stamp(flight.arrivalUtc)+' UTC','hint');
    el(details,'p','Actual flying time: '+duration(flight.airborneMinutes)+' · Passengers: '+(flight.passengers??'Not recorded')+' · Cargo: '+(flight.cargoTonnes??'Not recorded')+' t');
    const breakdown=el(details,'div',null,'fleet-flight-financial-breakdown');
    const renderBreakdown=(lines)=>{
     breakdown.replaceChildren();
     for(const group of groupAircraftFlightFinancialLines(lines)){
      const section=el(breakdown,'section',null,'fleet-flight-financial-group');el(section,'h4',group.title);
      for(const [label,value,cls] of group.lines){const line=el(section,'div',null,'fleet-flight-financial-line');el(line,'span',label);el(line,'strong',value,cls);if(label==='Balance')line.classList.add('fleet-flight-final-balance');}
     }
    };
    const exactMoney=n=>n==null?'Not settled':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(n));
    const fallback=()=>[
     ['Total revenue',exactMoney(flight.incomeUsd)],['Fuel',exactMoney(flight.fuelCostUsd)],['Airport and navigation',exactMoney(flight.airportCostUsd)],['Other expenses',exactMoney(flight.otherCostUsd)],['Total operating cost',exactMoney(flight.costUsd)],
     ['Balance',flight.incomeUsd!=null&&flight.costUsd!=null?exactMoney(Number(flight.incomeUsd)-Number(flight.costUsd)):'Not settled',flight.incomeUsd!=null&&flight.costUsd!=null?balanceClass(Number(flight.incomeUsd)-Number(flight.costUsd)):'']
    ];
    renderBreakdown(fallback());
    let fullLoaded=false,fullLoading=false;
    const loadFull=async()=>{
     if(fullLoaded||fullLoading)return;
     // Newer API responses carry the exact aircraft settlement directly.
     if(flight.financialDetails){renderBreakdown(settledFlightFinancialLines(flight.financialDetails));fullLoaded=true;return;}
     if(!flight.scheduleId||typeof scheduler.routeFinancials!=='function'){el(breakdown,'p','Additional itemized settlement data is unavailable for this movement.','hint');fullLoaded=true;return;}
     fullLoading=true;
     try{
      if(!financialRequests.has(flight.scheduleId))financialRequests.set(flight.scheduleId,scheduler.routeFinancials({airlineId,scheduleId:flight.scheduleId,loadPercent:0,parkingMinutes:60}));
      const dashboard=validateRouteFinancialDashboard(await financialRequests.get(flight.scheduleId),{serverScheduleId:flight.scheduleId},airlineId);
      if(!current())return;
      const settled=dashboard.history.lastSevenFlights.find(f=>f.physicalFlightId===flight.occurrenceId);
      if(!settled)throw Error('Individual settlement not in route history');
      renderBreakdown(settledFlightFinancialLines(settled));fullLoaded=true;
     }catch{if(current()){renderBreakdown(fallback());el(breakdown,'p','Full itemized settlement is unavailable for this flight.','hint');}}
     finally{fullLoading=false;}
    };
    const actions=el(details,'div',null,'dialog-action-row');
    if(/^[A-Z0-9]{2}[0-9]{1,4}$/.test(flight.flightNumber||'')){
     const link=el(actions,'button','Open route details','fleet-history-open');link.type='button';
     link.dataset.scheduleFlight=flight.flightNumber;
    }
    const close=el(actions,'button','Close','secondary route-calculator-compact');close.type='button';close.addEventListener('click',()=>modal.close());
    more.addEventListener('click',()=>{if(modal.open)modal.close();modal.replaceChildren(details);modal.showModal();void loadFull();});
    details.querySelector('[data-schedule-flight]')?.addEventListener('click',()=>{if(modal.open)modal.close();});
   }
   el(host,'p','Newest completed flights first. Operating costs reflect posted settlements; separate company expenses are excluded unless included in the flight settlement.','hint');
  }catch{if(current())unavailable();}
 }
 let reliabilityFetchVersion=0;
 async function loadAircraftReliability(aircraftId){
  const ticket=++reliabilityFetchVersion,airlineId=data.airline?.id,scheduler=data.scheduler;
  const host=$('fleet-operational-reliability'),notice=$('fleet-reliability-notice');
  if(!host||!notice)return;
  const fields=['condition','utilization','rating','risk'];
  const write=(key,value)=>{const e=$('fleet-reliability-'+key);if(e)e.textContent=value;};
  fields.forEach(k=>write(k,'—'));notice.textContent='Loading game reliability…';
  if(!data.connected||!airlineId||!aircraftId||typeof scheduler?.aircraftReliability!=='function'){notice.textContent='Reliability records unavailable.';return;}
  try{
   const r=await scheduler.aircraftReliability({airlineId,aircraftInventoryId:aircraftId});
   if(ticket!==reliabilityFetchVersion||selectedFleetAircraftId!==aircraftId||data.airline?.id!==airlineId)return;
   if(r?.status!=='aircraft_reliability_preview'||r.aircraftInventoryId!==aircraftId||r.readOnly!==true||r.dispatchEffectsEnabled!==false||['conditionPct','utilizationPct','operationalReliabilityPct','technicalDelayProbabilityPct'].some(k=>typeof r[k]!=='number'||!Number.isFinite(r[k])||r[k]<0||r[k]>100))throw Error('Reliability unavailable');
   const pct=x=>Number(x).toLocaleString('en-US',{maximumFractionDigits:2})+'%';
   write('condition',pct(r.conditionPct));write('utilization',pct(r.utilizationPct)+(r.overloaded?' · Overutilized':''));write('rating',pct(r.operationalReliabilityPct));write('risk',pct(r.technicalDelayProbabilityPct));
   const condition=$('fleet-detail-condition');if(condition)condition.textContent=pct(r.conditionPct);
   notice.textContent='Game estimate from actual flight activity and condition. Technical delays are not yet active. Scheduled utilization is shown separately in the aircraft calendar.';
  }catch{if(ticket===reliabilityFetchVersion)notice.textContent='Reliability records unavailable.';}
 }
 async function loadMaintenancePreview(aircraftId){
  const ticket=++maintenanceFetchVersion;
  void loadAircraftHistory(aircraftId);
  if(isReturnedAircraft(marketSnapshot?.fleet?.find(a=>a.id===aircraftId)))return;
  void loadAircraftReliability(aircraftId);
  void loadAircraftUpcomingFlights(aircraftId);
  const airlineId=data.airline?.id,client=data.fleetClient;
  maintenanceLast=null;renderMaintenancePreview();
  if(!data.connected||!airlineId||!client?.maintenancePreview){
   const host=$('fleet-maintenance-preview');
   if(host)host.textContent='Maintenance records are not connected.';return;
  }
  try{
   const result=await client.maintenancePreview({airlineId,aircraftInventoryId:aircraftId});
   if(ticket!==maintenanceFetchVersion||selectedFleetAircraftId!==aircraftId||
     data.airline?.id!==airlineId)return;
   if(result?.airlineId!==airlineId||result.aircraftInventoryId!==aircraftId||
      !Array.isArray(result.checks)||result.checks.length!==6||
      result.previewOnly!==true||result.canScheduleMaintenance!==false)
    throw Error('Invalid maintenance preview');
   maintenanceLast=result;renderMaintenancePreview();
  }catch{
   if(ticket!==maintenanceFetchVersion)return;
   const host=$('fleet-maintenance-preview');
   if(host)host.textContent='Maintenance cycle is temporarily unavailable. Your aircraft ownership and flight data are unchanged.';
  }
 }
 let providerQuoteVersion=0;
 async function loadMaintenanceProviderQuotes(aircraftId){
  const ticket=++providerQuoteVersion,host=$('fleet-maintenance-providers'),airlineId=data.airline?.id,checkCode=gameServiceSelectedCheck;
  if(!host)return;
  host.textContent='Loading provider quotes…';
  if(typeof data.scheduler?.maintenanceProviderQuotes!=='function'||!airlineId||!aircraftId){host.textContent='Provider quotes unavailable.';return;}
  try{
   const [q,policyReply,tripReply]=await Promise.all([data.scheduler.maintenanceProviderQuotes({airlineId,aircraftInventoryId:aircraftId,checkCode}),data.scheduler.maintenancePolicyList({airlineId,aircraftInventoryId:aircraftId}),data.scheduler.maintenanceRelocationStatus({airlineId,aircraftInventoryId:aircraftId}).catch(()=>null)]);
   if(policyReply?.status!=='aircraft_auto_maintenance_policies'||!Array.isArray(policyReply.policies))throw Error('Policy unavailable');
   const policy=policyReply.policies.find(x=>x.checkCode===checkCode);
   if(ticket!==providerQuoteVersion||selectedFleetAircraftId!==aircraftId||data.airline?.id!==airlineId||gameServiceSelectedCheck!==checkCode)return;
   if(q?.status!=='ai_maintenance_quote_directory'||q.readOnly!==true||q.bookable!==false||!Array.isArray(q.quotes))throw Error('Invalid provider directory');
   host.replaceChildren();
   const tripStatus=doc.createElement('div');host.append(tripStatus);
   const tripNote=doc.createElement('p');tripNote.className='hint';tripNote.textContent=tripReply?.bookingEnabled?'Maintenance relocation booking available.':'Relocation reservations are not released yet.';tripStatus.append(tripNote);
   const stillSelected=()=>ticket===providerQuoteVersion&&selectedFleetAircraftId===aircraftId&&data.airline?.id===airlineId&&gameServiceSelectedCheck===checkCode;
   for(const trip of Array.isArray(tripReply?.trips)?tripReply.trips:[]){
    const row=doc.createElement('div');row.className='fleet-detail-row';
    const desc=doc.createElement('span');desc.textContent=trip.providerName+' | '+trip.checkCode.toUpperCase()+' | '+trip.status+(trip.lastResult?' · '+trip.lastResult.replaceAll('_',' '):'')+' | Paid USD '+Number(trip.paidUsd).toLocaleString('en-US');row.append(desc);
    if(trip.canCancelBeforeDeparture||trip.canCancelReturn){
     const cancelTrip=doc.createElement('button');cancelTrip.type='button';cancelTrip.className='secondary';cancelTrip.textContent=trip.canCancelReturn?'Cancel return — stay at provider':'Cancel trip';
     const warning=doc.createElement('span');row.append(cancelTrip,warning);
     let armed=false;
     cancelTrip.addEventListener('click',async()=>{
      if(!stillSelected()||cancelTrip.disabled)return;
      if(!armed){armed=true;cancelTrip.textContent='Confirm cancellation';warning.textContent=trip.canCancelReturn?'Aircraft will remain at the provider; paid expenses are not refunded.':'All unused airport slots will be released.';return;}
      cancelTrip.disabled=true;
      try{const r=await data.scheduler.maintenanceRelocationCancel({airlineId,aircraftInventoryId:aircraftId,tripId:trip.tripId});if(r?.cancelled!==true){warning.textContent=String(r?.status||'Cancellation not confirmed').replaceAll('_',' ');cancelTrip.disabled=false;return;}if(stillSelected()){await loadGameMaintenanceJobs(aircraftId);void loadAirlineSchedule();}}
      catch{warning.textContent='Cancellation not verified. Refresh the status.';cancelTrip.disabled=false;}
     });
    }
    if(trip.canCancelReturn&&tripReply.bookingEnabled){
     const recoveryTime=doc.createElement('input');recoveryTime.type='datetime-local';recoveryTime.setAttribute('aria-label','Replacement return departure, local time');
     const recover=doc.createElement('button');recover.type='button';recover.className='secondary';recover.textContent='Reserve replacement return';
     const recoveryNote=doc.createElement('span');row.append(recoveryTime,recover,recoveryNote);
     recover.addEventListener('click',async()=>{
      if(!stillSelected()||recover.disabled)return;
      const stamp=recoveryTime.value?new Date(recoveryTime.value):null;
      if(!stamp||!Number.isFinite(stamp.getTime())){recoveryNote.textContent='Select a new departure time.';return;}
      recover.disabled=true;
      try{
       const r=await data.scheduler.maintenanceRelocationRecover({airlineId,aircraftInventoryId:aircraftId,tripId:trip.tripId,startUtc:stamp.toISOString().replace(/\.\d{3}Z$/,'Z')});
       if(r?.rescheduled!==true){recoveryNote.textContent=String(r?.status||'Return not confirmed').replaceAll('_',' ');recover.disabled=false;return;}
       if(stillSelected()){await loadGameMaintenanceJobs(aircraftId);void loadAirlineSchedule();}
      }catch{recoveryNote.textContent='Return rescheduling not verified; refresh status.';recover.disabled=false;}
     });
    }
    tripStatus.append(row);
   }
   if(!q.quotes.length){host.textContent='No compatible providers for this check.';return;}
   const label=doc.createElement('label');label.textContent='Airport ';
   const select=doc.createElement('select');label.append(select);host.append(label);
   const airports=[...new Map(q.quotes.map(v=>[v.airportKey,v])).values()];
   for(const a of airports){const opt=doc.createElement('option');opt.value=a.airportKey;opt.textContent=a.airportName+' ('+a.airportCode+')';select.append(opt);}
   const when=doc.createElement('label');when.textContent='Start (your local time; blank = now) ';const start=doc.createElement('input');start.type='datetime-local';when.append(start);host.append(when);
   if(policy?.airportKey&&airports.some(a=>a.airportKey===policy.airportKey))select.value=policy.airportKey;
   const policyStatus=doc.createElement('p');policyStatus.className='hint';policyStatus.textContent=policy?.enabled?'Automatic '+checkCode.toUpperCase()+' maintenance enabled: '+policy.providerKey+' | Maximum $'+Number(policy.maxCostUsd).toLocaleString('en-US')+(policy.allowRelocation?' | Relocation limit USD '+Number(policy.maxTripCostUsd).toLocaleString('en-US'):'')+(policy.lastResult?' | '+policy.lastResult.replaceAll('_',' '):''):'Automatic '+checkCode.toUpperCase()+' maintenance is off.';host.append(policyStatus);
   if(policy?.enabled){
    const disable=doc.createElement('button');disable.type='button';disable.className='secondary';disable.textContent='Disable automatic '+checkCode.toUpperCase();
    disable.addEventListener('click',async()=>{disable.disabled=true;try{
     const r=await data.scheduler.maintenancePolicySave({airlineId,aircraftInventoryId:aircraftId,checkCode,enabled:false});
     if(!r?.saved)throw Error('Not saved');void loadMaintenanceProviderQuotes(aircraftId);
    }catch{policyStatus.textContent='Could not disable policy. Refresh to verify.';disable.disabled=false;}});
    host.append(disable);
   }
   const maxLabel=doc.createElement('label');maxLabel.textContent='Maximum automatic service cost (USD) ';const maxCost=doc.createElement('input');maxCost.type='number';maxCost.min='1';maxCost.max='10000000';maxCost.step='0.01';maxCost.placeholder='Provider quote if empty';if(policy?.enabled)maxCost.value=String(policy.maxCostUsd);maxLabel.append(maxCost);host.append(maxLabel);
   const relocationLabel=doc.createElement('label');const allowRelocation=doc.createElement('input');allowRelocation.type='checkbox';allowRelocation.checked=policy?.allowRelocation===true;relocationLabel.append(allowRelocation,doc.createTextNode(' Allow automatic empty relocation flights'));host.append(relocationLabel);
   const budgetLabel=doc.createElement('label');budgetLabel.textContent='Maximum total cost including outbound, service and return (USD) ';const tripBudget=doc.createElement('input');tripBudget.type='number';tripBudget.min='1';tripBudget.max='10000000';tripBudget.step='0.01';tripBudget.value=policy?.maxTripCostUsd==null?'':String(policy.maxTripCostUsd);budgetLabel.append(tripBudget);host.append(budgetLabel);
   const syncBudget=()=>{budgetLabel.hidden=!allowRelocation.checked;tripBudget.disabled=!allowRelocation.checked;};allowRelocation.addEventListener('change',syncBudget);syncBudget();
   const autoHint=doc.createElement('p');autoHint.className='hint';autoHint.textContent='Automatic relocation is optional and may reserve maintenance before it is due. Existing commercial flights are not cancelled. Relocation remains subject to release and aircraft availability.';host.append(autoHint);
   const feedback=doc.createElement('p');feedback.className='hint';feedback.setAttribute('role','status');host.append(feedback);
   const offers=doc.createElement('div');host.append(offers);
   const draw=()=>{offers.replaceChildren();for(const v of q.quotes.filter(x=>x.airportKey===select.value)){
    const line=doc.createElement('div');line.className='fleet-detail-row';
    const name=doc.createElement('span');name.textContent=v.providerName;
    const detail=doc.createElement('strong');const minutes=Number(v.durationMinutes);
    detail.textContent='$'+Number(v.priceUsd).toLocaleString('en-US')+' / '+Math.floor(minutes/60)+'h '+(minutes%60?minutes%60+'m':'')+' / quality '+v.qualityRating+'%';
    const book=doc.createElement('button');book.type='button';book.className='secondary';book.textContent='Reserve';book.disabled=gameServiceHasActive;
    book.addEventListener('click',async()=>{
     if(book.disabled||data.airline?.id!==airlineId||selectedFleetAircraftId!==aircraftId||gameServiceSelectedCheck!==checkCode)return;
     const stamp=start.value?new Date(start.value):null;
     if(stamp&&!Number.isFinite(stamp.getTime())){feedback.textContent='Choose a valid start time.';return;}
     book.disabled=true;feedback.textContent='Checking aircraft position, schedule and provider capacity…';
     try{
      const r=await data.scheduler.maintenanceProviderBook({airlineId,aircraftInventoryId:aircraftId,checkCode,airportKey:v.airportKey,providerKey:v.providerKey,startUtc:stamp?stamp.toISOString().replace(/\.\d{3}Z$/,'Z'):null});
      if(r?.status!=='scheduled'||r.created!==true){
       const reasons={maintenance_relocation_required:'Aircraft needs to travel to this provider first.',future_aircraft_position_not_confirmed:'Future aircraft position is not confirmed; choose an earlier ground window.',maintenance_flight_conflict:'Maintenance overlaps a flight or turnaround.',provider_capacity_unavailable:'Provider is fully booked for this time.',aircraft_already_booked_for_maintenance:'Complete or cancel the existing maintenance booking first.',game_maintenance_insufficient_funds:'Insufficient available airline funds.',invalid_maintenance_start:'Select a start within the next seven days, at least one minute from now.'};
       feedback.textContent=reasons[r?.status]||'Reservation could not be confirmed.';return;
      }
      await loadGameMaintenanceJobs(aircraftId);void loadAirlineSchedule();void loadMaintenancePreview(aircraftId);
     }catch{feedback.textContent='Provider reservation failed. Refresh to verify booking status.';}finally{book.disabled=gameServiceHasActive;}
    });
    const auto=doc.createElement('button');auto.type='button';auto.className='secondary';auto.textContent=policy?.enabled&&policy.providerKey===v.providerKey?'Update automatic':'Enable automatic';
    auto.addEventListener('click',async()=>{
     if(auto.disabled||data.airline?.id!==airlineId||selectedFleetAircraftId!==aircraftId||gameServiceSelectedCheck!==checkCode)return;
     const limit=maxCost.value?Number(maxCost.value):Number(v.priceUsd);
     if(!Number.isFinite(limit)||limit<Number(v.priceUsd)||limit>10000000){feedback.textContent='Enter a maximum at least as high as this quote.';return;}
     const totalLimit=allowRelocation.checked?Number(tripBudget.value):null;
     if(allowRelocation.checked&&(!Number.isFinite(totalLimit)||totalLimit<limit||totalLimit>10000000)){feedback.textContent='Enter a total-trip budget at least equal to the service limit.';return;}
     auto.disabled=true;
     try{const r=await data.scheduler.maintenancePolicySave({airlineId,aircraftInventoryId:aircraftId,checkCode,airportKey:v.airportKey,providerKey:v.providerKey,enabled:true,maxCostUsd:limit,allowRelocation:allowRelocation.checked,maxTripCostUsd:totalLimit});
      if(!r?.saved)throw Error('Not saved');void loadMaintenanceProviderQuotes(aircraftId);
     }catch{feedback.textContent='Automatic policy not confirmed; refresh to verify.';auto.disabled=false;}
    });
    const relocation=doc.createElement('button');relocation.type='button';relocation.className='secondary';relocation.textContent='Relocation estimate';
    relocation.addEventListener('click',async()=>{
     if(relocation.disabled||data.airline?.id!==airlineId||selectedFleetAircraftId!==aircraftId||gameServiceSelectedCheck!==checkCode)return;
     const stamp=start.value?new Date(start.value):null;
     if(stamp&&!Number.isFinite(stamp.getTime())){feedback.textContent='Choose a valid departure time.';return;}
     relocation.disabled=true;feedback.textContent='Calculating empty flights and maintenance…';
     try{
      const r=await data.scheduler.maintenanceRelocationQuote({airlineId,aircraftInventoryId:aircraftId,checkCode,airportKey:v.airportKey,providerKey:v.providerKey,startUtc:stamp?stamp.toISOString().replace(/\.\d{3}Z$/,'Z'):null});
      if(ticket!==providerQuoteVersion||selectedFleetAircraftId!==aircraftId||gameServiceSelectedCheck!==checkCode)return;
      if(r?.status==='relocation_not_required'){feedback.textContent='Aircraft is already at this airport. Use Reserve instead.';return;}
      if(r?.status!=='maintenance_relocation_quote'||r.bookable!==false||r.readOnly!==true){feedback.textContent='Relocation estimate unavailable: '+String(r?.status||'unknown').replaceAll('_',' ');return;}
      const money=n=>'$'+Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
      const duration=n=>Math.floor(n/60)+'h '+(n%60)+'m';
      const clock=t=>formatPlayerDate(t,{timeZone:'Europe/Berlin',includeTime:true});
      feedback.replaceChildren();
      const parts=[
       'Relocation estimate only — not reserved. All times Berlin.',
       'Outbound: '+clock(r.outbound.departureUtc)+' – '+clock(r.outbound.arrivalUtc)+' | '+duration(r.outbound.flightMinutes)+' | Fuel '+money(r.outbound.fuelCostUsd)+' + fees '+money(r.outbound.airportFeesUsd),
       'Maintenance: '+clock(r.maintenance.startUtc)+' – '+clock(r.maintenance.endUtc)+' | '+money(r.maintenance.priceUsd),
       'Return: '+clock(r.return.departureUtc)+' – '+clock(r.return.arrivalUtc)+' | '+duration(r.return.flightMinutes)+' | Fuel '+money(r.return.fuelCostUsd)+' + fees '+money(r.return.airportFeesUsd),
       'Total estimated cost '+money(r.totalEstimatedUsd)+' | Aircraft unavailable '+duration(r.totalDowntimeMinutes)+' | No passengers or ticket revenue.',
       'Preliminary checks: '+(r.preliminaryBlockers.length?r.preliminaryBlockers.map(x=>x.replaceAll('_',' ').toLowerCase()).join('; '):'no preliminary blockers; slots not reserved.'),
       tripReply?.bookingEnabled?'Reconfirm the quoted cost and reserve all four airport slots.':'Actual relocation booking and execution are not yet released.'
      ];
      for(const part of parts){const p=doc.createElement('span');p.style.display='block';p.textContent=part;feedback.append(p);}
      if(tripReply?.bookingEnabled===true&&r.preliminaryBlockers.length===0&&!tripReply.trips.some(t=>t.status==='reserved')){
       const confirm=doc.createElement('button');confirm.type='button';confirm.className='secondary';confirm.textContent='Confirm relocation — '+money(r.totalEstimatedUsd);feedback.append(confirm);
       const key=crypto.randomUUID();
       confirm.addEventListener('click',async()=>{
        if(confirm.disabled||!stillSelected())return;
        confirm.disabled=true;
        try{
         const result=await data.scheduler.maintenanceRelocationReserve({airlineId,aircraftInventoryId:aircraftId,checkCode,airportKey:v.airportKey,providerKey:v.providerKey,startUtc:new Date(r.outbound.departureUtc).toISOString().replace(/\.\d{3}Z$/,'Z'),expectedTotalUsd:Number(r.totalEstimatedUsd),requestKey:key});
         if(result?.status==='reserved'&&(result.created===true||result.replayed===true)){if(stillSelected()){await loadGameMaintenanceJobs(aircraftId);void loadAirlineSchedule();}return;}
         feedback.textContent='Reservation not confirmed: '+String(result?.status||'unknown').replaceAll('_',' ')+'. Recalculate the quote.';
        }catch{confirm.disabled=false;confirm.textContent='Retry same reservation';}
       });
      }
     }catch{if(ticket===providerQuoteVersion)feedback.textContent='Could not retrieve relocation estimate.';}finally{relocation.disabled=false;}
    });
    line.append(name,detail,book,auto,relocation);offers.append(line);
   }};
   select.addEventListener('change',draw);draw();
  }catch{if(ticket===providerQuoteVersion)host.textContent='Provider quotes unavailable.';}
 }
 async function loadGameMaintenanceJobs(aircraftId){
  const ticket=++gameServiceFetchVersion;
  const panel=$('fleet-game-maintenance-jobs');
  const status=$('fleet-game-maintenance-status');
  const book=$('fleet-game-maintenance-book'),cancel=$('fleet-game-maintenance-cancel');
  if(!panel||!status||!book||!cancel)return;
  panel.hidden=true;book.disabled=true;cancel.hidden=true;
  gameServiceQuotes={};gameServiceHasActive=false;
  if(isReturnedAircraft(marketSnapshot?.fleet?.find(a=>a.id===aircraftId)))return;
  const airlineId=data.airline?.id,scheduler=data.scheduler;
  if(!data.connected||!airlineId||!aircraftId||
     typeof scheduler?.maintenanceJobStatus!=='function'||typeof scheduler?.maintenanceJobBook!=='function')return;
  try{
   const result=await scheduler.maintenanceJobStatus({airlineId,aircraftInventoryId:aircraftId});
   if(ticket!==gameServiceFetchVersion||data.airline?.id!==airlineId||
      selectedFleetAircraftId!==aircraftId)return;
   if(result?.status!=='game_maintenance_jobs'||result.flightActivated!==false||
     result.ledgerPosted!==false||!Array.isArray(result.jobs)||
     result.jobs.length>15)return;
   panel.hidden=false;
   void loadMaintenanceProviderQuotes(aircraftId);
   gameServiceQuotes=result.quotedGameServicePricesUsd&&
     typeof result.quotedGameServicePricesUsd==='object'?
     result.quotedGameServicePricesUsd:{};
   for(const choice of $('fleet-game-maintenance-checks')?.querySelectorAll('[data-game-maint-check]')||[]){
    const code=choice.dataset.gameMaintCheck;
    const price=Number(gameServiceQuotes[code]);
    const label=code==='daily'?'Daily':code==='weekly'?'Weekly':code.toUpperCase();
    choice.textContent=label+(Number.isFinite(price)&&price>0?
      ' · $'+Math.round(price).toLocaleString('en-US'):' · price unavailable');
    choice.disabled=!(Number.isFinite(price)&&price>0);
   }
   const selectedPrice=Number(gameServiceQuotes[gameServiceSelectedCheck]);
   book.textContent=Number.isFinite(selectedPrice)&&selectedPrice>0?
     'Book '+gameServiceSelectedCheck.toUpperCase()+' check — $'+
      Math.round(selectedPrice).toLocaleString('en-US'):'Maintenance price unavailable';
   const active=result.jobs.find(x=>x&&
     ['scheduled','in_progress','payment_required'].includes(x.status));
   const latest=result.jobs[0];
   gameServiceHasActive=Boolean(active);
   const formatGameUtc=utc=>{
    const date=new Date(utc);
    return Number.isFinite(date.getTime())?
      formatPlayerDate(date,{timeZone:'Europe/Berlin',includeTime:true}):'Unknown time';
   };
   if(active){
    const amount=Number(active.quotedCostUsd);
    const label=Number.isFinite(amount)&&amount>0?
      '$'+Math.round(amount).toLocaleString('en-US'):'unknown fee';
    status.textContent=String(active.checkCode||'Maintenance').toUpperCase()+
     (active.providerName?' · '+active.providerName:'')+' — '+String(active.status).replace('_',' ')+
     '. Game service: '+formatGameUtc(active.gameStartUtc)+' to '+
     formatGameUtc(active.gameEndUtc)+'. '+
     (active.status==='payment_required'?
       'The '+label+' game fee is unpaid. Aircraft remains grounded until payment.':
       'Aircraft reserved. The '+label+' game fee posts once when service completes.')+
     ' This is not a real aircraft inspection certificate.';
    book.disabled=true;cancel.hidden=active.status!=='scheduled';
   }else{
    status.textContent=latest?.status==='completed'?
     'Last game maintenance completed: '+formatGameUtc(latest.gameEndUtc)+
     '. Game fee posted. This is not a real aircraft inspection certificate.':
     'No active service booked. Select a game maintenance check to reserve aircraft time.';
    book.disabled=!(Number.isFinite(selectedPrice)&&selectedPrice>0);
    cancel.hidden=true;
   }
  }catch{
   if(ticket!==gameServiceFetchVersion)return;
   panel.hidden=true;
  }
 }
 async function loadCommissioningStatus(aircraftId){
  const ticket=++commissioningFetchVersion;
  const panel=$('fleet-starter-commissioning');
  const status=$('fleet-commissioning-status');
  const button=$('fleet-commissioning-request');
  if(!panel||!status||!button)return;
  panel.hidden=true;button.hidden=true;
  if(isReturnedAircraft(marketSnapshot?.fleet?.find(a=>a.id===aircraftId)))return;
  const airlineId=data.airline?.id,scheduler=data.scheduler;
  if(!data.connected||!airlineId||!aircraftId||
     typeof scheduler?.commissioningStatus!=='function')return;
  try{
   const result=await scheduler.commissioningStatus({airlineId,aircraftInventoryId:aircraftId});
   if(ticket!==commissioningFetchVersion||data.airline?.id!==airlineId||
      selectedFleetAircraftId!==aircraftId)return;
   if(!result||!['not_requested','requested','in_review','reviewed','declined'].includes(result.status)||
      result.flightActivated!==false||result.inspectionCompleted!==false)return;
   panel.hidden=false;
   if(result.status==='in_review'){
    const gameCondition=Number(result.gameConditionPct);
    const gameAge=Number(result.gameAgeYears);
    const gameValid=result.gameConditionPct!==null&&result.gameAgeYears!==null&&
      Number.isFinite(gameCondition)&&gameCondition>=1&&gameCondition<=100&&
      Number.isInteger(gameAge)&&gameAge>=0&&gameAge<=40;
    const checks=Array.isArray(result.gameMaintenanceDue)?result.gameMaintenanceDue:[];
    const dated=checks.filter(c=>c&&typeof c.name==='string'&&
      /^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(c.dueGameDate||''));
    const upcoming=dated.slice(0,2).map(c=>c.name+': '+c.dueGameDate).join(' · ');
    const grounded=result.gameMaintenanceGrounded===true?
      ' A game maintenance check is due; aircraft grounded.':'';
    status.textContent='Game records checked: '+String(result.gameDataChecksPassed||0)+
      ' of 6 passed. '+(gameValid?
       'GAME values (not actual inspection): condition '+gameCondition+'%, age '+
       gameAge+' years.':'Game condition and age not initialized.')+
      (upcoming?' Upcoming checks: '+upcoming+'.':'')+grounded+
      ' Aircraft has NOT received operational clearance.';
   }else if(result.status==='requested'){
    status.textContent='Commissioning requested. Game-data verification is pending. No inspection or flight approval yet.';
   }else if(result.status==='not_requested'){
    status.textContent='No game commissioning requested. This checks recorded aircraft information, but does not automatically approve maintenance or flights.';
   }else if(result.status==='declined'){
    status.textContent='Commissioning was declined. The aircraft remains unavailable for operational approval.';
   }else{
    status.textContent='Commissioning reviewed. Full maintenance and operational release must still pass separately.';
   }
   button.hidden=!['not_requested','requested'].includes(result.status);
   button.textContent=result.status==='requested'?
     'Check commissioning request':'Request game inspection';
  }catch{
   if(ticket!==commissioningFetchVersion)return;
   // Only original starter airframes support this workflow. A failed lookup
   // must not block the aircraft profile or show an untrusted status.
   panel.hidden=true;button.hidden=true;
  }
 }
 function collapseAircraftPicture(){
  const disclosure=$('fleet-aircraft-picture-disclosure');
  if(disclosure)disclosure.open=false;
 }
 let storageReadVersion=0,storagePlanVersion=0,storagePlanContext=null,storagePreviewAvailable=false,storageMutationBusy=false;
 const storageBookingKeys=new Map();
 function closeStoragePlanning(){
  ++storagePlanVersion;storagePlanContext=null;
  const dialog=$('fleet-storage-dialog');if(dialog?.open)dialog.close();
 }
 function storagePlanIsCurrent(ctx,version){
  return storagePlanContext===ctx&&storagePlanVersion===version&&data.connected&&data.airline?.id===ctx.airlineId&&selectedFleetAircraftId===ctx.aircraftInventoryId&&data.fleetClient===ctx.client&&$('fleet-storage-dialog')?.open;
 }
 function resetStorageQuote(){
  if(storagePlanContext)storagePlanContext.verifiedQuote=null;
  if($('fleet-storage-book'))$('fleet-storage-book').disabled=true;
  $('fleet-storage-quote-result')?.replaceChildren();
  const button=$('fleet-storage-quote'),destination=$('fleet-storage-destination'),departure=$('fleet-storage-departure');
  if(button)button.disabled=!(storagePlanContext&&destination?.value&&departure?.value);
 }
 async function searchStorageDestinations(){
  const ctx=storagePlanContext;if(!ctx||storageMutationBusy)return;
  const version=++storagePlanVersion;
  const select=$('fleet-storage-destination'),feedback=$('fleet-storage-planning-feedback');
  select.replaceChildren(new Option('Select an airport',''));select.disabled=true;resetStorageQuote();
  feedback.textContent='Searching approved airports…';
  try{
   const result=await ctx.client.storageDestinations({airlineId:ctx.airlineId,aircraftInventoryId:ctx.aircraftInventoryId,purpose:ctx.purpose,search:$('fleet-storage-search').value.trim()});
   if(!storagePlanIsCurrent(ctx,version))return;
   if(result?.airlineId!==ctx.airlineId||result.aircraftId!==ctx.aircraftInventoryId||result.purpose!==ctx.purpose||result.readOnly!==true||result.actionsReleased!==false||result.status!=='storage_destinations_verified'||!Array.isArray(result.airports)){
    feedback.textContent=result?.status==='active_routes_require_closure'?'Cancel all active routes assigned to this aircraft before relocation.':'Airport search unavailable or aircraft not ready: '+String(result?.status||'Unverified').replaceAll('_',' ');return;
   }
   $('fleet-storage-planning-origin').textContent='Origin: '+String(result.originAirportKey||'Not verified');
   ctx.airports=new Set();
   for(const a of result.airports.slice(0,50)){
    if(typeof a.airportKey!=='string'||ctx.airports.has(a.airportKey))continue;
    ctx.airports.add(a.airportKey);
    select.append(new Option([a.airportCode,a.airportName,a.countryIso,a.scope==='relocation_only'?'Storage only':''].filter(Boolean).join(' · '),a.airportKey));
   }
   select.disabled=ctx.airports.size===0;
   const now=Date.parse(result.serverNowUtc);
   if(Number.isFinite(now)){
    const input=$('fleet-storage-departure');
    input.min=new Date(Math.ceil((now+60000)/60000)*60000).toISOString().slice(0,16);
    input.max=new Date(Math.floor((now+7*86400000)/60000)*60000).toISOString().slice(0,16);
    if(!input.value||input.value<input.min||input.value>input.max)input.value=input.min;
   }
   feedback.textContent=result.searchRequired?'Enter at least two characters to find a return airport.':ctx.airports.size?'Select an airport and departure time.':'No approved matching airports are available.';
   resetStorageQuote();
  }catch{if(storagePlanIsCurrent(ctx,version))feedback.textContent='Storage airport information is temporarily unavailable.';}
 }
 async function quoteStorageRelocation(){
  const ctx=storagePlanContext;if(!ctx||storageMutationBusy)return;
  ctx.verifiedQuote=null;$('fleet-storage-book').disabled=true;
  const destinationAirportKey=$('fleet-storage-destination').value;
  const field=$('fleet-storage-departure'),value=field.value;
  if(!ctx.airports?.has(destinationAirportKey)||!value||!field.checkValidity())return;
  const date=new Date(value+':00Z');if(!Number.isFinite(date.getTime()))return;
  const departureUtc=date.toISOString().replace('.000Z','Z');
  const version=++storagePlanVersion;
  const feedback=$('fleet-storage-planning-feedback'),button=$('fleet-storage-quote');
  $('fleet-storage-quote-result').replaceChildren();button.disabled=true;feedback.textContent='Calculating server estimate…';
  try{
   const q=await ctx.client.storageCostPreview({airlineId:ctx.airlineId,aircraftInventoryId:ctx.aircraftInventoryId,purpose:ctx.purpose,destinationAirportKey,departureUtc});
   if(!storagePlanIsCurrent(ctx,version))return;
   if(q?.status!=='storage_cost_preview_verified'||q.airlineId!==ctx.airlineId||q.aircraftId!==ctx.aircraftInventoryId||q.purpose!==ctx.purpose||q.destinationAirportKey!==destinationAirportKey||Date.parse(q.departureUtc)!==Date.parse(departureUtc)||q.readOnly!==true||q.actionsReleased!==false||q.bookable!==false){
    feedback.textContent='Relocation estimate unavailable: '+String(q?.status||'Unverified').replaceAll('_',' ');return;
   }
   const entries=[['Distance',fmtAircraftNumber(q.distanceKm,' km')],['Duration',fmtAircraftNumber(q.durationMinutes,' min')],['Estimated arrival (UTC)',q.arrivalUtc],['Fuel cost',usd(q.fuelUsd)],['Airport fees',usd(q.airportFeesUsd)],['Relocation estimate',usd(q.relocationUsd)]];
   if(ctx.purpose==='storage_inbound')entries.push(['Monthly storage fee',usd(q.monthlyStorageUsd)]);
   else entries.push(['Storage payments due by departure',usd(q.billingAtDeparture?.arrearsUsd)]);
   for(const [label,value] of entries){
    const row=doc.createElement('div');row.className='fleet-detail-row';
    const name=doc.createElement('span'),dataValue=doc.createElement('strong');name.textContent=label;dataValue.textContent=String(value??'Not available');row.append(name,dataValue);$('fleet-storage-quote-result').append(row);
   }
   const amount=Number(q.relocationUsd);
   const eligible=q.bookingEligible===true&&Number.isFinite(amount)&&amount>0&&typeof ctx.client.confirmStorageBooking==='function';
   ctx.verifiedQuote=eligible?Object.freeze({destinationAirportKey,departureUtc,expectedCostUsd:amount.toFixed(2)}):null;
   $('fleet-storage-book').disabled=!eligible;
   feedback.textContent=eligible?'Review the estimate and confirm to reserve both flight slots and protect relocation funds. Crew and monthly storage are excluded.':'Booking unavailable: '+String(q.bookingReadiness||'operational clearance not verified').replaceAll('_',' ')+'. Estimated relocation cost excludes crew and monthly storage.';
  }catch{if(storagePlanIsCurrent(ctx,version))feedback.textContent='Storage cost information is temporarily unavailable.';}
  finally{if(storagePlanIsCurrent(ctx,version))button.disabled=false;}
 }
 async function confirmStorageRelocation(){
  const ctx=storagePlanContext,q=ctx?.verifiedQuote;
  if(!ctx||!q||storageMutationBusy||!storagePlanIsCurrent(ctx,storagePlanVersion)||$('fleet-storage-book').disabled)return;
  if(q.destinationAirportKey!==$('fleet-storage-destination').value||q.departureUtc!==$('fleet-storage-departure').value+':00Z')return;
  const key=JSON.stringify([ctx.airlineId,ctx.aircraftInventoryId,ctx.purpose,q.destinationAirportKey,q.departureUtc,q.expectedCostUsd]);
  const requestId=storageBookingKeys.get(key)||globalThis.crypto?.randomUUID?.();
  if(!requestId)return;
  storageBookingKeys.set(key,requestId);
  const button=$('fleet-storage-book'),feedback=$('fleet-storage-planning-feedback');
  storageMutationBusy=true;button.disabled=true;feedback.textContent='Confirming relocation reservation…';
  try{
   const result=await ctx.client.confirmStorageBooking({airlineId:ctx.airlineId,aircraftInventoryId:ctx.aircraftInventoryId,purpose:ctx.purpose,...q,requestId});
   if(result?.airlineId!==ctx.airlineId||result.aircraftId!==ctx.aircraftInventoryId||typeof result.booked!=='boolean')throw Error('Unverified booking result');
   if(result.booked===true){
    storageBookingKeys.delete(key);
    if(data.airline?.id===ctx.airlineId&&selectedFleetAircraftId===ctx.aircraftInventoryId&&data.fleetClient===ctx.client){
     closeStoragePlanning();
     $('fleet-storage-booking-feedback').textContent='Relocation reservation confirmed. Awaiting verified flight execution.';
     await loadRealFleetMarket();
    }
   }else if(storagePlanContext===ctx){
    ctx.verifiedQuote=null;
    feedback.textContent='Booking not confirmed: '+String(result.status||'Unavailable').replaceAll('_',' ');
   }
  }catch{
   if(storagePlanContext===ctx){feedback.textContent='Booking result unavailable. Retry the same confirmation to check the original request.';button.disabled=false;}
  }finally{storageMutationBusy=false;}
 }
 function openStoragePlanning(){
  const aircraft=marketSnapshot?.fleet?.find(x=>x.id===selectedFleetAircraftId),client=data.fleetClient;
  if(!storagePreviewAvailable||!data.connected||!data.airline?.id||aircraft?.ownershipType!=='owned'||!['in_service','stored'].includes(aircraft.fleetStatus)||typeof client?.storageDestinations!=='function'||typeof client?.storageCostPreview!=='function')return;
  const dialog=$('fleet-storage-dialog');if(!dialog||dialog.open)return;
  const purpose=aircraft.fleetStatus==='stored'?'storage_reactivation':'storage_inbound';
  storagePlanContext={airlineId:data.airline.id,aircraftInventoryId:aircraft.id,purpose,client,airports:new Set()};
  $('fleet-storage-dialog-title').textContent=purpose==='storage_inbound'?'Store aircraft':'Reactivate aircraft';
  $('fleet-storage-search').value='';$('fleet-storage-departure').value='';$('fleet-storage-planning-origin').textContent='';
  dialog.showModal();void searchStorageDestinations();
 }

 function renderAircraftStorage(aircraft){
  const version=++storageReadVersion;
  storagePreviewAvailable=false;
  if(storagePlanContext&&(storagePlanContext.aircraftInventoryId!==aircraft?.id||storagePlanContext.airlineId!==data.airline?.id||storagePlanContext.client!==data.fleetClient||!data.connected))closeStoragePlanning();

  const host=$('fleet-storage-panel');
  if(!host)return;
  const airlineId=data.airline?.id;
  const client=data.fleetClient;
  const paint=(overview,planning=null)=>{
   const p=aircraftStoragePanelState(aircraft,airlineId,overview);
   host.hidden=!p.visible;
   const footer=$('fleet-profile-actions');if(footer)footer.hidden=!aircraft||isReturnedAircraft(aircraft);
   for(const [id,owner] of [['fleet-sell-aircraft','owned'],['fleet-scrap-aircraft','owned'],['fleet-end-lease','leased']]){const button=$(id);if(button){button.disabled=true;button.title=aircraft?.ownershipType!==owner?'Not available for this ownership type.':'Transaction service not released.';}}
   const planningReady=planning?.status==='storage_destinations_verified'&&planning.airlineId===airlineId&&planning.aircraftId===aircraft?.id&&planning.purpose===(aircraft?.fleetStatus==='stored'?'storage_reactivation':'storage_inbound')&&planning.readOnly===true&&planning.actionsReleased===false&&Array.isArray(planning.airports);
   storagePreviewAvailable=!!(planningReady&&p.verified&&!overview?.pendingRequest&&(aircraft?.fleetStatus==='in_service'||aircraft?.fleetStatus==='stored'&&overview?.session)&&typeof client?.storageDestinations==='function'&&typeof client?.storageCostPreview==='function');
   const availability=$('fleet-action-availability');
   if(availability)availability.textContent=aircraft?.ownershipType==='leased'?'Leased aircraft cannot be sold, scrapped or stored through the owner-only storage service. Lease termination is not released.':overview?.pendingRequest?'A relocation is already pending.':storagePreviewAvailable?(typeof client?.confirmStorageBooking==='function'?'Storage or reactivation available. Final booking requires server approval.':'Local preview: you can inspect a storage quote; final booking is available only in the operational game.'):planning?.status==='active_routes_require_closure'?'Cancel all active routes assigned to this aircraft before storing, selling, scrapping or removing it from service.':planning?'Aircraft actions unavailable: '+String(planning.status||'availability unverified').replaceAll('_',' '):p.verified?'Checking aircraft availability…':'Aircraft availability could not be verified.';
   const close=$('fleet-storage-close');if(close)close.onclick=closeStoragePlanning;
   const dialog=$('fleet-storage-dialog');if(dialog)dialog.onclose=()=>{++storagePlanVersion;storagePlanContext=null;};
   const search=$('fleet-storage-search-button');if(search)search.onclick=()=>void searchStorageDestinations();
   const quote=$('fleet-storage-quote');if(quote)quote.onclick=()=>void quoteStorageRelocation();
   const book=$('fleet-storage-book');if(book)book.onclick=()=>void confirmStorageRelocation();
   for(const id of ['fleet-storage-destination','fleet-storage-departure']){
    const input=$(id);if(input)input.onchange=()=>{++storagePlanVersion;resetStorageQuote();};
   }

   for(const [id,value] of Object.entries({
    'fleet-storage-state':p.status,'fleet-storage-airport':p.airport,
    'fleet-storage-started':p.started,'fleet-storage-monthly':p.monthly,
    'fleet-storage-arrears':p.arrears,'fleet-storage-due':p.nextDue,
    'fleet-storage-flight':p.flight,
    'fleet-storage-release-note':p.verified?'Verified storage information. Booking requires an approved flight quote.':'Storage details are not connected.',
    'fleet-storage-history':p.history.length?p.history.join(' | '):p.verified?'No completed storage sessions recorded.':'Storage history unavailable.'
   }))if($(id))$(id).textContent=value;
   const store=$('fleet-store-aircraft'),reactivate=$('fleet-reactivate-aircraft');
   if(store){store.disabled=p.storeDisabled||!storagePreviewAvailable;store.onclick=store.disabled?null:openStoragePlanning;store.title=store.disabled?'Storage requires an eligible owned aircraft and verified operational availability.':'Choose storage airport and confirm relocation.';}
   if(reactivate){reactivate.disabled=p.reactivateDisabled||!storagePreviewAvailable;reactivate.onclick=reactivate.disabled?null:openStoragePlanning;reactivate.title=reactivate.disabled?'Reactivation requires an eligible stored aircraft.':'Choose destination and confirm reactivation.';}
  };
  paint(null);
  if(!data.connected||!airlineId||aircraft?.ownershipType!=='owned'||typeof client?.storageOverview!=='function')return;
  void Promise.resolve().then(()=>client.storageOverview(airlineId,aircraft.id)).then(async result=>{
   const current=()=>version===storageReadVersion&&selectedFleetAircraftId===aircraft.id&&data.airline?.id===airlineId&&data.fleetClient===client&&data.connected;
   if(!current())return;
   paint(result);
   const p=aircraftStoragePanelState(aircraft,airlineId,result);
   if(!p.verified||result.pendingRequest||p.storeDisabled&&p.reactivateDisabled||typeof client.storageDestinations!=='function')return;
   const purpose=aircraft.fleetStatus==='stored'?'storage_reactivation':'storage_inbound';
   let planning;
   try{planning=await client.storageDestinations({airlineId,aircraftInventoryId:aircraft.id,purpose,search:''});}
   catch{planning={status:'availability_unverified'};}
   if(current())paint(result,planning);
  }).catch(()=>{/* Leave explicit unavailable state; do not erase the fleet. */});
 }
 function renderAircraftDetail(){
  const aircraft=marketSnapshot?.fleet?.find(x=>x.id===selectedFleetAircraftId);
  const detail=$('fleet-detail-name');
  if(!detail)return;
  const returned=isReturnedAircraft(aircraft);
  for(const id of ['fleet-next-flights','fleet-maintenance-preview','fleet-operational-reliability'])if($(id))$(id).hidden=returned;
  if(returned){aircraftConfigurationDialog?.close();closeStoragePlanning();}
  const fuelReference=aircraft?estimateFivePhaseFuel({
   distanceKm:1000,cruiseSpeedKmh:aircraft.cruiseSpeedKmh,
   cruiseFuelKgPerHour:aircraft.cruiseFuelKgPerHour,
   emptyFuelKgPer100Km:aircraft.emptyFuelKgPer100Km,
   halfFuelKgPer100Km:aircraft.halfFuelKgPer100Km,
   fullFuelKgPer100Km:aircraft.fullFuelKgPer100Km,
   fuelTankCapacityKg:aircraft.fuelTankCapacityKg,aircraftMtowKg:aircraft.mtowKg,payloadFraction:.5
  }):null;
  const ids={
   'fleet-detail-name':aircraft?aircraftDisplayName(aircraft.manufacturer,aircraft.model):'Aircraft not available',
   'fleet-detail-subtitle':aircraft?
    String(aircraft.registration||'—')+(aircraft.nickname?' ('+aircraft.nickname+')':'')+(returned?' · Returned to lessor — historical record':''):
    'Return to your fleet and choose an aircraft.',
   'fleet-detail-family':aircraft?.family||'Not recorded',
   'fleet-detail-registration':aircraft?.registration||'—',
   'fleet-detail-ownership':aircraft?prettyFleetText(aircraft.ownershipType):'—',
   'fleet-detail-seats':aircraft?fleetSeatLabel(aircraft).replace(/ ref\.$/,''):'—',
   'fleet-detail-configuration':aircraft?fleetConfigurationLabel(aircraft):'—',
   'fleet-detail-cabin-condition':aircraft?.cabinConditionPct!=null&&Number.isFinite(Number(aircraft.cabinConditionPct))?Number(aircraft.cabinConditionPct).toFixed(2)+'%':'Not available',
   'fleet-detail-cargo':aircraft?fleetCargoLabel(aircraft):'—',
   'fleet-detail-location':aircraft?fleetLocationLabel(aircraft):'—',

   'fleet-detail-fleet-added':fmtAircraftDate(aircraft?.fleetAddedAt),
   'fleet-detail-engine':compactAircraftEngineLabel(aircraft?.engineOption),
   'fleet-detail-production-years':aircraft?.modelProductionStartYear?
    String(aircraft.modelProductionStartYear)+'–'+(aircraft.modelProductionEndYear||'present'):'Not recorded',
   'fleet-detail-crew':fmtAircraftNumber(aircraft?.referenceCrewRequired),
   'fleet-detail-cruise-speed':fmtAircraftNumber(aircraft?.cruiseSpeedKmh,' km/h'),
   'fleet-detail-fuel-burn':fuelReference?.status==='PLANNING_ESTIMATE'?
    fmtAircraftNumber(fuelReference.estimatedCruiseKgPerHour,' kg/h (estimate)'):'Not available',
   'fleet-detail-fuel-tank':fmtAircraftNumber(aircraft?.fuelTankCapacityKg,' kg'),
   'fleet-detail-fuel-evidence':aircraft?.fuelRateStatus==='DERIVED_PEER_AIRCRAFT_GAME_ESTIMATE'?
    'Estimated from '+String(aircraft.fuelPeerModel||'comparable model')+' ('+
    String(aircraft.fuelConfidenceClass||'unverified')+')':
    aircraft?.fuelRateStatus==='EXISTING_PROVISIONAL_DISTANCE_RATE'?
     'Existing provisional aircraft model estimate':
     'Not available',
   'fleet-detail-fuel-type':aircraft?.fuelFamily==='TURBINE_KEROSENE_ASSUMED'?
    'Turbine/kerosene':
    'Fuel data unavailable',
   'fleet-detail-range':fmtAircraftNumber(aircraft?.rangeKm,' km'),
   'fleet-detail-mtow':fmtAircraftNumber(aircraft?.mtowKg,' kg'),
   'fleet-detail-mlw':fmtAircraftNumber(aircraft?.mlwKg,' kg'),
   'fleet-detail-wingspan':fmtAircraftNumber(aircraft?.wingspanM,' m'),
   'fleet-detail-length':fmtAircraftNumber(aircraft?.lengthM,' m'),
   'fleet-detail-height':fmtAircraftNumber(aircraft?.heightM,' m'),
   'fleet-detail-takeoff-runway':fmtAircraftNumber(aircraft?.takeoffRunwayM,' m'),
   'fleet-detail-landing-runway':fmtAircraftNumber(aircraft?.landingRunwayM,' m'),
   'fleet-detail-acquisition-type':aircraft?.acquisitionType?prettyFleetText(aircraft.acquisitionType):'Not recorded',
   'fleet-detail-acquisition-date':fmtAircraftDate(aircraft?.acquisitionDate),
   'fleet-detail-upfront':aircraft?.paidUpfrontUsd===null||aircraft?.paidUpfrontUsd===undefined?'Not recorded':usd(aircraft.paidUpfrontUsd),
   'fleet-detail-monthly-lease':aircraft?.recurringMonthlyUsd===null||aircraft?.recurringMonthlyUsd===undefined?'Not recorded':usd(aircraft.recurringMonthlyUsd),
   'fleet-detail-contract-months':fmtAircraftNumber(aircraft?.contractMonths,' months'),
   'fleet-detail-market-value':'Not available — no verified tail valuation',
   'fleet-detail-operating-cost':'Loading verified operating costs…'
  };
  for(const [id,value] of Object.entries(ids))if($(id))$(id).textContent=value;
  const transfer=$('fleet-detail-acquisition-transfer');
  if(transfer){transfer.textContent=acquisitionTransferSummary(aircraft);transfer.hidden=!transfer.textContent;}
  renderHybridTransfer(aircraft);
  const input=$('fleet-detail-nickname'),save=$('fleet-detail-save');
  if(input){input.value=aircraft?.nickname||'';input.disabled=!aircraft||returned;}
  if(save)save.disabled=!aircraft||returned||typeof data.fleetClient?.updateNickname!=='function';
  const change=$('fleet-configuration-change');
  if(change)change.disabled=!aircraft||returned||!data.fleetClient?.cabinOverview;
  const viewCabin=$('fleet-view-cabin');
  if(viewCabin)viewCabin.disabled=!aircraft||aircraft.useType==='cargo'||!data.fleetClient?.cabinOverview;
  const currentMaintenance=maintenanceLast?.aircraftInventoryId===aircraft?.id?
   maintenanceLast?.checks?.[0]:null;
  updateAirframeDetails(currentMaintenance);
  renderAircraftStorage(aircraft);
  if(aircraftPhotoId!==aircraft?.id)void refreshAircraftPhoto(aircraft);
 }
 /** Owner-verified cabin references are read fresh when a profile opens.
  * Viewer never exposes editing controls or makes a market transaction. */
 async function openReadonlyCabin(kind,record){
  if(!record||record.useType==='cargo')return;
  const airlineId=data.airline?.id,client=data.fleetClient;
  if(!data.connected||!airlineId||typeof client?.cabinOverview!=='function')return;
  const label=aircraftDisplayName(record.manufacturer,record.model);
  let response;
  try{response=await client.cabinOverview(airlineId);}
  catch{
   cabinViewer.show({title:label,useType:record.useType,cabin:null});
   return;
  }
  if(data.airline?.id!==airlineId||response?.airlineId!==airlineId||
    !Array.isArray(response.seatTypes)||!Array.isArray(response.geometries))return;
  const standard=response.standards?.find(x=>x.configurationId===record.configurationId);
  const geometry=response.geometries.find(x=>x.configurationId===record.configurationId)||null;
  let cabin=null,referenceUnits=standard?.referenceUnits??record.referenceSeats;
  let origin='model_default',details=[];
  if(kind==='new'){
   if(standard?.factoryEconomy!==null&&standard?.factoryEconomy!==undefined)
    cabin={economy:standard.factoryEconomy,premium:standard.factoryPremium,
     business:standard.factoryBusiness,first:standard.factoryFirst,
     economyType:standard.factoryEconomyType,
     premiumType:standard.factoryPremiumType,
     businessType:standard.factoryBusinessType,
     firstType:standard.factoryFirstType,
     extraLegroomCm:standard.factoryExtraLegroomCm};
   else if(standard)cabin={economy:standard.economy,premium:0,business:0,first:0};
   details=[['Manufacturer',record.manufacturer],['Model',record.model],
    ['Configuration',record.configuration],['Availability','Factory preview only']];
  }else if(kind==='used'){
   cabin=record.cabinSnapshot??null;
   origin=record.cabinOrigin??'unknown';
   // A missing saved used-airframe snapshot is UNKNOWN, never a made-up default.
   details=[['Seller',String(record.sellerName||'Game market')+' (game listing)'],
    ['Manufacture year',record.manufactureYear],['Condition',record.conditionPct+'%'],
    ['Acquisition',record.offeringType==='lease'?'Leasing offer':'Purchase auction'],
    ['Current bid / starting price',usd(record.highestBidUsd||record.openingBidUsd)]];
  }else if(kind==='owned'){
   const airframe=response.aircraft?.find(x=>x.aircraftInventoryId===record.id);
   if(airframe&&airframe.installedEconomy!==null&&airframe.installedEconomy!==undefined){
    cabin={economy:airframe.installedEconomy,premium:airframe.installedPremium,
     business:airframe.installedBusiness,first:airframe.installedFirst,
     economyType:airframe.installedEconomyType,premiumType:airframe.installedPremiumType,
     businessType:airframe.installedBusinessType,firstType:airframe.installedFirstType,
     extraLegroomCm:airframe.installedExtraLegroomCm};
    referenceUnits=airframe.referenceUnits;
    origin=airframe.installedSource||'unknown';
   }
   details=[['Registration',record.registration],['Ownership',record.ownershipType],
    ['Model configuration',record.configuration]];
  }
  cabinViewer.show({title:label+(kind==='owned'?' · '+record.registration:''),
   useType:record.useType,cabin,referenceUnits,geometry,
   origin,seatTypes:response.seatTypes,details});
 }

 function marketIsOpen(){
  return usedMarketSnapshot?.marketOpen===true;
 }
 function privateFactoryPurchaseAvailable(){
  return ['localhost','127.0.0.1'].includes(globalThis.location?.hostname)&&
   (typeof marketSnapshot?.generalAcquisitionAvailable==='boolean'?marketSnapshot.generalAcquisitionAvailable===true&&marketSnapshot.airlineId===data.airline?.id:data.airline?.id==='9c5c6aff-588f-4d25-abe5-dd91efc2e0d1')&&
   typeof data.fleetClient?.acquireAutomatic==='function';
 }
 let leaseAvailabilityAirline=null,leaseAvailabilityPending=false;
 function privateFactoryLeaseAvailable(){
  return privateFactoryPurchaseAvailable()&&leaseAvailabilityAirline===data.airline?.id&&typeof data.fleetClient?.acquireLease==='function';
 }
 async function refreshPrivateFactoryLeaseAvailability(){
  const airlineId=data.airline?.id, client=data.fleetClient;
  if(!privateFactoryPurchaseAvailable()||typeof client?.leaseAvailability!=='function'||leaseAvailabilityPending)return;
  leaseAvailabilityPending=true;
  leaseAvailabilityAirline=null;
  try{if(await client.leaseAvailability(airlineId)&&data.airline?.id===airlineId&&data.fleetClient===client)leaseAvailabilityAirline=airlineId;}
  finally{leaseAvailabilityPending=false;if(newAircraftChoice.payment==='lease')updateNewOrderAvailability();}
 }
 const newAircraftChoice={maker:'',family:'',model:'',configuration:'',payment:'cash'};
 const isReleasedFactoryOffer=offer=>offer?.offerStatus==='published'&&
  offer.transactionType==='purchase'&&offer.configurationReviewStatus==='verified';
 function fillMarketSelect(id,options,chosen,placeholder,label=x=>x){
  const select=$(id);
  if(!select)return '';
  const values=[...new Set(options.filter(x=>typeof x==='string'&&x.trim()))].sort((a,b)=>a.localeCompare(b));
  select.replaceChildren(new Option(placeholder,''));
  for(const value of values)select.append(new Option(label(value),value));
  const current=values.includes(chosen)?chosen:'';
  select.value=current;select.disabled=!values.length;
  return current;
 }
 function currentFactoryOffer(){
  const offers=Array.isArray(marketSnapshot?.offers)?marketSnapshot.offers:[];
  if(!newAircraftChoice.maker||!newAircraftChoice.family||
    !newAircraftChoice.model||!newAircraftChoice.configuration)return null;
  const available=offers.filter(o=>
   o.manufacturer===newAircraftChoice.maker&&o.family===newAircraftChoice.family&&
   o.model===newAircraftChoice.model&&o.configuration===newAircraftChoice.configuration);
  const payment=newAircraftChoice.payment==='lease'?'lease':'purchase';
  return available.find(o=>o.transactionType===payment&&isReleasedFactoryOffer(o))||
   available.find(o=>o.transactionType===payment)||null;
 }
 function renderFactorySelectors(){
  const offers=Array.isArray(marketSnapshot?.offers)?marketSnapshot.offers:[];
  const maker=newAircraftChoice.maker=fillMarketSelect('new-maker',
   offers.map(o=>o.manufacturer),newAircraftChoice.maker,'Choose manufacturer');
  const families=offers.filter(o=>o.manufacturer===maker);
  const family=newAircraftChoice.family=fillMarketSelect('new-family',
   families.map(o=>o.family),newAircraftChoice.family,'Choose family');
  const models=families.filter(o=>o.family===family);
  const model=newAircraftChoice.model=fillMarketSelect('new-model',
   models.map(o=>o.model),newAircraftChoice.model,'Choose model');
  const configs=models.filter(o=>o.model===model);
  newAircraftChoice.configuration=fillMarketSelect('new-configuration',
   configs.map(o=>o.configuration),newAircraftChoice.configuration,'Choose configuration',code=>factoryConfigurationLabel(code,configs.find(o=>o.configuration===code)?.useType));
  const cargoOnly=configs.length>0 ? configs.every(o=>o.useType==='cargo') ? new Set(configs.map(o=>o.configuration)).size===1 : false : false; if(cargoOnly){newAircraftChoice.configuration=configs[0].configuration;const field=document.getElementById('new-configuration');if(field){field.value=newAircraftChoice.configuration;field.disabled=true;}} const payment=$('new-payment');
  if(payment)payment.value=newAircraftChoice.payment;
 }
 function renderFactoryLeaseBudget(offer){
  const section=$('factory-lease-budget'),details=$('factory-lease-budget-details');
  if(!section||!details)return;
  section.hidden=newAircraftChoice.payment!=='lease';
  details.replaceChildren();
  if(section.hidden)return;
  const quantity=Number($('factory-lease-quantity')?.value);
  const budget=factoryLeaseBudget(offer,marketSnapshot?.cashUsd,quantity);
  if(!budget){details.textContent='Select a lease offer and enter a whole quantity from 1 to 10. Verified cash and lease terms are required.';return;}
  const money=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2}).format(n);
  const rows=[
   ['Contract term',budget.months+' months per aircraft'],
   ['Upfront amount (all aircraft)',money(budget.upfrontUsd)],
   ['Monthly rent (all aircraft)',money(budget.monthlyUsd)],
   ['Upfront + first monthly rent',money(budget.firstMonthUsd)],
   ['Cash remaining after upfront',money(budget.cashAfterOrderUsd)],
   ['Cash remaining after first rent',money(budget.cashAfterFirstRentUsd)],
   ['Rent over full term',money(budget.totalRentUsd)],
   ['Total contractual cost',money(budget.upfrontUsd+budget.totalRentUsd)]
  ];
  for(const [label,value] of rows){
   const row=doc.createElement('div');row.className='detail-row';
   const name=doc.createElement('span');name.textContent=label;
   const amount=doc.createElement('strong');amount.textContent=value;row.append(name,amount);details.append(row);
  }
  const note=doc.createElement('p');note.className='hint';
  const leaseHint=section.querySelector('p.hint');
  if(leaseHint)leaseHint.textContent=privateFactoryLeaseAvailable()?(marketSnapshot?.generalAcquisitionAvailable===true?'Confirm to place a lease order.':'Private one-aircraft test. Confirm to place an actual game order.'):'Planning only. No reservation, order or payment is created.';
  note.textContent=(budget.affordableFirstMonth?'Current cash covers the shown upfront amount and first rent.':'Current cash does not cover the shown upfront amount plus first rent.')+
   ' Monthly rent starts at verified delivery under the proposed contract. The upfront payment is non-refundable on normal expiry.'+(privateFactoryLeaseAvailable()?' Confirming creates a real game order.':' Preview only; no order or payment is made.');
  details.append(note);
 }
 let factoryOrderBusy=false;
 function cashOrderQuantity(){const n=Number($('new-cash-quantity')?.value);return Number.isInteger(n)&&n>=1&&n<=10?n:null;}
 let creditAvailabilityAirline=null,creditAvailabilityPending=false;
 async function refreshPrivateFactoryCreditAvailability(){
  const airlineId=data.airline?.id,client=data.fleetClient;
  if(!privateFactoryPurchaseAvailable()||typeof client?.creditAvailability!=='function'||creditAvailabilityPending)return;
  creditAvailabilityPending=true;creditAvailabilityAirline=null;
  try{if(await client.creditAvailability(airlineId)&&data.airline?.id===airlineId&&data.fleetClient===client)creditAvailabilityAirline=airlineId;}
  finally{creditAvailabilityPending=false;updateNewOrderAvailability();}
 }
 function privateFactoryCreditAvailable(){
  return privateFactoryPurchaseAvailable()&&(marketSnapshot?.creditAvailable===true||creditAvailabilityAirline===data.airline?.id)&&typeof data.fleetClient?.acquireCredit==='function';
 }
 function factoryOrderAllowed(offer){
  if(factoryOrderBusy||!offer||cabinConfigurationManager?.getFactoryPlan()?.standard===false)return false;
  if(newAircraftChoice.payment==='lease'){
   const budget=factoryLeaseBudget(offer,marketSnapshot?.cashUsd,Number($('factory-lease-quantity')?.value));
   return privateFactoryLeaseAvailable()&&offer.offerStatus==='draft'&&offer.configurationReviewStatus==='verified'&&budget?.quantity===1&&budget.affordableUpfront;
  }
  if(newAircraftChoice.payment==='credit'){
   const quote=factoryCreditQuote(offer,marketSnapshot?.cashUsd,Number($('new-credit-term')?.value));
   return privateFactoryCreditAvailable()&&isReleasedFactoryOffer(offer)&&quote?.affordableUpfront===true;
  }
  const quantity=cashOrderQuantity(),bulkAvailable=typeof data.fleetClient?.acquireBulk==='function';
  return quantity!==null&&(quantity===1||bulkAvailable)&&marketSnapshot?.cashUsd!=null&&Number(marketSnapshot.cashUsd)>=Number(offer.upfrontPriceUsd)*quantity&&privateFactoryPurchaseAvailable()&&newAircraftChoice.payment==='cash'&&isReleasedFactoryOffer(offer);
 }
 function updateNewOrderAvailability(){
  const offers=Array.isArray(marketSnapshot?.offers)?marketSnapshot.offers:[];
  const approved=offers.filter(isReleasedFactoryOffer);
  const offer=currentFactoryOffer();
  cabinConfigurationManager?.setFactoryAircraft(offer);
  const payment=newAircraftChoice.payment;
  const quantityField=$('new-cash-quantity');
  const quantity=cashOrderQuantity();
  const creditLabel=$('new-credit-term-label'),creditTerm=$('new-credit-term');
  if(creditLabel)creditLabel.hidden=payment!=='credit';
  if(creditTerm)creditTerm.disabled=payment!=='credit';
  const bulkAvailable=privateFactoryPurchaseAvailable()&&typeof data.fleetClient?.acquireBulk==='function';
  if(quantityField)quantityField.disabled=!bulkAvailable||payment!=='cash'||factoryOrderBusy;
  const leaseQuantity=$('factory-lease-quantity');
  if(leaseQuantity){leaseQuantity.max=privateFactoryLeaseAvailable()?'1':'10';leaseQuantity.disabled=privateFactoryLeaseAvailable()||factoryOrderBusy;if(privateFactoryLeaseAvailable())leaseQuantity.value='1';}
  const enabled=factoryOrderAllowed(offer);
  const leaseOption=$('new-payment')?.querySelector('option[value="lease"]');
  if(leaseOption)leaseOption.textContent='Lease';
  const creditOption=$('new-payment')?.querySelector('option[value="credit"]');
  if(creditOption)creditOption.textContent='Buy on credit';
  const select=$('market-offer-select'),buy=$('market-acquire'),quote=$('new-aircraft-quote');
  if(select)select.value=offer?.offerId||'';
  if(buy){buy.disabled=!enabled;buy.textContent=payment==='lease'?(privateFactoryLeaseAvailable()?'Confirm lease order':leaseAvailabilityPending?'Checking lease access…':'Lease order not available'):payment==='credit'?(privateFactoryCreditAvailable()?'Confirm credit order':'Credit order not available'):'Confirm cash order';}
  renderFactoryLeaseBudget(offer);
  const viewCabin=$('new-aircraft-view-cabin');
  if(viewCabin){viewCabin.disabled=!offer||offer.useType==='cargo'||!data.fleetClient?.cabinOverview;
   viewCabin.hidden=!!offer&&offer.useType==='cargo';}

  if(quote){
   quote.replaceChildren();
   const add=(parent,tag,text,cls)=>{
    const el=doc.createElement(tag);
    if(cls)el.className=cls;
    if(text!=null)el.textContent=text;
    parent.append(el);
    return el;
   };
   const group=(title,rows)=>{
    const panel=add(quote,'section',null,'aircraft-offer-panel');
    add(panel,'h4',title);
    const grid=add(panel,'div',null,'aircraft-offer-grid');
    for(const [label,value] of rows){
     const item=add(grid,'div',null,'aircraft-offer-item');
     add(item,'span',label);
     add(item,'strong',value);
    }
   };
   if(!offer){
    add(quote,'p','Select an aircraft to view its financial conditions.');
   }else{
    const known=n=>n!=null&&n!==''&&Number.isFinite(Number(n));
    const cash=marketSnapshot?.cashUsd;
    const price=offer.upfrontPriceUsd;
    const rent=offer.recurringMonthlyUsd;
    const stock=Number(offer.stockUnits||0);
    const amount=n=>known(n)?usd(Number(n)):'Not available';
    const date=offer.estimatedDeliveryUtc?new Date(offer.estimatedDeliveryUtc):null;
    const dateLabel=date&&!Number.isNaN(date.getTime())?formatPlayerDate(date):'Not available';

    add(quote,'h3',offer.manufacturer+' '+offer.model,'aircraft-offer-title');
    add(quote,'p',factoryConfigurationLabel(offer.configuration,offer.useType)+' · Factory new','aircraft-offer-subtitle');

    const rows=[['Available company funds',amount(cash)]];
    if(payment==='cash'){
     rows.push(
      ['Purchase price',amount(price)],
      ['Required purchase funds',quantity===null?'Enter 1–10 aircraft':amount(Number(price)*quantity)],
      ['Monthly installments','None'],
      ['Ownership','Airline'],
      ['Funding shortfall',known(cash)&&known(price)?amount(Math.max(0,Number(price)*(quantity||1)-Number(cash))):'Not available']
     );
    }else if(payment==='lease'){
     rows.push(
      ['Initial payment (non-refundable)',amount(price)],
      ['Monthly lease payment',amount(rent)],
      ['Contract duration',Number.isInteger(Number(offer.contractMonths))&&Number(offer.contractMonths)>0?Number(offer.contractMonths)+' months':'Not available'],
      ['Total contractual cost',known(price)&&known(rent)&&Number.isInteger(Number(offer.contractMonths))&&Number(offer.contractMonths)>0?amount(Number(price)+Number(rent)*Number(offer.contractMonths)):'Not available'],
      ['Initial budget including first rent',known(price)&&known(rent)?amount(Number(price)+Number(rent)):'Not available'],
      ['Ownership','Lessor'],
      ['Contract status','Preview only']
     );
    }else{
     const term=Number(creditTerm?.value??60);
     const credit=FACTORY_CREDIT_TERMS.includes(term)?factoryCreditQuote(offer,cash,term):null;
     const money=cents=>cents==null?'Not available':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2}).format(cents/100);
     rows.push(
      ['Aircraft price',amount(price)],
      ['Down payment (20%)',money(credit?.downPaymentCents)],
      ['Financed amount (80%)',money(credit?.principalCents)],
      ['Fixed annual interest rate','5%'],
      ['Repayment period',term+' months'],
      ['Monthly installment',money(credit?.monthlyPaymentCents)],
      ['Final installment',money(credit?.finalPaymentCents)],
      ['Total interest',money(credit?.totalInterestCents)],
      ['Total purchase cost',money(credit?.totalCostCents)],
      ['Required company funds at order',money(credit?.downPaymentCents)],
      ['Cash after down payment',money(credit?.cashAfterOrderCents)],
      ['Funding shortfall',money(credit?.cashAfterOrderCents==null?null:Math.max(0,-credit.cashAfterOrderCents))],
      ['Ownership','Airline']
     );
    }
    group('Financial conditions',rows);
    group('Availability and delivery',[
     ['Factory availability',stock>0?stock+' in stock':'Made to order'],
     ['Indicative delivery',dateLabel],
     ['Manufacturer capacity',offer.manufacturerDailyCapacity?offer.manufacturerDailyCapacity+' aircraft/day':'Not available'],
     ['Order status',enabled?'Available': 'Preview only']
    ]);
    add(quote,'p',payment==='credit'?
     (privateFactoryCreditAvailable()?(marketSnapshot?.generalAcquisitionAvailable===true?'Delivery and repayments require verified delivery.':'Private acquisition test. Delivery and repayments remain on hold until verified release.'):'Preview only. First installment is due one month after verified delivery. No credit order, reservation or payment is created.'):
     payment==='lease'?(privateFactoryLeaseAvailable()?(marketSnapshot?.generalAcquisitionAvailable===true?'Review the lease budget before confirming.':'Private lease test available. Review the lease budget before confirming.'):'Lease terms are indicative. Review the existing lease budget below.'):
     isReleasedFactoryOffer(offer)?'Approved cash purchase offer.':'Catalog preview only; this configuration cannot be ordered yet.',
     'aircraft-offer-notice');
   }
  }
  const crewPreview=$('new-aircraft-crew-preview');
  if(crewPreview){
   crewPreview.replaceChildren();
   const heading=doc.createElement('h4');
   heading.textContent='Operational and crew requirements';
   crewPreview.append(heading);
   const grid=doc.createElement('div');
   grid.className='aircraft-offer-grid';
   const description=offer?acquisitionCrewPreview(offer):'Select an aircraft to see crew requirements.';
   for(const part of description.split(' · ').filter(x=>x!=='Game crew preview')){
    const item=doc.createElement('div');
    item.className='aircraft-offer-item';
    item.textContent=part;
    grid.append(item);
   }
   crewPreview.append(grid);
  }
  const info=$('market-state');
  if(info){
   if(!marketSnapshot)info.textContent='New-aircraft catalog unavailable until your verified airline is connected.';
   else if(!offers.length)info.textContent='No current-production aircraft offers found.';
   else info.textContent=String(new Set(offers.map(o=>o.configurationId)).size)+
    ' configurations · '+approved.length+' approved cash offers · '+
    (marketSnapshot.generalAcquisitionAvailable===true?'Market open for approved aircraft orders.':marketIsOpen()?'Market open for approved cash orders.':
     (privateFactoryPurchaseAvailable()?'Private cash purchase testing enabled. Used aircraft remain restricted. Private leasing requires separate authorization.':'Aircraft marketplace closed; all selections are preview only.'));
  }
 }
 function renderUsedMarketSelectors(){
  const all=Array.isArray(usedMarketSnapshot?.catalog)?usedMarketSnapshot.catalog:[];
  usedMarketChoice.maker=fillMarketSelect('used-maker',all.map(x=>x.manufacturer),usedMarketChoice.maker,'All manufacturers');
  const families=all.filter(x=>!usedMarketChoice.maker||x.manufacturer===usedMarketChoice.maker);
  usedMarketChoice.family=fillMarketSelect('used-family',families.map(x=>x.family),usedMarketChoice.family,'All families');
  const models=families.filter(x=>!usedMarketChoice.family||x.family===usedMarketChoice.family);
  usedMarketChoice.model=fillMarketSelect('used-model',models.map(x=>x.model),usedMarketChoice.model,'All models');
  const configs=models.filter(x=>!usedMarketChoice.model||x.model===usedMarketChoice.model);
  usedMarketChoice.configuration=fillMarketSelect('used-configuration',configs.map(x=>x.configuration),usedMarketChoice.configuration,'All configurations');
  if($('used-market-payment')){$('used-market-payment').value=usedMarketChoice.payment;const option=$('used-market-payment').querySelector('option[value="lease"]');if(option)option.textContent=usedMarketSnapshot?.leaseEnabled===true?'Leasing (auction)':'Leasing (not yet active)';}
 }
 function usedPaymentMatches(offer){
  return !!offer&&(usedMarketChoice.payment==='cash'&&offer.offeringType==='purchase'||usedMarketChoice.payment==='lease'&&offer.offeringType==='lease'&&usedMarketSnapshot?.leaseEnabled===true);
 }
 function showUsedBidPanel(offer){
  const panel=$('used-market-bid-panel');
  if(!panel)return;
  const canBid=marketIsOpen()&&!!offer&&offer.bidEligible!==false&&!offer.myHighestBid&&
   usedPaymentMatches(offer)&&
   typeof data.fleetClient?.bidUsed==='function'&&
   (offer.status==='available'||(offer.status==='bidding'&&
    Date.parse(offer.closeAfterUtc)>Date.now()));
  selectedUsedListingId=canBid?offer.listingId:null;
  panel.hidden=!canBid;
  if(!canBid)return;
  const next=Number(offer.highestBidUsd===null||offer.highestBidUsd===undefined?
    offer.openingBidUsd:Number(offer.highestBidUsd)+Number(offer.minIncrementUsd));
  if($('used-market-bid-title'))$('used-market-bid-title').textContent=
   'Bid: '+aircraftDisplayName(offer.manufacturer,offer.model);
  if($('used-market-bid-info'))$('used-market-bid-info').textContent=
   (offer.offeringType==='lease'?'Monthly lease bid. Non-refundable initial payment: '+
     usd(offer.leaseDepositUsd)+' · Lease term '+offer.leaseMonths+' months.':
     'Purchase bid. Full bid amount is reserved immediately.')+
   ' Minimum bid: '+usd(next)+'. Each valid higher bid restarts 15 minutes.'+' '+acquisitionCrewPreview(offer,{used:true});
  if($('used-market-bid-amount')){
   $('used-market-bid-amount').value=next.toFixed(2);
   $('used-market-bid-amount').min=next.toFixed(2);
  }
  if($('used-market-bid-registration'))$('used-market-bid-registration').value='';
  if($('used-market-bid-feedback'))$('used-market-bid-feedback').textContent='';
  if($('used-market-bid-confirm'))$('used-market-bid-confirm').disabled=false;
 }
 function showUsedAircraftDetail(id){
  if(typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f-]{27,28}$/iu.test(id))return;
  if(typeof goTo==='function')goTo('aircraft-market/'+id.toLowerCase());
 }
 async function loadUsedAircraftDetail(id){
  const host=$('used-aircraft-profile');
  if(!host||selectedUsedProfileId!==id)return;
  const ticket=++usedProfileFetchVersion;
  const airlineId=data.airline?.id,client=data.fleetClient;
  renderUsedAircraftProfile({doc,host,offer:null,onBack:()=>goTo?.('aircraft-market'),
   onRefresh:()=>void loadUsedAircraftDetail(id)});
  if(!data.connected||!airlineId||typeof client?.usedDetail!=='function'){
   const message=!data.connected||!airlineId?
    'Your airline data is unavailable. Refresh the game connection and try again.':
    'Individual aircraft details are not connected in this version. Update the local build and restart the preview server.';
   renderUsedAircraftProfile({doc,host,offer:null,message,
    onBack:()=>goTo?.('aircraft-market'),
    onRefresh:()=>void loadUsedAircraftDetail(id)});
   return;
  }
  try{
   const current=await client.usedDetail({airlineId,listingId:id});
   if(ticket!==usedProfileFetchVersion||selectedUsedProfileId!==id||
      data.airline?.id!==airlineId)return;
   if(current?.readOnly!==true||current.airlineId!==airlineId||
      current.offer?.listingId!==id)throw Error('INVALID_USED_DETAIL');
   renderUsedAircraftProfile({doc,host,offer:current.offer,
    marketOpen:current.marketOpen===true,serverNowUtc:current.serverNowUtc,
    onBack:()=>goTo?.('aircraft-market'),
    onRefresh:()=>void loadUsedAircraftDetail(id),
    onCabin:offer=>void openReadonlyCabin('used',offer)});
  }catch{
   if(ticket!==usedProfileFetchVersion||selectedUsedProfileId!==id)return;
   renderUsedAircraftProfile({doc,host,offer:null,
    message:'This listing is unavailable or could not be verified. Return to auctions or refresh. No aircraft data was changed.',
    onBack:()=>goTo?.('aircraft-market'),
    onRefresh:()=>void loadUsedAircraftDetail(id)});
  }
 }
 function renderUsedMarket(){
  const host=$('used-market-lots'),state=$('used-market-state');
  if(!host)return;
  host.replaceChildren();
  const result=usedMarketSnapshot;
  const entries=Array.isArray(result?.offers)?result.offers:[];
  renderUsedMarketSelectors();
  if(state)state.textContent=!data.connected?'Sign in to a verified airline to view the aircraft market.':
   !result?'Loading or unable to read used-aircraft auctions.':
   String(result.total)+' used listings match your filters · '+
   (result.marketOpen?'Bidding active. Highest bid after 15 minutes without a higher bid wins.':
    'Market closed. Listings are visible, but bids and awards are disabled.')+
   (!result.leaseEnabled?' Lease offers are browse-only until billing is operational.':'');
  if(result&&!entries.length){
   const none=doc.createElement('p');none.className='hint';
   none.textContent='No matching aircraft on this page. Try another model or category.';
   host.append(none);
  }
  for(const aircraft of entries){
   const row=doc.createElement('article');row.className='used-market-aircraft';row.setAttribute('role','listitem');
   const identity=doc.createElement('div');identity.className='used-market-aircraft-identity';
   const title=doc.createElement('strong');
   title.textContent=aircraftDisplayName(aircraft.manufacturer,aircraft.model);
   const subtitle=doc.createElement('small');subtitle.textContent='Seller: '+String(aircraft.sellerName||'Seller not recorded').replace(/\s*\(fictional\)/gi,'')+(aircraft.originAirportCode?' · '+aircraft.originAirportCode:'');
   const metrics=doc.createElement('small');metrics.className='used-aircraft-metrics';
   const metric=(value,label,tone='neutral')=>{
    const span=doc.createElement('span'),strong=doc.createElement('strong');
    strong.className='used-metric-'+tone;strong.textContent=value;span.append(strong,doc.createTextNode(label));metrics.append(span);
   };
   const valid=n=>n!==null&&n!==undefined&&n!==''&&Number.isFinite(Number(n));
   const age=new Date().getFullYear()-Number(aircraft.manufactureYear);
   metric(valid(aircraft.manufactureYear)&&age>=0?String(age):'Unknown',' years old');
   metric(valid(aircraft.conditionPct)?Number(aircraft.conditionPct).toFixed(2)+'%':'Unknown',' condition',usedAircraftMetricTone(aircraft.conditionPct,'condition'));
   metric(valid(aircraft.nextCCheckInHours)?Number(aircraft.nextCCheckInHours).toLocaleString('en-US')+' h':'Unknown',' until C-check',usedAircraftMetricTone(aircraft.nextCCheckInHours,'maintenance'));
   identity.append(title,subtitle,metrics);
   const view=doc.createElement('button');view.type='button';view.className='route-text-action';
   view.textContent='View aircraft details';view.dataset.usedProfileOpen=aircraft.listingId;
   identity.append(view);
   const price=doc.createElement('div');price.className='used-market-aircraft-price';
   const priceLabel=doc.createElement('strong');priceLabel.textContent=
    usd(aircraft.highestBidUsd||aircraft.openingBidUsd)+
    (aircraft.offeringType==='lease'?'/month':' purchase');
   const secondary=doc.createElement('small');secondary.textContent=
    (aircraft.offeringType==='lease'?'Lease '+aircraft.leaseMonths+' months · deposit '+usd(aircraft.leaseDepositUsd):
      'Cash auction · minimum rise '+usd(aircraft.minIncrementUsd))+
    ' · '+(aircraft.priceEvidence==='manufacturer_list_2018'?
      '2018 list '+usd(aircraft.referencePriceUsd):
      'New-value estimate '+usd(aircraft.provisionalNewValueUsd));
   price.append(priceLabel,secondary);
   const timer=doc.createElement('span');timer.className='used-market-auction-timer';
   const deadline=aircraft.closeAfterUtc?Date.parse(aircraft.closeAfterUtc):NaN;
   timer.textContent=aircraft.status!=='bidding'?'No bids · no expiry':
    Number.isFinite(deadline)&&deadline>Date.now()?
    'Ends '+formatPlayerDate(deadline,{includeTime:true})+
     ' · '+aircraft.bidCount+' bid(s)':
    'Bid window ended · awaiting award';
   const action=doc.createElement('button');action.className='secondary';
   action.type='button';action.dataset.usedMarketSelect=aircraft.listingId;
   const canBid=result?.marketOpen===true&&aircraft.bidEligible!==false&&typeof data.fleetClient?.bidUsed==='function'&&
    usedPaymentMatches(aircraft)&&
    !aircraft.myHighestBid&&
    (aircraft.status==='available'||(Number.isFinite(deadline)&&deadline>Date.now()));
   action.disabled=!canBid;
   action.className='route-text-action';
   action.textContent=aircraft.myHighestBid?'Your bid leads':
    canBid?'Place bid':!result?.marketOpen?'Market closed':!usedPaymentMatches(aircraft)?'Financing unavailable':aircraft.bidEligible===false?'Not ready':'Unavailable';
   if(!result?.marketOpen)action.title='Listings are visible, but bids and awards are disabled.';
   else if(aircraft.bidEligible===false&&aircraft.offeringType==='purchase')action.title='This aircraft is not yet eligible for acquisition.';
   row.append(identity,price,timer,action);
   host.append(row);
  }
  const page=$('used-market-page');
  if(page)page.textContent=result?'Page '+(usedMarketPage+1)+' of '+
   Math.max(1,Math.ceil(result.total/result.pageSize)):'Page 1';
  const previous=$('used-market-prev'),next=$('used-market-next');
  if(previous)previous.disabled=!result||usedMarketPage===0;
  if(next)next.disabled=!result||(usedMarketPage+1)*result.pageSize>=result.total;
  updateNewOrderAvailability();
 }
 async function loadUsedMarket(){
  const ticket=++usedMarketFetchVersion;
  const airlineId=data.airline?.id;
  const client=data.fleetClient;
  if(!data.connected||!airlineId||typeof client?.listUsed!=='function'){
   usedMarketSnapshot=null;renderUsedMarket();return;
  }
  try{
   const result=await client.listUsed({airlineId,page:usedMarketPage,
    filterMode:usedMarketFilter,search:usedMarketSearch,
    manufacturer:usedMarketChoice.maker,family:usedMarketChoice.family,
    model:usedMarketChoice.model,configuration:usedMarketChoice.configuration});
   if(ticket!==usedMarketFetchVersion||data.airline?.id!==airlineId)return;
   if(result?.airlineId!==airlineId||!Array.isArray(result.offers)||
     !Number.isInteger(result.total)||result.total<0||
     result.page!==usedMarketPage||typeof result.marketOpen!=='boolean'||
     !Array.isArray(result.catalog)||result.pageSize!==30)throw Error('Invalid used market response');
   usedMarketSnapshot=result;
   renderUsedMarket();
  }catch{
   if(ticket!==usedMarketFetchVersion)return;
   usedMarketSnapshot=null;renderUsedMarket();
   if($('used-market-state'))$('used-market-state').textContent=
    'Unable to load owner-verified used-market listings. No money or aircraft was changed.';
  }
 }
 function renderHybridTransfer(aircraft){
  const panel=$('fleet-transfer-plan'),t=aircraft?.acquisitionTransfer;
  if(!panel)return;
  panel.hidden=!t;
  if(panel.hidden)return;
  if(!t.planningStartsAt){$('fleet-transfer-booking-status').textContent='';$('fleet-transfer-planning-status').textContent=acquisitionTransferState(aircraft)||'';$('fleet-transfer-review').textContent='';$('fleet-transfer-controls').hidden=true;return;}
  const isEditable=aircraft.deliveryStatus==='awaiting_delivery'&&['awaiting_transfer_planning','quoted','planning_blocked'].includes(t.status)&&typeof data.fleetClient?.selectTransferDestination==='function';
  const date=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString('en-GB',{timeZone:'Europe/Berlin'} )+' (Berlin)':'Not available';
  $('fleet-transfer-planning-status').textContent=acquisitionTransferState(aircraft)+' · Available '+date(t.availableForTransferAt)+' · Automatic booking deadline '+date(t.planningDeadlineAt)+(t.confirmedAt?' · Manually confirmed':'');
  const review=t.planningReview;
  $('fleet-transfer-review').textContent=review?.status==='blocked'?transferReasonLabel(review.reason)+'. Choose another airport or retry when the restriction is resolved.':
   review?.status==='waiting_for_operating_window'?'Waiting for a permitted airport operating window. Estimated departure: '+date(review.earliestDepartureAt):
   isEditable?'Select another airport or confirm early. Otherwise the chosen destination is used automatically after 24 hours. Costs are charged on departure.':'';
  $('fleet-transfer-controls').hidden=!isEditable;
  if(transferFormOrder!==t.orderId){
   transferFormOrder=t.orderId;$('fleet-transfer-search').value='';$('fleet-transfer-feedback').textContent='';
   $('fleet-transfer-destination').replaceChildren(new Option(t.destinationAirportCode||t.destinationAirportKey,t.destinationAirportKey));
  }
  const beforeHandover=Date.now()<Date.parse(t.availableForTransferAt);
  $('fleet-transfer-confirm').textContent=t.confirmedAt?'Transfer booked':beforeHandover?'Book transfer':'Start transfer now';
  $('fleet-transfer-confirm').disabled=transferBusy||!isEditable||Boolean(t.confirmedAt);
  $('fleet-transfer-booking-status').textContent=review?.status==='blocked'?'Transfer blocked: '+transferReasonLabel(review.reason)+'. Select another destination or retry.':
   review?.earliestDepartureAt?'Planned departure: '+date(review.earliestDepartureAt)+(t.confirmedAt?' · Manually booked':' · Automatic booking'):
   isEditable?'Awaiting verified transfer plan.':'';
  $('fleet-transfer-save').disabled=transferBusy||!isEditable;
  $('fleet-transfer-find').disabled=transferBusy||!isEditable;
 }
 async function handleHybridTransfer(id){
  const aircraft=marketSnapshot?.fleet?.find(a=>a.id===selectedFleetAircraftId),t=aircraft?.acquisitionTransfer,airlineId=data.airline?.id,client=data.fleetClient;
  if(transferBusy||!t?.planningStartsAt||!airlineId||!client?.transferDestinations||aircraft.deliveryStatus!=='awaiting_delivery')return;
  const feedback=$('fleet-transfer-feedback'),select=$('fleet-transfer-destination');
  const context={airlineId,orderId:t.orderId};
  if(id==='fleet-transfer-find'&&$('fleet-transfer-search').value.trim().length<2){feedback.textContent='Enter at least two characters.';return;}
  if(id==='fleet-transfer-confirm'&&select.value!==t.destinationAirportKey){feedback.textContent='Save your new destination before confirming.';return;}
  transferBusy=true;renderHybridTransfer(aircraft);feedback.textContent='Checking transfer…';
  try{
   if(id==='fleet-transfer-find'){
    const result=await client.transferDestinations({...context,search:$('fleet-transfer-search').value.trim()});
    if(selectedFleetAircraftId!==aircraft.id||data.airline?.id!==airlineId)return;
    const matches=Array.isArray(result.airports)?result.airports:[];
    select.replaceChildren(new Option(t.destinationAirportCode||t.destinationAirportKey,t.destinationAirportKey));
    for(const a of matches)if(a.airportKey!==t.destinationAirportKey)select.append(new Option([a.code,a.name,a.country].filter(Boolean).join(' · '),a.airportKey));
    feedback.textContent=matches.length?'Choose a destination and save to check compatibility.':'No approved airports found.';
   }else{
    const destinationAirportKey=id==='fleet-transfer-save'?select.value:t.destinationAirportKey;
    const result=await (id==='fleet-transfer-save'?client.selectTransferDestination({...context,destinationAirportKey}):client.confirmTransfer({...context,destinationAirportKey}));
    if(selectedFleetAircraftId!==aircraft.id||data.airline?.id!==airlineId)return;
    feedback.textContent=result.confirmed?'Transfer booked for the earliest permitted time after handover.':
     result.status==='ready'?'Destination saved. Transfer is ready for confirmation.':
     result.status==='waiting_for_operating_window'?'Saved; waiting for a permitted airport operating window.':transferReasonLabel(result.reason||result.status)+'.';
    const snapshot=await client.list(airlineId);
    if(selectedFleetAircraftId!==aircraft.id||data.airline?.id!==airlineId||snapshot.airlineId!==airlineId||!Array.isArray(snapshot.fleet))return;
    marketSnapshot={...marketSnapshot,...snapshot};
    const updated=snapshot.fleet.find(a=>a.id===aircraft.id);
    if(updated){
     $('fleet-detail-location').textContent=fleetLocationLabel(updated);
     const summary=$('fleet-detail-acquisition-transfer');summary.textContent=acquisitionTransferSummary(updated);summary.hidden=!summary.textContent;
     renderHybridTransfer(updated);
    }
    void loadAircraftUpcomingFlights(aircraft.id,true);
     const latest=marketSnapshot?.fleet?.find(a=>a.id===aircraft.id)?.acquisitionTransfer;
    if(latest&&selectedFleetAircraftId===aircraft.id)select.value=latest.destinationAirportKey;
   }
  }catch{if(selectedFleetAircraftId===aircraft.id)feedback.textContent='Transfer request could not be verified. No transfer was confirmed by this page.';}
  finally{transferBusy=false;renderHybridTransfer(marketSnapshot?.fleet?.find(a=>a.id===selectedFleetAircraftId));}
 }
 function renderTransferNotices(snapshot){
  const panel=$('fleet-transfer-notices'),list=$('fleet-transfer-notice-list');if(!panel||!list)return;
  const notices=Array.isArray(snapshot?.transferNotices)?snapshot.transferNotices:[];
  panel.hidden=!notices.length;list.replaceChildren();
  $('fleet-transfer-notice-count').textContent='Transfer notifications ('+notices.length+')';
  for(const n of notices){
   const li=doc.createElement('li');li.textContent=acquisitionTransferNotice(n)+' ';
   const b=doc.createElement('button');b.type='button';b.className='route-text-action';b.dataset.fleetAircraftOpen=n.aircraftId;b.textContent='View aircraft';
   li.append(b);list.append(li);
  }
 }
 function renderFleetInventory(snapshot){
  renderTransferNotices(snapshot);
  const fleet=Array.isArray(snapshot?.fleet)?snapshot.fleet:[];
  const counts=fleetInventorySummary(fleet);
  if(snapshot&&$('dashboard-aircraft-count')){$('dashboard-aircraft-count').textContent=String(counts.current);$('dashboard-aircraft-note').textContent='Current fleet';}
  // A failed read is UNKNOWN, never a verified count of zero aircraft.
  if($('fleet-owned-count'))$('fleet-owned-count').textContent=snapshot?String(counts.owned):'—';
  if($('fleet-leased-count'))$('fleet-leased-count').textContent=snapshot?String(counts.leased):'—';
  if($('fleet-real-status'))$('fleet-real-status').textContent=snapshot?
   (counts.current+' current'+(counts.returned?' · '+counts.returned+' returned':'')):'Not connected';
  const choices=(id,options,value,placeholder)=>{
   const el=$(id);if(!el)return '';
   el.replaceChildren(new Option(placeholder,''));
   for(const [key,label] of options)el.append(new Option(label,key));
   el.value=options.some(([k])=>k===value)?value:'';return el.value;
  };
  const distinct=(field)=>[...new Set(fleet.map(a=>a[field]).filter(Boolean))].sort().map(v=>[v,prettyFleetText(v)]);
  fleetFilters.status=choices('fleet-filter-status',[...new Set(fleet.map(a=>acquisitionTransferState(a)||a.fleetStatus).filter(Boolean))].sort().map(v=>[v,prettyFleetText(v)]),fleetFilters.status,'All statuses');
  fleetFilters.ownership=choices('fleet-filter-ownership',distinct('ownershipType'),fleetFilters.ownership,'All ownership');
  const locations=new Map(fleet.map(a=>[fleetLocationFilterKey(a),fleetLocationLabel(a)]));
  fleetFilters.location=choices('fleet-filter-location',[...locations].sort((a,b)=>a[1].localeCompare(b[1])),fleetFilters.location,'All locations');
  fleetFilters.group=choices('fleet-filter-group',[['@ungrouped','Ungrouped'],...fleetGroups.groups.map(g=>['group:'+g,g])],fleetFilters.group,'All groups');
  choices('fleet-group-manage',fleetGroups.groups.map(g=>[g,g]),$('fleet-group-manage')?.value,'Select group');
  const page=fleetInventoryPage(fleet,fleetFilters,fleetGroups.assignments,fleetPage);fleetPage=page.page;
  if($('fleet-page-label'))$('fleet-page-label').textContent=snapshot?page.total+' aircraft · Page '+(page.page+1)+' of '+page.pages:'Fleet unavailable';
  if($('fleet-page-prev'))$('fleet-page-prev').disabled=!snapshot||page.page===0;
  if($('fleet-page-next'))$('fleet-page-next').disabled=!snapshot||page.page+1>=page.pages;
  const fleetList=$('fleet-owned-aircraft');
  if(fleetList){
   fleetList.replaceChildren();
   if(!page.total){
    const msg=doc.createElement('p');msg.className='fleet-empty';
    msg.textContent=snapshot?(fleet.length?'No aircraft match these filters.':'No owned or leased aircraft in this airline yet.'):'Verified fleet data unavailable.';
    fleetList.append(msg);
   }
   for(const aircraft of page.rows){
    const row=doc.createElement('div');row.className='fleet-inventory-row';row.setAttribute('role','row');
    const identity=doc.createElement('div');identity.className='fleet-identity';identity.setAttribute('role','cell');
    const title=doc.createElement('strong');
    title.textContent=(aircraftDisplayName(aircraft.manufacturer,aircraft.model)||'Aircraft').replace(/\s*\(formerly[^)]*\)/gi,'')+
     ' · '+String(aircraft.registration||'Registration not available')+
     (aircraft.nickname?' ('+aircraft.nickname+')':'');
    title.title=title.textContent;
    identity.append(title);
    const cell=(value,css='')=>{
     const el=doc.createElement('span');el.setAttribute('role','cell');
     if(css)el.className=css;
     el.textContent=value;return el;
    };
    const cabin=fleetCabinsById.get(aircraft.id),installed=[cabin?.installedEconomy,cabin?.installedBusiness,cabin?.installedFirst];
    const seat=cell(installed.every(n=>n!=null&&n!==''&&Number.isSafeInteger(Number(n))&&Number(n)>=0)?installed.map(Number).join('-'):fleetSeatLabel(aircraft));
    seat.dataset.fleetSeatId=String(aircraft.id||'');
    const cargo=cell(fleetCargoLabel(aircraft));
    const location=cell(fleetLocationLabel(aircraft));
    const state=cell(acquisitionTransferState(aircraft)||prettyFleetText(aircraft.fleetStatus||'Unknown'),'fleet-status-text');
    const ownership=cell(prettyFleetText(aircraft.ownershipType||'Unknown'));
    const action=doc.createElement('div');action.className='fleet-row-action';action.setAttribute('role','cell');
    row.dataset.fleetAircraftOpen=String(aircraft.id||'');
    row.classList.add('fleet-clickable-row');
    const identityLink=doc.createElement('button');identityLink.type='button';identityLink.className='fleet-identity-link';
    identityLink.dataset.fleetAircraftOpen=String(aircraft.id||'');identityLink.append(title);identity.replaceChildren(identityLink);
    const menu=doc.createElement('details');menu.className='fleet-row-menu';
    const trigger=doc.createElement('summary');trigger.textContent='…';trigger.className='secondary fleet-view-button';trigger.setAttribute('aria-label','Actions for '+title.textContent);
    const panel=doc.createElement('div');panel.className='fleet-row-menu-panel';
    const menuButton=(label,rename=false)=>{
     const button=doc.createElement('button');button.type='button';button.textContent=label;button.dataset.fleetAircraftOpen=String(aircraft.id);if(rename)button.dataset.fleetRename='1';return button;
    };
    panel.append(menuButton(isReturnedAircraft(aircraft)?'History':'View'));
    if(!isReturnedAircraft(aircraft))panel.append(menuButton('Rename',true));
    const groupMenu=doc.createElement('details'),groupTrigger=doc.createElement('summary');groupTrigger.textContent='Group';
    const select=doc.createElement('select');select.dataset.fleetGroupAircraft=String(aircraft.id);select.setAttribute('data-native-select','');select.setAttribute('aria-label','Group for '+title.textContent);
    select.append(new Option('Ungrouped',''));for(const name of fleetGroups.groups)select.append(new Option(name,name));
    select.value=fleetGroups.assignments[aircraft.id]||'';groupMenu.append(groupTrigger,select);panel.append(groupMenu);
    menu.append(trigger,panel);action.append(menu);
    menu.addEventListener('toggle',()=>{
     if(!menu.open)return;
     for(const other of doc.querySelectorAll('.fleet-row-menu[open]'))if(other!==menu)other.open=false;
     const rect=trigger.getBoundingClientRect(),width=panel.offsetWidth||160,height=panel.offsetHeight||130;
     const viewport=doc.documentElement;
     panel.style.left=Math.max(8,Math.min(rect.right-width,viewport.clientWidth-width-8))+'px';
     panel.style.top=Math.max(8,rect.bottom+height+6<=viewport.clientHeight?rect.bottom+4:rect.top-height-4)+'px';
    });
    const group=cell(fleetGroups.assignments[aircraft.id]||'Ungrouped');
    row.append(identity,seat,cargo,location,state,ownership,group,action);
    fleetList.append(row);
   }
  }
 }
 doc.addEventListener('click',event=>{if(!event.target.closest('.fleet-row-menu'))for(const menu of doc.querySelectorAll('.fleet-row-menu[open]'))menu.open=false;});
 doc.addEventListener('keydown',event=>{if(event.key==='Escape')for(const menu of doc.querySelectorAll('.fleet-row-menu[open]')){menu.open=false;menu.querySelector('summary')?.focus();}});
 doc.defaultView?.addEventListener('scroll',event=>{if(!event.target?.closest?.('.fleet-row-menu'))for(const menu of doc.querySelectorAll('.fleet-row-menu[open]'))menu.open=false;},true);
 function renderRealFleetMarket(snapshot){
  marketSnapshot=snapshot;renderSchedule();renderFleetInventory(snapshot);
  const fleet=Array.isArray(snapshot?.fleet)?snapshot.fleet:[];
  const offers=Array.isArray(snapshot?.offers)?snapshot.offers:[];
  // An optional aircraft-detail widget must never erase a successfully
  // authenticated fleet list or make the schedule appear disconnected.
  try{renderAircraftDetail();}
  catch{
   const detail=$('fleet-detail-name');
   if(detail)detail.textContent='Aircraft details are temporarily unavailable';
   console.warn('Airlinerra aircraft detail rendering unavailable');
  }
  if(selectedFleetAircraftId&&fleet.some(x=>x.id===selectedFleetAircraftId)){
   void loadMaintenancePreview(selectedFleetAircraftId);
   void loadCommissioningStatus(selectedFleetAircraftId);
   void loadGameMaintenanceJobs(selectedFleetAircraftId);
  }
  const offerList=$('market-offers'),select=$('market-offer-select');
  if(offerList)offerList.replaceChildren();
  if(select){
   select.replaceChildren(new Option('Server-selected offer',''));
   for(const offer of offers)select.append(new Option(String(offer.offerId),String(offer.offerId)));
  }
  try{renderFactorySelectors();updateNewOrderAvailability();}
  catch{console.warn('Airlinerra factory controls temporarily unavailable');}
 }
 async function loadRealFleetMarket(){
  const version=++marketFetchVersion;
  const client=data.fleetClient,airlineId=data.airline?.id;
  if(!data.connected||!airlineId||!client||typeof client.list!=='function'){
   renderRealFleetMarket(null);return;
  }
  try{
   const result=await client.list(airlineId);
   if(version!==marketFetchVersion||data.airline?.id!==airlineId)return;
   if(!result||!Array.isArray(result.fleet)||!Array.isArray(result.offers)||
     result.airlineId!==airlineId)throw Error('Invalid fleet list');
   renderRealFleetMarket(result);
   if(newAircraftChoice.payment==='credit')void refreshPrivateFactoryCreditAvailability();
   if(typeof client.cabinOverview==='function')void Promise.resolve().then(()=>client.cabinOverview(airlineId)).then(cabins=>{
    if(version!==marketFetchVersion||data.airline?.id!==airlineId||cabins?.airlineId!==airlineId||!Array.isArray(cabins.aircraft))return;
    fleetCabinsById=new Map(cabins.aircraft.map(a=>[a.aircraftInventoryId,a]));
    if(!doc.querySelector('.fleet-row-menu[open]'))renderFleetInventory(marketSnapshot);
   }).catch(()=>{});
   void loadCrewSettings();void crewHiringPanel.refresh();void staffingOverview.refresh();
   doc.dispatchEvent(new CustomEvent('airlinerra:fleet-fuel-updated',{detail:{airlineId}}));
  }catch(error){
   if(version!==marketFetchVersion)return;
   renderRealFleetMarket(null);
   doc.dispatchEvent(new CustomEvent('airlinerra:fleet-fuel-updated',{detail:{airlineId}}));
   // Expose only a safe status code; never tokens, SQL details or identities.
   const diagnostic=String(error?.message||'');
   const code=/^(?:LOCAL_AIRCRAFT_READ_HTTP_|FLEET_HTTP_)([1-5][0-9]{2})$/.exec(diagnostic)?.[1]||null;
   const status=code?'HTTP '+code:'Connection unavailable';
   if($('fleet-real-status'))$('fleet-real-status').textContent=status;
   const holder=$('fleet-owned-aircraft');
   if(holder)holder.textContent='Real company fleet could not be loaded ('+status+
    '). Your aircraft ownership has not been changed. Check the local API connection.';
   console.warn('Airlinerra fleet read',status);
  }
 }
 function renderCrewSettings(value){
  crewSettings=value;
  const s=value?.settings,mode=$('crew-recruit-mode'),reserve=$('crew-recruit-reserve'),budget=$('crew-recruit-budget'),save=$('crew-recruit-save');
  if(s&&mode&&reserve&&budget){mode.value=s.mode;reserve.value=String(s.reservePercent||10);budget.value=String(s.monthlyBudgetUsd);}
  if(mode)mode.disabled=!s;if(reserve)reserve.disabled=!s||mode?.value!=='automatic_reserves';
  if(budget)budget.disabled=!s;if(save)save.disabled=!s||crewBusy;
  const alert=$('crew-fleet-alert');
  if(alert)alert.textContent=value?(value.pendingNoticeCount?value.pendingNoticeCount+' aircraft require a crew planning review. Open Crew recruitment settings.':'No pending aircraft crew planning notices.'):'Crew recruitment notices unavailable.';
  const host=$('crew-recruit-notices');
  if(host){
   host.replaceChildren();
   for(const n of value?.notices||[]){
    const row=doc.createElement('section'),title=doc.createElement('strong'),info=doc.createElement('p'),ack=doc.createElement('button');
    title.textContent='Crew planning: '+[n.manufacturer,n.model,n.registration].filter(Boolean).join(' ');
    info.className='hint';info.textContent='Aircraft added to fleet. Review weekly crew requirements for your combined fleet. Hiring is not yet enabled.';
    ack.type='button';ack.className='secondary';ack.textContent='Acknowledge notice';ack.dataset.crewNoticeAck=n.aircraftId;
    row.append(title,info,ack);host.append(row);
   }
  }
 }
 async function loadCrewSettings(){
  if(crewBusy)return;
  const version=++crewFetchVersion,airlineId=data.airline?.id,client=data.fleetClient;
  if(!data.connected||!airlineId||typeof client?.crewSettings!=='function'){renderCrewSettings(null);if($('crew-recruit-status'))$('crew-recruit-status').textContent='Crew recruitment settings unavailable.';return;}
  try{
   const value=await client.crewSettings(airlineId);
   if(version!==crewFetchVersion||data.airline?.id!==airlineId||crewBusy)return;
   if(value?.status!=='crew_recruitment_settings'||value.airlineId!==airlineId)throw Error('CREW_SETTINGS_MISMATCH');
   renderCrewSettings(value);
   if($('crew-recruit-status'))$('crew-recruit-status').textContent='Saved settings loaded. Automatic hiring is not enabled.';
  }catch{
   if(version!==crewFetchVersion||data.airline?.id!==airlineId)return;
   renderCrewSettings(null);if($('crew-recruit-status'))$('crew-recruit-status').textContent='Could not load recruitment settings.';
  }
 }
 function renderFinance(){
  const root=$('finance-live-ledger');if(!root)return;
  const connected=data.connected===true&&Boolean(data.airline?.id);
  const list=connected&&Array.isArray(data.ledgerEntries)?data.ledgerEntries:null;
  const summary=connected&&data.financialSummary?.airlineId===data.airline.id?data.financialSummary:null;
  const values=verifiedFinanceView(connected?data.airline.cashUsd:null,list,summary);
  const money=value=>value===null?'—':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2}).format(value);
  for(const [id,value] of Object.entries({'finance-live-cash':money(values.cash),'finance-live-count':values.count===null?'—':String(values.count)+(values.full?'':' recent'),'finance-live-income':money(values.income),'finance-live-expenses':money(values.expenses),'finance-live-net':money(values.net)}))if($(id))$(id).textContent=value;
  if($('finance-live-status'))$('finance-live-status').textContent=!values.available?'Verified ledger unavailable. Refresh to retry.':values.full?(values.reconciled?'Cash and ledger reconcile. Totals include all posted REVENUE and EXPENSE entries; starting capital is excluded.':'Cash and ledger differ; settlement may be blocked.'):'Totals reflect the latest five verified entries only, not lifetime operating profit.';
  root.replaceChildren();
  for(const entry of values.entries){
   const row=doc.createElement('div');row.className='detail-row';
   const label=doc.createElement('span');label.textContent=entry.kind.replaceAll('_',' ')+' · '+formatPlayerDate(entry.recordedAt,{timeZone:'UTC',includeTime:true})+' UTC';
   const amount=doc.createElement('strong');amount.textContent=money(Number(entry.amountUsd));
   row.append(label,amount);root.append(row);
  }
 }
 let financeRefreshVersion=0;
 async function refreshFinance(){
  const ticket=++financeRefreshVersion,airlineId=data.airline?.id,reader=data.reader;
  if(!data.connected||!airlineId||typeof reader?.overview!=='function')return;
  try{
   const reply=await reader.overview();
   if(ticket!==financeRefreshVersion||data.airline?.id!==airlineId)return;
   const airline=reply.airlines?.[0];
   if(airline?.id!==airlineId||!Array.isArray(reply.ledgerEntries))throw Error('Finance owner data unavailable');
   data={...data,airline:{...data.airline,cashUsd:airline.cashUsd},ledgerEntries:reply.ledgerEntries,financialSummary:reply.financialSummary};
   renderFinance();
  }catch{
   if(ticket!==financeRefreshVersion||data.airline?.id!==airlineId)return;
   if($('finance-live-status'))$('finance-live-status').textContent='Refresh failed. Previously displayed verified figures may be out of date.';
  }
 }
 $('finance-refresh')?.addEventListener('click',()=>{void refreshFinance();});
 for(const key of ['search','status','ownership','location','group']){
  $('fleet-filter-'+key)?.addEventListener(key==='search'?'input':'change',event=>{
   fleetFilters[key]=event.target.value;fleetPage=0;renderFleetInventory(marketSnapshot);
  });
 }
 $('fleet-filter-clear')?.addEventListener('click',()=>{fleetFilters={};fleetPage=0;$('fleet-filter-search').value='';renderFleetInventory(marketSnapshot);});
 $('fleet-page-prev')?.addEventListener('click',()=>{fleetPage--;renderFleetInventory(marketSnapshot);});
 $('fleet-page-next')?.addEventListener('click',()=>{fleetPage++;renderFleetInventory(marketSnapshot);});
 for(const mode of ['add','rename','remove'])$('fleet-group-'+mode)?.addEventListener('click',()=>{
  if(!fleetGroupKey())return;
  const name=$('fleet-group-name').value.trim(),old=$('fleet-group-manage').value;
  const hint=$('fleet-group-feedback');
  if(mode!=='add'&&!fleetGroups.groups.includes(old)){hint.textContent='Select a group first.';return;}
  if(mode!=='remove'&&(!name||name.length>40||fleetGroups.groups.some(g=>(mode==='add'||g!==old)&&g.toLowerCase()===name.toLowerCase()))){hint.textContent='Enter a unique group name (1–40 characters).';return;}
  if(mode==='add')fleetGroups.groups.push(name);
  if(mode==='rename')fleetGroups.groups=fleetGroups.groups.map(g=>g===old?name:g);
  if(mode==='remove')fleetGroups.groups=fleetGroups.groups.filter(g=>g!==old);
  if(mode!=='add')fleetGroups.assignments=Object.fromEntries(Object.entries(fleetGroups.assignments).flatMap(([id,g])=>g===old?(mode==='rename'?[[id,name]]:[]):[[id,g]]));
  fleetGroups=cleanFleetGroups(fleetGroups);
  if(fleetFilters.group==='group:'+old)fleetFilters.group=mode==='rename'?'group:'+name:'';
  $('fleet-group-name').value='';saveFleetGroups();renderFleetInventory(marketSnapshot);
  if(mode!=='remove')$('fleet-group-manage').value=name;
 });
 $('fleet-owned-aircraft')?.addEventListener('change',event=>{
  const id=event.target.dataset.fleetGroupAircraft;
  if(!id||!fleetGroupKey()||!marketSnapshot?.fleet?.some(a=>String(a.id)===id))return;
  const name=event.target.value;
  if(name&&fleetGroups.groups.includes(name))fleetGroups.assignments={...fleetGroups.assignments,[id]:name};
  else delete fleetGroups.assignments[id];
  saveFleetGroups();renderFleetInventory(marketSnapshot);
 });

 function updateData(next={}){
  const oldAirlineId=data.airline?.id||null;
  data={...data,...next};
  const airline=data.airline;
  if((airline?.id||null)!==oldAirlineId){financeRefreshVersion++;if(!Object.hasOwn(next,'ledgerEntries'))data.ledgerEntries=null;if(!Object.hasOwn(next,'financialSummary'))data.financialSummary=null;}
  if(data.playerDraftStore?.ready('preferences')){
   preferences=cleanUiPreferences(data.playerDraftStore.snapshot('preferences'));
   applyPreferences();
  }
  if(data.playerDraftStore?.pendingMigration('preferences')){
   for(const id of ['settings-feedback','interface-status'])
    if($(id))$(id).textContent=
     'SAVE BLOCKED — older browser preferences differ from Supabase. They were preserved for recovery.';
  }
  if(data.playerDraftStore?.pendingMigration('workplan')&&$('budget-result'))
   $('budget-result').textContent=
    'SAVE BLOCKED — older browser workplans require reconciliation with Supabase.';
  draft=getDraft();
  try{cabinManager?.updateData(data)}catch{console.warn('Airlinerra flight services refresh unavailable')}
  try{cabinConfigurationManager?.updateData(data)}catch{
   console.warn('Cabin configuration refresh unavailable')
  }
  if((airline?.id||null)!==oldAirlineId){
   aircraftConfigurationDialog?.close();
   // Never present an earlier airline's inventory or bookings while the
   // new owner's asynchronous authenticated reads are still in progress.
   marketSnapshot=null;loadFleetGroups();scheduleSnapshot=null;crewFetchVersion++;crewBusy=false;renderCrewSettings(null);crewHiringPanel.reset(airline?.id||null);staffingOverview.reset(airline?.id||null);
    usedMarketSnapshot=null;usedMarketFetchVersion++;usedMarketPage=0;pendingUsedBids.clear();
   selectedUsedListingId=null;
   // A user switching companies must not see cached details from another company.
   usedProfileFetchVersion++;
   maintenanceLast=null;maintenanceFetchVersion++;
   commissioningFetchVersion++;gameServiceFetchVersion++;gameServiceQuotes={};gameServiceHasActive=false;
   if($('fleet-starter-commissioning'))$('fleet-starter-commissioning').hidden=true;
   if($('fleet-game-maintenance-jobs'))$('fleet-game-maintenance-jobs').hidden=true;
   aircraftPhotoId=null;aircraftPhotoToken++;resetPhotoDraft();collapseAircraftPicture();
   selectedFleetAircraftId=/^#fleet-aircraft\/([0-9a-f-]{36})$/iu.exec(doc.defaultView?.location?.hash||'')?.[1]||null;
  }
  const connected=data.connected===true;
  const unknown='Game data not loaded';
  const home=airline?.homeAirportName?
   airline.homeAirportName+(airline.homeAirportCode?' ('+airline.homeAirportCode+')':''):
   (airline?.homeAirportKey||'-');
  const values={
   'office-airline':connected?(airline?.name||'Not created'):unknown,
   'office-icao':connected?(airline?.icaoCode||'Not assigned'):unknown,
   'office-iata':connected?(airline?.iataCode||'Not assigned'):unknown,
   'office-world':connected?(airline?.worldId?(data.worlds.find(w=>Number(w.id)===Number(airline.worldId))?.name||'World '+airline.worldId):'Not selected'):unknown,
   'office-home':connected?home:unknown,'office-cash':connected&&airline?.cashUsd!==undefined?currency(airline.cashUsd):'-',
   'office-premium':connected?(airline?.premiumUnlimited===true?'Premium Unlimited':airline?'Registered account':'Not registered'):unknown,
   'finance-live-cash':connected&&airline?.cashUsd!==undefined?currency(airline.cashUsd):'-'
  };
  for(const [id,value] of Object.entries(values)){if($(id))$(id).textContent=value;}
  renderFinance();
  routePlannerController.updateData(data);
  void syncScheduleCalendar();
  void loadRealFleetMarket();
  void loadUsedMarket();
  if(selectedUsedProfileId)void loadUsedAircraftDetail(selectedUsedProfileId);
  void loadAirlineSchedule();
 }
 function updateSalaryPreviewRow(row){
  const value=previewStaffSalary(row.querySelector('[data-salary-base]').value,row.querySelector('[data-salary-adjustment]').value);
  row.querySelector('[data-salary-result]').textContent=value===null?'—':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}).format(value);
 }
 function filterSalaryPreview(){
  const host=$('workspace-salary-management');
  if(!host)return;
  const scope=$('salary-scope').value,category=$('salary-category').value;
  for(const row of host.querySelectorAll('[data-salary-row]')){
   row.hidden=!staffPositionEligible(row.dataset.salaryRow,scope)||(category!=='all'&&row.dataset.salaryCategory!==category);
  }
 }
 doc.getElementById('player-main')?.addEventListener('input',event=>{
  if(event.target.matches('[data-salary-base],[data-salary-adjustment]')){
   const row=event.target.closest('[data-salary-row]');
   if(row)updateSalaryPreviewRow(row);
  }
 });
 doc.getElementById('player-main')?.addEventListener('change',async event=>{
  if(event.target.id==='crew-recruit-mode'){if($('crew-recruit-reserve'))$('crew-recruit-reserve').disabled=event.target.value!=='automatic_reserves';return;}
  if(event.target.id==='staff-company-type'){
   const host=$('workspace-staff');
   if(!host)return;
   for(const group of host.querySelectorAll('[data-staff-group]')){
    const positions=[...group.querySelectorAll('[data-staff-position]')];
    for(const p of positions)p.hidden=!staffPositionEligible(p.dataset.staffPosition,event.target.value);
    group.hidden=positions.every(p=>p.hidden);
   }
   return;
  }
  if(event.target.id==='salary-scope'||event.target.id==='salary-category'){filterSalaryPreview();return;}
  if(event.target?.id!=='fleet-aircraft-image-file')return;
  const aircraft=marketSnapshot?.fleet?.find(a=>a.id===selectedFleetAircraftId);
  const file=event.target.files?.[0];
  if(!aircraft||isReturnedAircraft(aircraft)||!data.airline?.id||!data.aircraftMedia?.uploadAircraftImage||!file)return;
  const request=++aircraftPhotoToken;
  resetPhotoDraft();
  const status=$('fleet-aircraft-image-status');
  if(status)status.textContent='Preparing this aircraft picture…';
  try{
   const converted=await processAircraftPhoto(file);
   if(request!==aircraftPhotoToken||selectedFleetAircraftId!==aircraft.id)return;
   photoBlob=converted;photoPendingId=aircraft.id;
   photoPreviewUrl=URL.createObjectURL(converted);
   setAircraftPhoto(photoPreviewUrl);
   const save=$('fleet-aircraft-image-save');if(save)save.disabled=false;
   if(status)status.textContent='Preview only. Click Save this aircraft image to store it privately.';
  }catch(error){
   if(request!==aircraftPhotoToken)return;
   if(status)status.textContent=String(error?.message||'Unable to process the image.');
  }
 });
 $('new-cash-quantity')?.addEventListener('input',updateNewOrderAvailability);
 $('new-credit-term')?.addEventListener('change',updateNewOrderAvailability);
 $('factory-lease-quantity')?.addEventListener('input',updateNewOrderAvailability);
 for(const id of ['maker','family','model','configuration','payment']){
  $('new-'+id)?.addEventListener('change',()=>{
   const feedback=$('market-feedback');
   if(feedback?.classList.contains('aircraft-order-success')){feedback.classList.remove('aircraft-order-success');feedback.textContent='';}
   if(id==='payment'){newAircraftChoice.payment=$('new-payment').value;if(newAircraftChoice.payment==='lease'){leaseAvailabilityAirline=null;void refreshPrivateFactoryLeaseAvailability();}if(newAircraftChoice.payment==='credit'){void refreshPrivateFactoryCreditAvailability();}}
   else {
    newAircraftChoice[id]=$('new-'+id).value;
    const steps=['maker','family','model','configuration'];
    for(const following of steps.slice(steps.indexOf(id)+1))newAircraftChoice[following]='';
   }
   renderFactorySelectors();updateNewOrderAvailability();
  });
 }
 for(const id of ['maker','family','model','configuration']){
  $('used-'+id)?.addEventListener('change',()=>{
   usedMarketChoice[id]=$('used-'+id).value;
   const hierarchy=['maker','family','model','configuration'];
   for(const later of hierarchy.slice(hierarchy.indexOf(id)+1))usedMarketChoice[later]='';
   renderUsedMarketSelectors();
  });
 }
 $('used-market-payment')?.addEventListener('change',()=>{
  usedMarketChoice.payment=$('used-market-payment').value;renderUsedMarket();
 });
 doc.getElementById('player-main')?.addEventListener('click',async event=>{
  const scheduledFlight=event.target.closest('[data-schedule-flight]');
  if(scheduledFlight){
   const flightNumber=scheduledFlight.getAttribute('data-schedule-flight');
   if(/^[A-Z0-9]{2}[0-9]{1,4}$/.test(flightNumber||'')){
    doc.dispatchEvent(new CustomEvent('airlinerra:schedule-open-flight',{
     detail:{flightNumber}
    }));
   }
   return;
  }
  const openAircraft=event.target.closest('[data-fleet-aircraft-open]');
  if(openAircraft&&(!event.target.closest('.fleet-row-menu')||openAircraft.tagName==='BUTTON')){
   event.preventDefault();
   const aircraftId=openAircraft.dataset.fleetAircraftOpen;
   if(!marketSnapshot?.fleet?.some(a=>a.id===aircraftId))return;
   aircraftConfigurationDialog?.close();
   selectedFleetAircraftId=aircraftId;collapseAircraftPicture();
   cabinConfigurationManager?.selectAircraft(aircraftId);
   renderAircraftDetail();
   void loadMaintenancePreview(aircraftId);
   void loadCommissioningStatus(aircraftId);
   void loadGameMaintenanceJobs(aircraftId);
   if(typeof goTo==='function')goTo('fleet-aircraft/'+aircraftId);
   if(openAircraft.dataset.fleetRename==='1'){const input=$('fleet-detail-nickname');input?.focus();input?.select();}
   return;
  }
  const gameMaintenanceChoice=event.target.closest('[data-game-maint-check]');
  if(gameMaintenanceChoice){
   const code=gameMaintenanceChoice.dataset.gameMaintCheck;
   if(!['daily','weekly','a','b','c','d'].includes(code))return;
   gameServiceSelectedCheck=code;
   const price=Number(gameServiceQuotes[code]);
   const book=$('fleet-game-maintenance-book');
   if(book){
    book.textContent=Number.isFinite(price)&&price>0?
     'Book '+code.toUpperCase()+' check — $'+Math.round(price).toLocaleString('en-US'):
     'Maintenance price unavailable';
    book.disabled=gameServiceHasActive||!(Number.isFinite(price)&&price>0);
   }
   const choices=$('fleet-game-maintenance-checks');
   for(const button of choices?.querySelectorAll('[data-game-maint-check]')||[])
    button.setAttribute('aria-pressed',String(button.dataset.gameMaintCheck===code));
   void loadMaintenanceProviderQuotes(selectedFleetAircraftId);
   return;
  }
  const gameJobButton=event.target.closest('[data-game-maint-job]');
  if(gameJobButton){
   const action=gameJobButton.dataset.gameMaintJob;
   const aircraftId=selectedFleetAircraftId,airlineId=data.airline?.id;
   const message=$('fleet-game-maintenance-status');
   const scheduler=data.scheduler;
   if(!data.connected||!airlineId||!marketSnapshot?.fleet?.some(a=>a.id===aircraftId&&!isReturnedAircraft(a))||
      !['book','cancel'].includes(action))return;
   const doAction=action==='book'?scheduler?.maintenanceJobBook:scheduler?.maintenanceJobCancel;
   if(typeof doAction!=='function')return;
   gameJobButton.disabled=true;
   let didBook=false;
   if(message)message.textContent=action==='book'?
     'Checking aircraft location and reserving game maintenance time…':
     'Cancelling scheduled game maintenance…';
   try{
    const result=await doAction({airlineId,aircraftInventoryId:aircraftId,
     ...(action==='book'?{checkCode:gameServiceSelectedCheck}:{})});
    if(result?.flightActivated!==false||result?.ledgerPosted!==false||
      (action==='book'?(result.status!=='scheduled'||result.created!==true||
        result.chargedNow!==false||result.chargedAtServiceCompletion!==true||
        !(Number(result.quotedCostUsd)>0)):
       !['cancelled','no_cancelable_service'].includes(result.status)))
      throw Error('Game maintenance change not confirmed');
    didBook=action==='book';
    await loadGameMaintenanceJobs(aircraftId);
    void loadAirlineSchedule();
    void loadCommissioningStatus(aircraftId);
   }catch{
    if(message)message.textContent='Game maintenance booking could not be confirmed. Aircraft has not been cleared to fly.';
   }finally{gameJobButton.disabled=didBook||gameServiceHasActive;}
   return;
  }
  const commissioningButton=event.target.closest('#fleet-commissioning-request');
  if(commissioningButton){
   const aircraft=marketSnapshot?.fleet?.find(a=>a.id===selectedFleetAircraftId);
   const status=$('fleet-commissioning-status');
   const airlineId=data.airline?.id;
   if(!aircraft||isReturnedAircraft(aircraft)||!data.connected||!airlineId||
      typeof data.scheduler?.commissioningRequest!=='function')return;
   commissioningButton.disabled=true;
   if(status)status.textContent='Checking commissioning request in the game database…';
   try{
    const result=await data.scheduler.commissioningRequest({
     airlineId,aircraftInventoryId:aircraft.id
    });
    if(!result||!['requested','in_review'].includes(result.status)||
       result.flightActivated!==false||
       result.physicalInspectionCompleted!==false||
       result.aircraftClearedForFlight!==false)
      throw Error('Invalid commissioning response');
    await loadCommissioningStatus(aircraft.id);
   }catch{
    if(status)status.textContent='Commissioning request could not be verified. Aircraft remains unchanged.';
   }finally{
    commissioningButton.disabled=false;
   }
   return;
  }
  const deliveryButton=event.target.closest('[data-aircraft-delivery]');
  if(deliveryButton){
   const orderId=deliveryButton.dataset.aircraftDelivery;
   const airlineId=data.airline?.id;
   const notice=$('fleet-delivery-feedback');
   if(!marketSnapshot?.fleet?.some(x=>x.orderId===orderId &&
       x.deliveryStatus==='awaiting_delivery')||!data.fleetClient?.checkDelivery||!airlineId){
    if(notice)notice.textContent='This order is not available for delivery checking.';
    return;
   }
   deliveryButton.disabled=true;
   if(notice)notice.textContent='Checking game delivery status...';
   try{
    const result=await data.fleetClient.checkDelivery({airlineId,orderId});
    if(result?.deliveryStatus==='delivered_pending_inspection'){
     if(notice)notice.textContent='Aircraft delivered. Inspection is required before it can be scheduled.';
    }else if(result?.deliveryStatus==='awaiting_delivery'){
     if(notice)notice.textContent='Aircraft is awaiting delivery. Expected date: '+
       formatPlayerDate(result.deliveryDueAt)+'.';
    }else{
     if(notice)notice.textContent='Delivery status: '+String(result?.deliveryStatus||'unknown')+'.';
    }
    await loadRealFleetMarket();
   }catch{
    if(notice)notice.textContent='Could not confirm delivery status. Try again.';
   }finally{deliveryButton.disabled=false;}
   return;
  }
  const usedView=event.target.closest('[data-used-profile-open]');
  if(usedView){
   const lot=usedMarketSnapshot?.offers?.find(x=>x.listingId===usedView.dataset.usedProfileOpen);
   if(lot)showUsedAircraftDetail(lot.listingId);
   return;
  }
  const selectedUsed=event.target.closest('[data-used-market-select]');
  if(selectedUsed){
   const offer=usedMarketSnapshot?.offers?.find(x=>x.listingId===selectedUsed.dataset.usedMarketSelect);
   showUsedBidPanel(offer);
   return;
  }
  const salaryButton=event.target.closest('#salary-apply-preview, #salary-reset-preview');
  if(salaryButton){
   const host=$('workspace-salary-management');
   if(!host)return;
   const raw=$('salary-bulk-percent')?.value;
   const percent=Number(raw);
   const reset=salaryButton.id==='salary-reset-preview';
   if(!reset&&(raw===''||!Number.isFinite(percent)||percent< -100||percent>1000)){
    $('salary-preview-status').textContent='Enter a valid adjustment between -100% and +1000%.';
    return;
   }
   const rows=[...host.querySelectorAll('[data-salary-row]')].filter(row=>!row.hidden);
   for(const row of rows){
    row.querySelector('[data-salary-adjustment]').value=reset?'0':String(percent);
    updateSalaryPreviewRow(row);
   }
   $('salary-preview-status').textContent=rows.length+' displayed positions updated in this preview only.';
   return;
  }
  const staffTab=event.target.closest('[data-staff-section]');
  if(staffTab){
   const selected=staffTab.dataset.staffSection;
   if(!STAFF_SECTIONS.some(section=>section.id===selected))return;
   const host=$('workspace-staff');
   if(!host)return;
   for(const control of host.querySelectorAll('[data-staff-section]')){
    const active=control.dataset.staffSection===selected;
    control.setAttribute('aria-pressed',String(active));
    control.classList.toggle('primary',active);
    control.classList.toggle('secondary',!active);
   }
   for(const panel of host.querySelectorAll('[data-staff-section-panel]'))
    panel.hidden=panel.dataset.staffSectionPanel!==selected;
   return;
  }
  const nav=event.target.closest('[data-workspace-go]');
  if(nav){const to=nav.dataset.workspaceGo;
   if(to==='cabin-configurations'&&selectedFleetAircraftId)
    cabinConfigurationManager?.selectAircraft(selectedFleetAircraftId);
   if(AIRLINE_UI_VIEWS.includes(to)&&typeof goTo==='function')goTo(to);
   if(to==='fleet'||to==='aircraft-new-orders')void loadRealFleetMarket();
   if(to==='aircraft-new-orders'||to==='aircraft-market')void loadUsedMarket();
   return;}
  const ack=event.target.closest('[data-crew-notice-ack]');
  if(ack){
   if(crewBusy||!crewSettings||!data.fleetClient?.acknowledgeCrewNotice)return;
   const airlineId=data.airline?.id;crewBusy=true;crewFetchVersion++;ack.disabled=true;
   try{
    const value=await data.fleetClient.acknowledgeCrewNotice({airlineId,aircraftId:ack.dataset.crewNoticeAck});
    if(data.airline?.id===airlineId&&value?.airlineId===airlineId){crewBusy=false;renderCrewSettings(value);}
   }catch{if(data.airline?.id===airlineId&&$('crew-recruit-status'))$('crew-recruit-status').textContent='Notice could not be acknowledged.';}
   finally{if(data.airline?.id===airlineId)crewBusy=false;ack.disabled=false;}
   return;
  }
  const id=event.target.closest('button')?.id;
  if(!id)return;
  if(id==='crew-recruit-refresh'){await loadCrewSettings();return;}
  if(id==='crew-recruit-save'){
   if(crewBusy||!crewSettings||!data.fleetClient?.saveCrewSettings)return;
   const airlineId=data.airline?.id,mode=$('crew-recruit-mode').value,raw=$('crew-recruit-budget').value;
   const monthlyBudgetUsd=Number(raw),reservePercent=mode==='automatic_reserves'?Number($('crew-recruit-reserve').value):0;
   const feedback=$('crew-recruit-status'),save=$('crew-recruit-save');
   if(!raw.trim()||!Number.isSafeInteger(monthlyBudgetUsd)||monthlyBudgetUsd<0||monthlyBudgetUsd>1000000000){feedback.textContent='Enter a whole-dollar budget between 0 and 1,000,000,000.';return;}
   crewBusy=true;crewFetchVersion++;save.disabled=true;
   try{
    const value=await data.fleetClient.saveCrewSettings({airlineId,mode,reservePercent,monthlyBudgetUsd,version:crewSettings.settings.version});
    if(data.airline?.id!==airlineId)return;
    if(value?.airlineId!==airlineId||value.status!=='crew_recruitment_settings')throw Error('CREW_SETTINGS_MISMATCH');
    crewBusy=false;renderCrewSettings(value);feedback.textContent='Saved. Preferences do not authorize contracts or payments yet.';
   }catch{if(data.airline?.id===airlineId)feedback.textContent='Not saved. Refresh settings and try again.';}
   finally{if(data.airline?.id===airlineId){crewBusy=false;save.disabled=!crewSettings;}}
   return;
  }
  if(['fleet-transfer-find','fleet-transfer-save','fleet-transfer-confirm'].includes(id)){
   await handleHybridTransfer(id);return;
  }
  if(id==='fleet-configuration-change'){
   await aircraftConfigurationDialog?.open();
   return;
  }
  if(id==='fleet-view-cabin'){
   const owned=marketSnapshot?.fleet?.find(x=>x.id===selectedFleetAircraftId);
   if(owned)await openReadonlyCabin('owned',owned);
   return;
  }
  if(id==='new-aircraft-view-cabin'){
   const offer=currentFactoryOffer();
   if(offer)await openReadonlyCabin('new',offer);
   return;
  }
  const general={'settings-units':'units','settings-time':'time','settings-date':'date',
   'settings-timezone':'timezone','settings-language':'language'};
  const interfaceKeys={'pref-theme':'theme','pref-density':'density','pref-motion':'motion','pref-landing':'landing'};
  if(id==='settings-save')writePreferences(general,'settings-feedback');
  if(id==='settings-reset')resetPreferences('settings-feedback');
  if(id==='interface-save')writePreferences(interfaceKeys,'interface-status');
  if(id==='interface-reset')resetPreferences('interface-status');
  if(id==='notification-save')writePreferences({'pref-hints':'hints'},'notification-status');
  if(id==='route-from-find')await findAirport('from');
  if(id==='route-to-find')await findAirport('to');
  if(id==='route-save'){
   const idea={from:selected('from'),to:selected('to'),flights:Number($('route-flights').value)};
   if(!validateRouteIdea(idea)){$('route-feedback').textContent='Choose two different approved airports and 1-28 departures per week.';return;}
   const freshest=getDraft();
   const saved=Array.isArray(freshest.routes)?freshest.routes:[];
   if(saved.length>=25){$('route-feedback').textContent='Route draft limit is 25. Remove old drafts in My routes.';return;}
   const next=[...saved.filter(route=>route?.from?.key!==idea.from.key||route?.to?.key!==idea.to.key),idea];
   const savedToDb=await draftWrite('routes',next);
   if(!savedToDb){
    $('route-feedback').textContent='NOT SAVED — Supabase did not confirm this planning draft.';return;
   }
   await draftWrite('route',idea);
   showRoute();
   doc.dispatchEvent(new CustomEvent('airlinerra:route-draft-saved'));
   $('route-feedback').textContent='Route idea saved as a non-operational planning draft in your airline database.';
  }
  if(id==='used-market-find'||id==='used-market-refresh'||
     id==='used-market-prev'||id==='used-market-next'){
   if(id==='used-market-find'){
    usedMarketPage=0;
    usedMarketSearch=String($('used-market-search')?.value||'').trim().slice(0,60);
    usedMarketFilter=['all','purchase','lease'].includes($('used-market-mode')?.value)?
      $('used-market-mode').value:'all';
    for(const [key,id] of [['maker','used-maker'],['family','used-family'],
      ['model','used-model'],['configuration','used-configuration']])
     usedMarketChoice[key]=String($(id)?.value||'');
   }
   if(id==='used-market-prev')usedMarketPage=Math.max(0,usedMarketPage-1);
   if(id==='used-market-next'&&usedMarketSnapshot&&
       (usedMarketPage+1)*usedMarketSnapshot.pageSize<usedMarketSnapshot.total)
    usedMarketPage++;
   selectedUsedListingId=null;
   if($('used-market-bid-panel'))$('used-market-bid-panel').hidden=true;
   if($('used-market-state'))$('used-market-state').textContent='Refreshing approved auction listings…';
   await loadUsedMarket();
   return;
  }
  if(id==='used-market-bid-cancel'){
   selectedUsedListingId=null;
   if($('used-market-bid-panel'))$('used-market-bid-panel').hidden=true;
   return;
  }
  if(id==='used-market-bid-confirm'){
   const offer=usedMarketSnapshot?.offers?.find(x=>x.listingId===selectedUsedListingId);
   const feedback=$('used-market-bid-feedback');
   const button=$('used-market-bid-confirm');
   const amount=String($('used-market-bid-amount')?.value||'').trim();
   const registration=String($('used-market-bid-registration')?.value||'').trim().toUpperCase();
   if(!offer||offer.bidEligible===false||!marketIsOpen()||!data.fleetClient?.bidUsed||
     !usedPaymentMatches(offer)){
    if(feedback)feedback.textContent='Bidding is not available for this listing.';
    return;
   }
   const minimum=Number(offer.highestBidUsd===null||offer.highestBidUsd===undefined?
    offer.openingBidUsd:Number(offer.highestBidUsd)+Number(offer.minIncrementUsd));
   if(!/^[1-9][0-9]{2,11}(?:\.[0-9]{1,2})?$/.test(amount)||
      !Number.isFinite(minimum)||Number(amount)<minimum){
    if(feedback)feedback.textContent='Bid must be at least '+usd(minimum)+' with no more than two decimal places.';
    return;
   }
   if(!/^[A-Z0-9][A-Z0-9-]{2,18}[A-Z0-9]$/.test(registration)){
    if(feedback)feedback.textContent='Choose a unique registration with 4–20 letters, digits or hyphens.';
    return;
   }
   const bidKey=[data.airline?.id,offer.listingId,amount,registration].join('|');
   const requestId=pendingUsedBids.get(bidKey)||doc.defaultView?.crypto?.randomUUID?.();
   if(!requestId){
    if(feedback)feedback.textContent='Secure request identifier unavailable. No money was reserved.';
    return;
   }
   const airlineId=data.airline?.id;
   if(!airlineId)return;
   pendingUsedBids.set(bidKey,requestId);
   button.disabled=true;
   if(feedback)feedback.textContent='Submitting owner-verified bid and reserving funds…';
   try{
    const result=await data.fleetClient.bidUsed({
     airlineId,listingId:offer.listingId,bidUsd:amount,registration,requestId
    });
    if(!['bid_accepted','accepted_replay'].includes(result?.status)||
       result.listingId!==offer.listingId||!result.bidId)
     throw Error('Bid not confirmed');
    pendingUsedBids.delete(bidKey);
    if(feedback)feedback.textContent='Bid accepted by the server. '+
     (result.cashReservedAgain?'Funds reserved. ':'No additional funds reserved. ')+
     'Auction closes after 15 minutes without another higher bid.';
    selectedUsedListingId=null;
    await Promise.all([loadUsedMarket(),loadRealFleetMarket()]);
   }catch(error){
    const msg=String(error?.message||'');
    if(feedback)feedback.textContent=
     msg.includes('INSUFFICIENT_AIRLINE_CASH')?'Bid refused: insufficient airline cash.':
     msg.includes('AUCTION_BID_BELOW_REQUIRED_AMOUNT')?'A higher bid arrived first. Refresh to see the new minimum.':
     msg.includes('AIRCRAFT_MARKET_NOT_OPEN')?'The marketplace is not yet open. No funds were reserved.':
     'Bid could not be confirmed. Refresh the listing before trying again.';
   }finally{button.disabled=false;}
   return;
  }
  if(id==='market-acquire'){
   const select=$('market-offer-select');
   const feedback=$('market-feedback'),button=$('market-acquire');
   const offer=marketSnapshot?.offers?.find(item=>item.offerId===select?.value);
   const lease=newAircraftChoice.payment==='lease';
   const credit=newAircraftChoice.payment==='credit';
   const quantity=lease||credit?1:cashOrderQuantity();
   if(factoryOrderBusy||quantity===null||button.disabled)return;
   if(!factoryOrderAllowed(offer)||offer?.offerId!==currentFactoryOffer()?.offerId||!data.airline?.id){
    if(feedback)feedback.textContent='Factory orders are not open yet. No funds were charged.';
    return;
   }

   factoryOrderBusy=true;button.disabled=true;feedback.classList.remove('aircraft-order-success');feedback.textContent='Checking offer and confirming the order with the server...';
   try{
    const creditQuote=credit?factoryCreditQuote(offer,marketSnapshot?.cashUsd,Number($('new-credit-term')?.value)):null;
    const result=credit?await data.fleetClient.acquireCredit({airlineId:data.airline.id,offerId:offer.offerId,months:creditQuote.months,expectedPriceCents:creditQuote.priceCents}):lease?await data.fleetClient.acquireLease({airlineId:data.airline.id,offerId:offer.offerId}):quantity===1?await data.fleetClient.acquireAutomatic({airlineId:data.airline.id,offerId:offer.offerId}):await data.fleetClient.acquireBulk({airlineId:data.airline.id,offerId:offer.offerId,quantity});
    const aircraft=quantity===1?[result]:result?.aircraft;
    if(!Array.isArray(aircraft)||aircraft.length!==quantity||aircraft.some(a=>!a?.aircraftInventoryId||!a.registration))throw Error('Invalid acquisition response');
    if(credit)creditAvailabilityAirline=null;
    if(lease)leaseAvailabilityAirline=null;
    feedback.classList.add('aircraft-order-success');feedback.textContent='Aircraft '+aircraft.map(a=>a.registration).join(', ')+(result.replayed?' already ordered.':lease?' leased successfully.':credit?' purchased on credit successfully.':' purchased successfully.')+' Upfront cost '+currency(result.paidUpfrontUsd)+'. Stored until delivery and inspection; no flight activated.';
    const successMessage=feedback.textContent;
    setTimeout(()=>{
     if(feedback.classList.contains('aircraft-order-success')&&feedback.textContent===successMessage){
      feedback.classList.remove('aircraft-order-success');feedback.textContent='';
     }
    },10000);
    await loadRealFleetMarket();
    if(lease)await refreshPrivateFactoryLeaseAvailability();
    doc.dispatchEvent(new CustomEvent('airlinerra:factory-order-confirmed'));
   }catch(error){
    const reason=String(error?.message||'');
    feedback.textContent=reason.includes('PRIVATE_FACTORY_LEASE_NOT_AUTHORIZED')?
      'Private lease testing is not authorized or has expired. No order was confirmed.':
      reason.includes('LOCAL_PRIVATE_FACTORY_PURCHASE_DISABLED')?
      'Cash purchase testing is disabled. Start the official localhost with npm run dev.':
      reason.includes('PRIVATE_FACTORY_PURCHASE_NOT_AUTHORIZED')?
      'This test airline has no active purchase authorization. Ask the administrator to check its expiry.':
      reason.includes('LOCAL_FACTORY_PURCHASE_FORBIDDEN')?
      'The backend refused purchase access (HTTP 403). Check test-airline authorization with the administrator.':
      reason.includes('INSUFFICIENT_AIRLINE_CASH')?
      'Not enough airline cash to purchase or lease this aircraft.':
      reason.includes('AIRCRAFT_REGISTRATION_ALREADY_TAKEN')?
      'That aircraft registration is already in use.':
      reason.includes('AIRCRAFT_OFFER_NOT_AVAILABLE')?
      'This offer is no longer available. Refresh the market.':
      'The order was not confirmed. Check the offer and try again.';
   }finally{factoryOrderBusy=false;updateNewOrderAvailability();}
   return;
  }
  if(id==='fleet-aircraft-image-save'){
   const aircraft=marketSnapshot?.fleet?.find(a=>a.id===selectedFleetAircraftId);
   const status=$('fleet-aircraft-image-status'),save=$('fleet-aircraft-image-save');
   if(!aircraft||isReturnedAircraft(aircraft)||!photoBlob||photoPendingId!==aircraft.id||
      !data.airline?.id||!data.aircraftMedia?.uploadAircraftImage){
    if(status)status.textContent='Choose an image for this owned aircraft first.';return;
   }
   const airlineId=data.airline.id,aircraftId=aircraft.id;
   if(save)save.disabled=true;if(status)status.textContent='Saving this individual aircraft picture…';
   try{
    await data.aircraftMedia.uploadAircraftImage({airlineId,aircraftInventoryId:aircraftId,blob:photoBlob});
    if(data.airline?.id!==airlineId||selectedFleetAircraftId!==aircraftId)return;
    await refreshAircraftPhoto(aircraft,true);
    if(status)status.textContent='Aircraft picture saved. Other aircraft and catalog images were not changed.';
   }catch{
    if(status)status.textContent='Picture upload failed. No existing aircraft image was replaced.';
    if(save)save.disabled=!photoBlob;
   }
   return;
  }
  if(id==='fleet-aircraft-image-reset'){
   const aircraft=marketSnapshot?.fleet?.find(a=>a.id===selectedFleetAircraftId);
   const status=$('fleet-aircraft-image-status');
   if(!aircraft||isReturnedAircraft(aircraft)||!data.airline?.id||!data.aircraftMedia?.removeAircraftImage)return;
   if(doc.defaultView?.confirm?.('Remove the custom picture for this aircraft and show its standard model image?')===false)return;
   const airlineId=data.airline.id,id=aircraft.id;
   try{
    await data.aircraftMedia.removeAircraftImage({airlineId,aircraftInventoryId:id});
    if(data.airline?.id!==airlineId||selectedFleetAircraftId!==id)return;
    await refreshAircraftPhoto(aircraft,true);
    if(status)status.textContent='Standard model picture restored for this aircraft only.';
   }catch{
    if(status)status.textContent='Custom picture could not be removed. No other aircraft changed.';
   }
   return;
  }
  if(id==='fleet-detail-save'){
   const aircraft=marketSnapshot?.fleet?.find(a=>a.id===selectedFleetAircraftId);
   const input=$('fleet-detail-nickname'),feedback=$('fleet-detail-feedback');
   const nickname=String(input?.value||'').trim();
   if(!aircraft||isReturnedAircraft(aircraft)||!data.airline?.id||!data.fleetClient?.updateNickname){
    if(feedback)feedback.textContent='Aircraft nickname editing is unavailable.';return;
   }
   if(nickname.length>40||/[\u0000-\u001F\u007F]/u.test(nickname)){
    if(feedback)feedback.textContent='Use a nickname of up to 40 characters without control symbols.';return;
   }
   const save=$('fleet-detail-save');
   save.disabled=true;if(feedback)feedback.textContent='Saving aircraft nickname…';
   try{
    const updated=await data.fleetClient.updateNickname({
     airlineId:data.airline.id,aircraftInventoryId:aircraft.id,nickname
    });
    if(updated?.id!==aircraft.id)throw Error('Nickname response mismatch');
    marketSnapshot={...marketSnapshot,fleet:marketSnapshot.fleet.map(a=>
     a.id===aircraft.id?{...a,nickname:updated.nickname||null}:a)};
    renderRealFleetMarket(marketSnapshot);
    if(feedback)feedback.textContent='Aircraft nickname saved.';
   }catch{
    if(feedback)feedback.textContent='Could not save the nickname. Please try again.';
   }finally{save.disabled=false;}
   return;
  }
  if(id==='budget-calc'){
   const budget={};for(const key of ['revenue','leases','crew','fuel','maintenance','airportFees','services','marketing']){
    budget[key]=Number($('budget-'+key).value);
    if(!Number.isFinite(budget[key])||budget[key]<0||budget[key]>10000000000){
     $('budget-result').textContent='Enter non-negative monthly amounts for every field.';return;
    }
   }
   if(!await draftWrite('budget',budget)){
    $('budget-result').textContent='NOT SAVED — the airline database did not confirm the budget scenario.';return;
   }
   const scenario=financialScenario({...budget,cash:Number(data.airline?.cashUsd||0)});
   const months=scenario.months===null?'Not decreasing with these assumptions':
    Number.isFinite(scenario.months)?scenario.months.toFixed(1)+' months':'Not available';
   $('budget-result').textContent='Monthly income: '+currency(scenario.income)+
    ' | Monthly expenses: '+currency(scenario.expenses)+' | Net: '+currency(scenario.net)+
    ' | Estimated cash runway: '+months+'. Saved as a planning scenario in Supabase; no ledger changes.';
  }
  if(id==='schedule-refresh'){
   void syncScheduleCalendar();
   $('schedule-status').hidden=false;
   $('schedule-status').textContent='Refreshing company fleet and airline routes…';
   void loadRealFleetMarket();
   void loadAirlineSchedule();
  }
 });
 for(const id of ['settings-time','settings-date','settings-units'])
  $(id)?.addEventListener('change',examples);
 const routePlannerController=createRoutePlanner({
  doc,getData:()=>data,loadDraft:()=>getDraft(),draftWrite,
  getCabinState:()=>({packages:cabinManager?.getPackages()||[],
   ready:cabinManager?.isReady()===true}),
  getFuelAircraft:aircraftId=>data.connected&&marketSnapshot?.airlineId===data.airline?.id?
   marketSnapshot.fleet?.find(a=>a.id===aircraftId&&!isReturnedAircraft(a))||null:null
 });
 doc.addEventListener('airlinerra:route-draft-saved',()=>{
  renderSchedule();
  void loadAirlineSchedule();
 });
 doc.addEventListener('airlinerra:route-draft-cancelled',()=>{
  // This event only follows a confirmed local-draft deletion.
  // The timetable rereads session storage, never simulates slot release.
  renderSchedule();
 });
 applyPreferences();loadDraftForms();
 return Object.freeze({updateData,refreshFinance,refreshFleetMarket:loadRealFleetMarket,
  openUsedAircraft:hash=>{
   const id=/^#aircraft-market\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/iu.exec(String(hash||''))?.[1]?.toLowerCase()||null;
   selectedUsedProfileId=id;usedProfileFetchVersion++;
   const root=$('workspace-aircraft-market'),host=$('used-aircraft-profile');
   root?.classList.toggle('is-showing-used-profile',!!id);
   if(host)host.hidden=!id;
   if(id)void loadUsedAircraftDetail(id);
   else if(host){host.replaceChildren();void loadUsedMarket()}
  },
  openFleetAircraft:hash=>{
   const id=/^#fleet-aircraft\/([0-9a-f-]{36})$/iu.exec(String(hash||''))?.[1]||null;
   selectedFleetAircraftId=id;collapseAircraftPicture();renderAircraftDetail();
   if(id){
    void loadCommissioningStatus(id);
    void loadGameMaintenanceJobs(id);
   }
  },
  getLandingView:()=>preferences.landing,formatDistance:km=>
  preferences.units==='mi'?(Number(km)*0.621371).toFixed(0)+' mi':Number(km).toFixed(0)+' km'});
}
