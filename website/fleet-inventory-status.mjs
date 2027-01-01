// Historical leased tails remain readable but never count as a current fleet asset.
export const isReturnedAircraft = aircraft => aircraft?.fleetStatus === 'returned_to_lessor';
export function fleetInventorySummary(fleet) {
 const rows=Array.isArray(fleet)?fleet:[];
 const current=rows.filter(a=>!isReturnedAircraft(a));
 return {owned:current.filter(a=>a?.ownershipType==='owned').length,
  leased:current.filter(a=>a?.ownershipType==='leased').length,
  current:current.length,returned:rows.length-current.length};
}
export function selectableOperationalAircraft(aircraft) {
 return typeof aircraft?.id==='string' && Number.isSafeInteger(aircraft.configurationId) &&
  aircraft.configurationId>0 && !isReturnedAircraft(aircraft);
}

export const FLEET_PAGE_SIZE=20;
export function factoryConfigurationLabel(code,useType){
 const key=String(code||'').trim();
 if(/^PASSENGER[-_ ]BASE$/i.test(key))return 'Factory default';
 if(/^CARGO[-_ ]BASE$|^GROUP\d+-\d+-CARGO$/i.test(key)&&useType==='cargo')return 'Cargo (freighter)';
 if(useType==='combi')return 'Combi (passenger + cargo)';
 return key?key.replace(/[-_]/g,' ').toLowerCase().replace(/^./,c=>c.toUpperCase()):'Not recorded';
}
export function usedAircraftMetricTone(value,metric){
 if(value==null||value===''||!Number.isFinite(Number(value))||Number(value)<0)return 'neutral';
 const n=Number(value);
 if(metric==='condition')return n>100?'neutral':n>=85?'good':n>=65?'warning':'critical';
 return n<=250?'critical':n<=1000?'warning':'good';
}
export function cleanFleetGroups(value){
 const groups=[];
 for(const raw of Array.isArray(value?.groups)?value.groups:[]){
  const name=typeof raw==='string'?raw.trim().slice(0,40):'';
  if(name&&!groups.some(g=>g.toLowerCase()===name.toLowerCase()))groups.push(name);
 }
 const assignments=Object.fromEntries(Object.entries(value?.assignments||{}).filter(([id,name])=>id&&groups.includes(name)));
 return {groups,assignments};
}
// Handover intent identifies the source, not a verified physical position.
export function acquisitionHandoverLabel(a){
 const code=a?.acquisitionTransfer?.originAirportCode;
 return a?.deliveryStatus==='awaiting_delivery'&&code?'Handover '+code+' · '+(acquisitionTransferState(a)||'Awaiting delivery'):null;
}
export function acquisitionTransferSummary(a){
 const t=a?.acquisitionTransfer;
 if(!t)return '';
 const origin=t.originAirportCode||t.originAirportKey,destination=t.destinationAirportCode||t.destinationAirportKey;
 if(!origin||!destination)return '';
 const money=v=>v==null||v===''||!Number.isFinite(Number(v))?'Not available':
  new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(v));
 return origin+' → '+destination+' · Estimated direct cost '+money(t.estimatedDirectCostUsd)+
  (t.estimatedCrewCostUsd==null?'':' (crew '+money(t.estimatedCrewCostUsd)+')')+' · Paid '+money(t.paidDirectCostUsd);
}
export function fleetLocationFilterKey(a){
 return a.locationStatus==='grounded'&&a.locationAirportKey?String(a.locationAirportKey):a.locationStatus==='in_flight'?'@flight':a.deliveryStatus==='awaiting_delivery'?(a.acquisitionTransfer?.originAirportCode?'@delivery:'+a.acquisitionTransfer.originAirportCode:'@delivery'):'@unknown';
}
export function fleetInventoryPage(fleet,filters={},assignments={},page=0){
 const search=String(filters.search||'').trim().toLowerCase();
 const rows=(Array.isArray(fleet)?fleet:[]).filter(a=>
  (!search||[a.manufacturer,a.model,a.registration,a.nickname].filter(Boolean).join(' ').toLowerCase().includes(search))&&
  (!filters.status||(acquisitionTransferState(a)||a.fleetStatus)===filters.status)&&(!filters.ownership||a.ownershipType===filters.ownership)&&
  (!filters.location||fleetLocationFilterKey(a)===filters.location)&&
  (!filters.group||(filters.group==='@ungrouped'?!Object.hasOwn(assignments,a.id):assignments[a.id]===filters.group.slice(6))));
 const pages=Math.max(1,Math.ceil(rows.length/FLEET_PAGE_SIZE));
 const current=Math.max(0,Math.min(pages-1,Number.isInteger(page)?page:0));
 return {rows:rows.slice(current*FLEET_PAGE_SIZE,(current+1)*FLEET_PAGE_SIZE),total:rows.length,pages,page:current};
}

export function acquisitionTransferState(a,now=Date.now()){
 const t=a?.acquisitionTransfer;
 if(!t?.planningStartsAt)return '';
 if(t.status==='ferry_arrived')return a.deliveryStatus==='delivered_pending_inspection'?'Delivered — inspection pending':'';
 if(t.transferPhase==='in_transfer')return 'In transfer';
 if(t.status==='ferry_reserved')return 'Transfer scheduled';
 if(a?.deliveryStatus!=='awaiting_delivery')return '';
 if(t.planningReview?.status==='blocked'||t.status==='planning_blocked')return 'Transfer blocked';
 if(now<Date.parse(t.planningStartsAt))return 'Awaiting collection';
 if(t.planningReview?.status==='waiting_for_operating_window')return 'Waiting for airport opening';
 if(t.confirmedAt||now>=Date.parse(t.planningDeadlineAt))return 'Awaiting transfer';
 return 'Transfer planning';
}
export const transferReasonLabel=reason=>({
 airport_unavailable:'Airport is not available for this transfer',
 runway_unavailable:'Runway is unsuitable',
 intermediate_stop_required:'No direct route within aircraft range',
 no_operating_window_found:'No permitted operating window found in the next 24 hours; will retry',
 airport_restrictions_or_certification:'Airport restrictions or required aircraft certification',
 insufficient_transfer_cash:'Insufficient company funds for the transfer',
 game_clock_unverified:'Game clock not verified',
 airport_time_rule:'Airport operating hours or noise curfew',
 ferry_airport_restrictions_blocked:'Airport restrictions changed before departure',
 transfer_cash_unreconciled:'Company funds must be reconciled before departure',
 transfer_locked:'Transfer is already reserved or completed',
 aircraft_not_ready_for_transfer:'Aircraft is not yet available for collection',
 destination_changed:'Destination changed; refresh the plan and confirm again',
 unknown_destination:'Airport not found',
})[reason]||String(reason||'Transfer requirements not verified').replaceAll('_',' ');
export function acquisitionTransferNotice(n){
 const airport=n.destinationCode?' to '+n.destinationCode:'';
 return (n.registration||'Aircraft')+' · '+(({
  available:'Ready for collection — choose a destination or let the transfer start automatically after 24 hours.',
  reminder:'Automatic transfer'+airport+' is due within 2 hours.',
  blocked:'Transfer'+airport+' blocked: '+transferReasonLabel(n.reason)+'. Review the aircraft transfer plan.',
  operating_window:'Transfer'+airport+' waiting for a permitted operating window.',
  scheduled:'Transfer'+airport+' scheduled.',
  departed:'Transfer'+airport+' departed.',
  arrived:'Delivered'+airport+'.',
 })[n.kind]||'Transfer updated');
}
