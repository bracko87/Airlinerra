/** Select an existing company layout and book its refit in one owner-confirmed action. */
import {companyCabinChoices,configurationCostPreview} from './aircraft-configuration-options.mjs';
const dollars=n=>Number.isFinite(n)&&n>=0?'$'+new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(n):'Not available';
export function refitWindow(date,time){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||!/^\d{2}:\d{2}$/.test(time||''))return null;
 const start=new Date(date+'T'+time+':00Z');
 if(!Number.isFinite(start.getTime())||start.toISOString().slice(0,16)!==date+'T'+time)return null;
 return {startUtc:start.toISOString(),endUtc:new Date(start.getTime()+48*3600000).toISOString()};
}
export function createAircraftConfigurationDialog({doc,getAirline,getAircraft,getFleetClient,onSaved,onRoutes}={}){
 if(!doc?.getElementById||typeof getAirline!=='function'||typeof getAircraft!=='function'||typeof getFleetClient!=='function')throw Error('Aircraft dialog requires live owner readers');
 const $=id=>doc.getElementById(id),dialog=$('fleet-configuration-dialog');
 if(!dialog)return Object.freeze({open:async()=>false,close:()=>{},destroy:()=>{}});
 const choice=$('fleet-configuration-choice'),site=$('fleet-configuration-facility'),date=$('fleet-configuration-date'),time=$('fleet-configuration-time'),confirm=$('fleet-configuration-confirm'),closeButton=$('fleet-configuration-close');
 const warning=$('fleet-configuration-replacement-warning'),ack=$('fleet-configuration-acknowledge');
 const conflicts=$('fleet-configuration-conflicts'),routeList=$('fleet-configuration-conflict-routes'),routesButton=$('fleet-configuration-go-routes');
 let sequence=0,context=null,ownerId=null,aircraftId=null,busy=false,request=null,gameNow=null,released=false;
 let availability=null,availabilityVersion=0,checking=false;
 const requiresAcknowledgement=selected=>selected?.sameAsInstalled===true&&(context?.conditionPct==null||context.conditionPct>80);
 const say=(id,message)=>{const target=$(id);if(target){target.textContent=message;if(id==='fleet-configuration-load-status')target.hidden=!message;}};
 const listOption=(root,value,text,disabled=false)=>{const item=doc.createElement('option');item.value=value;item.textContent=text;item.disabled=disabled;root.append(item);};
 const isSame=()=>ownerId&&ownerId===getAirline()?.id&&aircraftId===getAircraft()?.id&&dialog.open;
 const reset=()=>{++sequence;++availabilityVersion;availability=null;checking=false;if(conflicts)conflicts.hidden=true;context=null;ownerId=null;aircraftId=null;busy=false;request=null;gameNow=null;released=false;if(confirm)confirm.disabled=true;if(ack)ack.checked=false;if(warning)warning.hidden=true;};
 const close=()=>{if(busy)return;if(dialog.open)dialog.close();reset();};
 const row=(label,value)=>{const entry=doc.createElement('div');entry.className='fleet-detail-row';const title=doc.createElement('span');title.textContent=label;const detail=doc.createElement('strong');detail.textContent=value;entry.append(title,detail);return entry;};
 const current=()=>{
  const selected=context?.choices.find(c=>c.key===choice?.value),chosenSite=context?.sites.find(s=>s.airportKey+'|'+(s.providerKey||'')===site?.value);
  const installedSeats=['economy','premium','business','first'].reduce((n,k)=>n+Number(context?.installed?.[k]||0),0);
  return {selected,chosenSite,quote:configurationCostPreview(selected,chosenSite,installedSeats),window:refitWindow(date?.value,time?.value)};
 };
 const stamp=x=>Number.isFinite(Date.parse(x))?new Date(x).toISOString().slice(0,16).replace('T',' ')+' UTC':'Unknown time';
 const showAvailability=(result,message='')=>{
  if(!conflicts)return;
  conflicts.hidden=!result&&!message;
  if(routeList)routeList.replaceChildren();
  if(routesButton)routesButton.hidden=true;
  if(!result){say('fleet-configuration-conflict-heading','Checking availability');say('fleet-configuration-conflict-message',message);return;}
  if(result.available===true){conflicts.hidden=true;return;}
  say('fleet-configuration-conflict-heading','Refit cannot be booked');
  const proof=result.slotEvidence||{},first=proof.firstConflict,assignments=Array.isArray(result.activeRoutes)?result.activeRoutes:[];
  let reason;
  if(first)reason='A flight or its turnaround overlaps the selected 48-hour window. Reassign or reschedule the affected routes, or select a different start time.';
  else if(proof.slotClear===false)reason='The selected window is not verified free of flight commitments. Review the aircraft timetable and route assignments.';
  else if(assignments.length)reason='The selected window is clear, but this aircraft still has active routes. Reassign or close them before changing the cabin, so existing passenger capacity and bookings remain valid.';
  else if(result.otherBooking===true)reason='This aircraft already has a maintenance, relocation or storage reservation. Complete or cancel that commitment before booking a refit.';
  else if(result.status==='aircraft_not_eligible_for_refit')reason='This aircraft is not eligible for a cabin refit in its current fleet or ownership status.';
  else if(result.status==='invalid_maintenance_start')reason='Choose a future start date within the next seven game days.';
  else reason=message||'Availability could not be verified. Check the aircraft schedule and try again.';
  say('fleet-configuration-conflict-message',reason+' No flights have been cancelled.');
  const add=label=>{if(routeList){const li=doc.createElement('li');li.textContent=label;routeList.append(li);}};
  if(first)add(String(first.flightNumber||'Scheduled flight')+' · '+stamp(first.flightDepartureUtc)+' – '+stamp(first.flightArrivalUtc)+' · turnaround '+String(first.groundBufferMinutes||45)+' min');
  if(Number(proof.overlappingRecurringFlights)>1)add(String(proof.overlappingRecurringFlights)+' recurring flight conflicts in total');
  if(Number(proof.overlappingDatedFlights)>0)add(String(proof.overlappingDatedFlights)+' dated flight commitments overlap');
  if(assignments.length){add('Assigned routes: '+assignments.map(r=>String(r.flightNumber||'Route')).join(', '));if(routesButton)routesButton.hidden=false;}
 };
 const preview=()=>{
  const holder=$('fleet-configuration-preview');if(!holder)return;holder.replaceChildren();if(confirm)confirm.disabled=true;
  if(!context||!isSame())return;
  const {selected,chosenSite,quote,window}=current();
  const requiresAck=requiresAcknowledgement(selected);
  if(warning)warning.hidden=!requiresAck;
  if(requiresAck)say('fleet-configuration-replacement-message',context.conditionPct==null?'The condition of the current seats is not verified. Replacing the same layout will incur the full refit cost.': 'The current seats are still in good condition ('+context.conditionPct.toFixed(2)+'%). Replacing them with the same configuration will incur the full refit cost and reset seat condition to 100%. Are you sure?');
  if(!quote.valid){holder.append(row('Layout',quote.message));return;}
  holder.append(row('Total passenger seats',String(quote.seatCount)),row('Cabin space used',quote.spacePct+'%'),row('Extra row legroom',quote.extraLegroomCm+' cm'),row('Cabin comfort',quote.comfortRating+'/100'),row('New seat equipment',dollars(quote.equipmentUsd)),row('Removal + installation',dollars(quote.labourCostUsd)),row('Refit total (estimate)',dollars(quote.indicativeTotalUsd)),row('Refit downtime','48 hours'));
  const validTime=window&&Number.isFinite(gameNow)&&Date.parse(window.startUtc)>=gameNow+60000&&Date.parse(window.startUtc)<=gameNow+7*86400000;
  say('fleet-configuration-slot-status',window?'Unavailable from '+window.startUtc.slice(0,16).replace('T',' ')+' until '+window.endUtc.slice(0,16).replace('T',' ')+' UTC (48 hours), if booking is confirmed.':'Select a start date and time. The refit reserves 48 hours in the aircraft schedule.');
  if(!released||typeof getFleetClient()?.bookCabinRefit!=='function')say('fleet-configuration-feedback','You can check availability here. Actual refit booking requires the deployed game.');
  if(confirm)confirm.disabled=busy||checking||availability?.available!==true||!released||(requiresAck&&!ack?.checked)||!selected?.available||!chosenSite?.providerKey||!validTime||!Number.isFinite(quote.indicativeTotalUsd)||typeof getFleetClient()?.bookCabinRefit!=='function';
 };
 const open=async()=>{
  const airframe=getAircraft(),airline=getAirline(),client=getFleetClient();
  if(!airframe?.id||!airline?.id||typeof client?.cabinOverview!=='function'||busy)return false;
  reset();const ticket=sequence;ownerId=airline.id;aircraftId=airframe.id;
  say('fleet-configuration-aircraft-label',[airframe.manufacturer,airframe.model,airframe.registration].filter(Boolean).join(' · '));
  say('fleet-configuration-current','—');say('fleet-configuration-current-condition','—');
  say('fleet-configuration-load-status','Loading saved configurations…');say('fleet-configuration-slot-status','');say('fleet-configuration-feedback','');
  choice?.replaceChildren();site?.replaceChildren();if(choice)choice.disabled=true;if(site)site.disabled=true;
  if(date){date.replaceChildren();listOption(date,'','Select date');}if(time){time.replaceChildren();listOption(time,'','Select time');}$('fleet-configuration-preview')?.replaceChildren();
  if(!dialog.open)dialog.showModal();
  try{
   const result=await client.cabinOverview(ownerId);
   if(ticket!==sequence||!isSame())return false;
   if(result?.airlineId!==ownerId)throw Error('Different airline');
   context=companyCabinChoices(result,aircraftId);
   if(!context)throw Error('Configuration reference data unavailable');
   say('fleet-configuration-current',context.currentLabel);
   say('fleet-configuration-current-condition',context.conditionPct==null?'Not verified':context.conditionPct.toFixed(2)+'%');
   released=result.canActivateRefit===true;
   gameNow=Date.parse(result.gameNowUtc);
   if(Number.isFinite(gameNow)&&date){const startDay=Date.parse(new Date(gameNow).toISOString().slice(0,10)+'T00:00:00Z');for(let i=0;i<=7;i++){const stamp=new Date(startDay+i*86400000),key=stamp.toISOString().slice(0,10);listOption(date,key,new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).format(stamp));}}
   if(time)for(let h=0;h<24;h++)for(let m=0;m<60;m+=15){const key=String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');listOption(time,key,key);}
   for(const option of context.choices)listOption(choice,option.key,option.label+(option.available?'':' (not compatible)'),!option.available);
   choice.value=context.choices.find(x=>x.sameAsInstalled&&x.available)?.key||context.choices.find(x=>x.key!=='default'&&x.available)?.key||'default';choice.disabled=false;
   listOption(site,'','Choose approved refit facility');
   const unique=new Set();for(const refit of context.sites){const key=refit.airportKey+'|'+(refit.providerKey||'');if(unique.has(key))continue;unique.add(key);listOption(site,key,(refit.airportCode||refit.airportKey)+' · '+refit.provider);}
   if(unique.size===1)site.value=[...unique][0];site.disabled=!unique.size;
   say('fleet-configuration-load-status','');preview();return true;
  }catch{if(ticket===sequence&&isSame())say('fleet-configuration-load-status','Could not load saved aircraft configurations.');return false;}
 };
 const book=async()=>{
  if(busy||!context||!isSame()||confirm?.disabled)return;
  const {selected,chosenSite,quote,window}=current(),client=getFleetClient();
  if(!selected?.available||!chosenSite?.providerKey||!window||!client?.bookCabinRefit||availability?.available!==true)return;
  const ticket=sequence,company=ownerId,tail=aircraftId;
  const payload={airlineId:company,aircraftInventoryId:tail,layoutKey:selected.key,layoutSource:selected.source==='Saved named model configuration'?'model':selected.source==='Saved draft in this airline'?'aircraft':'default',airportKey:chosenSite.airportKey,providerKey:chosenSite.providerKey,startUtc:window.startUtc,expectedCostUsd:quote.indicativeTotalUsd,confirmHealthyReplacement:ack?.checked===true};
  const key=JSON.stringify(payload),id=request?.key===key?request.id:globalThis.crypto?.randomUUID?.();
  if(!id){say('fleet-configuration-feedback','Secure request ID unavailable.');return;}
  request={key,id};busy=true;confirm.disabled=true;for(const e of [choice,site,date,time,closeButton,ack])if(e)e.disabled=true;
  say('fleet-configuration-feedback','Confirming aircraft refit…');
  try{
   const result=await client.bookCabinRefit({...payload,requestId:id});
   if(ticket!==sequence||!isSame())return;
   if(result?.status!=='scheduled'||result.created!==true||result.airlineId!==company||result.aircraftInventoryId!==tail||Date.parse(result.startUtc)!==Date.parse(window.startUtc)||Date.parse(result.endUtc)!==Date.parse(window.endUtc)||!result.jobId){
    const messages={active_routes_require_closure:'Active routes are still assigned. Open My routes and reassign or close them before booking this refit.',maintenance_relocation_required:'The aircraft must be at the selected facility first. Arrange relocation before booking.',maintenance_flight_conflict:'The selected dates conflict with scheduled flights or ground time. Choose another period.',provider_capacity_unavailable:'The facility is fully booked at this time. Choose another date or facility.',aircraft_already_booked_for_maintenance:'This aircraft already has a maintenance reservation.',game_maintenance_insufficient_funds:'The airline has insufficient available funds.',price_changed:'The price has changed. Reopen this window to review the new estimate.',invalid_maintenance_start:'Choose a future start date within the next seven game days.',layout_already_installed:'This configuration is already installed.',healthy_seat_replacement_confirmation_required:'The seats are still in good condition. Confirm replacement before continuing.'};
    say('fleet-configuration-feedback',messages[result?.status]||'Refit not confirmed: '+String(result?.status||'unverified response').replaceAll('_',' ')+'.');
    if(['active_routes_require_closure','maintenance_flight_conflict'].includes(result?.status)){availability=null;void checkAvailability();}return;
   }
   say('fleet-configuration-feedback','Aircraft configuration change confirmed. Unavailable until '+window.endUtc.slice(0,16).replace('T',' ')+' UTC.');request=null;released=false;onSaved?.();
  }catch{if(ticket===sequence&&isSame())say('fleet-configuration-feedback','Booking result could not be verified. Retry the same selection to check the original request.');}
  finally{if(ticket===sequence){busy=false;for(const e of [choice,site,date,time,closeButton,ack])if(e)e.disabled=false;if(released)preview();else confirm.disabled=true;}}
 };
 const checkAvailability=async()=>{
  const ticket=++availabilityVersion,client=getFleetClient(),window=current().window;
  availability=null;checking=false;if(conflicts)conflicts.hidden=true;
  preview();
  if(!context||!isSame()||!window)return;
  const start=Date.parse(window.startUtc);
  if(!Number.isFinite(gameNow)||start<gameNow+60000||start>gameNow+7*86400000){showAvailability({available:false},'Choose a future start within the next seven game days.');return;}
  if(typeof client?.cabinRefitAvailability!=='function'){showAvailability({available:false},'The schedule availability service is unavailable.');return;}
  checking=true;showAvailability(null,'Checking the aircraft schedule and turnaround times…');preview();
  try{
   const r=await client.cabinRefitAvailability({airlineId:ownerId,aircraftInventoryId:aircraftId,startUtc:window.startUtc});
   if(ticket!==availabilityVersion||!isSame())return;
   if(r?.airlineId!==ownerId||r.aircraftInventoryId!==aircraftId||Date.parse(r.startUtc)!==start||typeof r.available!=='boolean'||r.readOnly!==true)throw Error('Invalid availability response');
   availability=r;showAvailability(r);
   if(r.available)say('fleet-configuration-slot-status','48-hour schedule window verified clear: '+stamp(window.startUtc)+' – '+stamp(window.endUtc)+'.');
  }catch{if(ticket===availabilityVersion&&isSame())showAvailability({available:false},'The aircraft schedule could not be verified. Change the date or retry.');}
  finally{if(ticket===availabilityVersion&&isSame()){checking=false;preview();if(availability?.available)say('fleet-configuration-slot-status','48-hour schedule window verified clear: '+stamp(window.startUtc)+' – '+stamp(window.endUtc)+'.');}}
 };
 const changed=()=>{if(busy)return;request=null;if(ack)ack.checked=false;say('fleet-configuration-feedback','');preview();};
 const changedDate=()=>{changed();void checkAvailability();};
 const openRoutes=()=>{if(!busy){close();onRoutes?.();}};
 routesButton?.addEventListener('click',openRoutes);
 const acknowledged=()=>{if(!busy){request=null;preview();}};
 ack?.addEventListener('change',acknowledged);
 const preventClose=e=>{if(busy)e.preventDefault();};
 for(const e of [choice,site])e?.addEventListener('change',changed);
 for(const e of [date,time])e?.addEventListener('change',changedDate);
 confirm?.addEventListener('click',book);closeButton?.addEventListener('click',close);dialog.addEventListener('cancel',preventClose);dialog.addEventListener('close',reset);
 return Object.freeze({open,close,destroy:()=>{close();ack?.removeEventListener('change',acknowledged);routesButton?.removeEventListener('click',openRoutes);for(const e of [choice,site])e?.removeEventListener('change',changed);for(const e of [date,time])e?.removeEventListener('change',changedDate);confirm?.removeEventListener('click',book);closeButton?.removeEventListener('click',close);dialog.removeEventListener('cancel',preventClose);dialog.removeEventListener('close',reset);}});
}
