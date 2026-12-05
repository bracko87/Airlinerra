/** Read-only route-rights reference. Nine internationally recognized freedoms
 * are NOT interchangeable with licences, bilateral grants or a flight permit.
 * This UI makes NO operational authorization decision and never enables a
 * flight. No right is colored approved without an independent verified grant.
 */
export const TRAFFIC_RIGHTS=Object.freeze([
 {number:1,symbol:'↗',name:'Overflight',detail:'Fly over another country without landing; relevant to the actual airspace route.'},
 {number:2,symbol:'⛽',name:'Technical stop',detail:'Land for fuel or maintenance without picking up or setting down commercial passengers or cargo.'},
 {number:3,symbol:'⇗',name:'Outbound international',detail:'Carry traffic from the airline’s home country to a foreign country.'},
 {number:4,symbol:'⇙',name:'Inbound international',detail:'Carry traffic from a foreign country to the airline’s home country.'},
 {number:5,symbol:'⇢',name:'Beyond rights',detail:'Carry foreign-to-foreign traffic on a service linked to the airline’s home country.'},
 {number:6,symbol:'⇄',name:'Via home country',detail:'Carry traffic between foreign countries by connecting through the home country.'},
 {number:7,symbol:'⇆',name:'Foreign-to-foreign',detail:'Operate a service between two foreign countries without calling at the home country.'},
 {number:8,symbol:'↪',name:'Consecutive cabotage',detail:'Carry passengers or cargo between two points inside another country as part of an international service.'},
 {number:9,symbol:'⌂',name:'Standalone cabotage',detail:'Operate a service wholly inside a foreign country.'}
]);
/** Applicability means a possible legal question, NOT the right is granted.
 * The 1st, 2nd, 5th, 6th and 8th require intermediate legs/itinerary data
 * and cannot be inferred from one direct origin/destination airport pair.
 * Domestic home-market routes have domestic permissions separate from these.
 */
export function candidateTrafficFreedoms({homeIso,originIso,destinationIso}={}){
 const sane=x=>typeof x==='string'&&/^[A-Z]{2}$/.test(x);
 if(![homeIso,originIso,destinationIso].every(sane))return [];
 if(originIso===homeIso&&destinationIso!==homeIso)return [3];
 if(destinationIso===homeIso&&originIso!==homeIso)return [4];
 if(originIso!==homeIso&&destinationIso!==homeIso){
  if(originIso===destinationIso)return [9];
  return [7];
 }
 return [];
}
/** Traffic-right applicability and commercial activation are distinct facts.
 * Only source-verified decisions may show a check or a rights-denial cross.
 * A separate airport-admission block may show a cross over an applicable
 * right, but its label must identify the AIRPORT block, not deny that right.
 */
export function trafficRightDisplayState(number,{homeIso=null,originIso=null,
 destinationIso=null,verifiedDecisions=[],routeBlockReason=null}={}){
 const relevant=candidateTrafficFreedoms({
  homeIso,originIso,destinationIso
 }).includes(number);
 if(!relevant)return 'inapplicable';
 if(typeof routeBlockReason==='string'&&routeBlockReason.trim())
  return 'route-blocked';
 const decision=Array.isArray(verifiedDecisions)?
  verifiedDecisions.find(d=>d?.number===number&&d.sourceVerified===true):null;
 if(decision?.status==='granted')return 'approved';
 if(decision?.status==='denied')return 'denied';
 return 'unverified';
}
export function renderTrafficRightIndicators(doc,strip,legend,{
 homeIso=null,originIso=null,destinationIso=null,
 verifiedDecisions=[],routeBlockReason=null
}={}){
 if(!doc||!strip||!legend)return;
 strip.replaceChildren();legend.replaceChildren();
 for(const right of TRAFFIC_RIGHTS){
  const status=trafficRightDisplayState(right.number,{
   homeIso,originIso,destinationIso,verifiedDecisions,routeBlockReason
  });
  const label={
   inapplicable:'Not needed for this direct route',
   unverified:'Relevant; permission not yet confirmed',
   approved:'Confirmed permission for this route',
   denied:'Confirmed permission denied for this route',
   'route-blocked':'Route blocked: '+routeBlockReason+
    '. Traffic-right permission has not been decided.'
  }[status];
  const icon=doc.createElement('span');
  icon.className='route-right-icon is-'+status;
  icon.textContent=right.symbol;
  icon.title=right.name;
  icon.setAttribute('aria-label',right.name+' — '+label);
  icon.setAttribute('data-right-status',status);
  strip.append(icon);
  const row=doc.createElement('div');row.className='route-right-explanation';
  const symbol=doc.createElement('strong');
  symbol.textContent=right.symbol+' · '+right.name;
  const description=doc.createElement('p');
  description.textContent=right.detail+' '+label+'.';
  row.append(symbol,description);legend.append(row);
 }
}

/** Only canonical server scope results for this exact owner and airport pair. */
export function verifiedRouteRights(reply,request){
 if(reply?.status!=='verified_route_rights_scope'||reply.readOnly!==true||reply.flightActivated!==false||
  reply.airlineId!==request.airlineId||reply.originAirportKey!==request.originAirportKey||reply.destinationAirportKey!==request.destinationAirportKey||
  ![reply.homeIso,reply.originIso,reply.destinationIso].every(x=>typeof x==='string'&&/^[A-Z]{2}$/.test(x))||
  typeof reply.passengerAllowed!=='boolean'||typeof reply.cargoLicenceAuthorized!=='boolean')return null;
 return reply;
}
export function serviceTrafficDecisions(reply,service){
 if(!reply)return [];
 // Cargo licence scope and route scope are separate requirements. This
 // indicator is not an assertion that commercial cargo execution is released.
 const granted=reply.passengerAllowed===true&&(service==='passenger'||reply.cargoLicenceAuthorized===true);
 const pending=['L2_NEEDS_DIRECTED_ROUTE_QUOTA_CHECK','L2_TARGET_MARKET_SELECTION_REQUIRED_OR_UNAVAILABLE','AIRLINE_HOME_COUNTRY_UNVERIFIED','ORIGIN_NOT_IN_UNIFIED_CATALOGUE','DESTINATION_NOT_IN_UNIFIED_CATALOGUE','L2_MARKET_LEVEL_RULES_NOT_APPROVED','L2_ENFORCEMENT_NOT_RELEASED','L2_ISSUANCE_NOT_RELEASED'].includes(reply.passengerDecision);
 const denied=(reply.passengerAllowed===false&&!pending)||(service==='cargo'&&reply.cargoLicenceAuthorized===false);
 return candidateTrafficFreedoms(reply).map(number=>({number,sourceVerified:true,status:granted?'granted':denied?'denied':'unverified'}));
}
export function renderServiceTrafficRights(doc,host,{homeIso,originIso,destinationIso,reply=null,routeBlockReason=null,onRefresh=null}={}){
 if(!host)return;
 host.replaceChildren();
 const make=(tag,label,cls)=>{const e=doc.createElement(tag);e.textContent=label||'';if(cls)e.className=cls;return e};
 const dialog=make('dialog','','route-calculator-dialog route-rights-dialog');
 const context=reply||{homeIso,originIso,destinationIso};
 for(const service of ['passenger','cargo']){
  const row=make('div','','route-rights-service-row');
  row.append(make('strong',service==='passenger'?'Passenger':'Cargo'));
  const strip=make('div','','route-rights-icons');row.append(strip);host.append(row);
  const decisions=serviceTrafficDecisions(reply,service);
  for(const right of TRAFFIC_RIGHTS){
   const state=trafficRightDisplayState(right.number,{...context,verifiedDecisions:decisions,routeBlockReason});
   const status={approved:'Verified licence scope',denied:'Required licence or route scope not currently granted',unverified:'Permission not verified',inapplicable:[1,2,5,6,8].includes(right.number)?'Not evaluated: requires flight-path or itinerary data':'Not applicable to this direct route','route-blocked':'Airport admission blocked; route rights are separate'}[state];
   const button=make('button',right.symbol,'route-right-icon is-'+state);button.type='button';
   button.title=right.name+' — '+status;button.setAttribute('aria-label',service+' · '+right.name+' · '+status);
   button.setAttribute('data-right-status',state);
   button.addEventListener('click',()=>{
    dialog.replaceChildren();
    dialog.append(make('h3',right.number+' · '+right.name),make('p',right.detail),make('strong',status));
    dialog.append(make('p','Service: '+service+' · '+(context.homeIso||'—')+' home · '+(context.originIso||'—')+' → '+(context.destinationIso||'—')));
    if(reply&&[3,4,7,9].includes(right.number)){
     dialog.append(make('p','Route licence: '+String(reply.passengerDecision||'Unavailable').replaceAll('_',' ')));
     if(service==='cargo')dialog.append(make('p','Licence 3: '+(reply.cargoLicenceAuthorized?'Authorized':'Not authorized')+'. Cargo commercial execution is a separate release check.'));
     if(reply.market)dialog.append(make('p','Market: '+reply.market));
    }
    dialog.append(make('p','Licence scope only; aircraft, slots, airworthiness and flight activation are checked separately.','hint'));
    const actions=make('div','','dialog-action-row'),link=make('a','Licences & Permits');link.href='#licenses';link.setAttribute('data-view-link','licenses');
    link.addEventListener('click',()=>dialog.close());
    const close=make('button','Close','secondary');close.type='button';close.addEventListener('click',()=>dialog.close());
    actions.append(link,close);dialog.append(actions);dialog.showModal();
   });
   strip.append(button);
  }
 }
 if(reply&&candidateTrafficFreedoms(context).length===0&&context.homeIso===context.originIso&&context.homeIso===context.destinationIso)host.append(make('p','Domestic route scope: '+(reply.passengerAllowed?'Passenger authorized':'Passenger not authorized')+' · Cargo licence: '+(reply.cargoLicenceAuthorized?'Authorized':'Not authorized'),'hint'));
 host.append(make('p','Green: verified licence scope · Red: missing or blocked · Orange: unverified · Grey: not applicable or requires further itinerary data.','hint'),dialog);
 if(typeof onRefresh==='function'){const refresh=make('button','Refresh rights','secondary route-calculator-compact');refresh.type='button';refresh.addEventListener('click',onRefresh);host.append(refresh);}
}
