import test from 'node:test';
import assert from 'node:assert/strict';
import {validateFlightSchedulePayload,createFlightScheduleHandler,SCHEDULE_SQL}
 from '../server/flight-schedule-service.mjs';
import {createFlightScheduleClient} from '../website/flight-schedule-client.mjs';
import {createSection9RouteDetails} from '../website/section9-route-details.mjs';

const U='11111111-1111-4111-8111-111111111111';
const A='22222222-2222-4222-8222-222222222222';
const S='44444444-4444-4444-8444-444444444444';
const bearer='m'.repeat(48);
const request=body=>new Request('https://hwllkabgzaynalahvkpz.supabase.co/functions/v1/airlinerra-flight-schedule-drafts',{
 method:'POST',headers:{origin:'https://airlinerra.com',
  'x-airlinerra-route':'/api/v1/player/flight-schedule-drafts',
  'content-type':'application/json',authorization:'Bearer '+bearer},
 body:JSON.stringify(body)
});
const api=query=>createFlightScheduleHandler({
 verifyUserToken:async()=>({user:{id:U},error:null}),
 database:{connect:async()=>({query,release(){}})}
});
test('only authenticated schedule, valid month, and exact preview fields allowed',()=>{
 const valid={action:'demand-preview',airlineId:A,scheduleId:S,month:7};
 assert.equal(validateFlightSchedulePayload(valid),true);
 for(const body of [
  {...valid,month:0},{...valid,month:13},{...valid,month:6.5},
  {...valid,requestedPlayerId:U},{...valid,scheduleId:'unowned'}
 ])assert.equal(validateFlightSchedulePayload(body),false);
});
test('Section 9 read-only API forwards verified owner identity to database',async()=>{
 const result={scheduleId:S,status:'draft_market_estimate',
  market:{directPassengersPerDay:100},connections:{inbound:[],outbound:[]},
  passengersAllocated:false,flightActivationAllowed:false};
 const handler=api(async(sql,args)=>{
  assert.equal(sql,SCHEDULE_SQL.demandPreview);
  assert.deepEqual(args,[U,A,S,7]);
  return {rowCount:1,rows:[{result}]};
 });
 const response=await handler(request({action:'demand-preview',airlineId:A,scheduleId:S,month:7}));
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),result);
 assert.equal(response.headers.get('cache-control'),'no-store');
});
test('database owner denial is not converted into a successful forecast',async()=>{
 const handler=api(async()=>{throw Object.assign(Error('SECTION9_ROUTE_NOT_OWNED'),{code:'42501'});});
 const response=await handler(request({action:'demand-preview',airlineId:A,scheduleId:S,month:7}));
 assert.equal(response.status,403);
});
test('browser passes only schedule identity and month, never player ID',async()=>{
 let posted;
 const client=createFlightScheduleClient({
  auth:{getAccessToken:async()=>bearer},origin:'https://airlinerra.com',
  fetchImpl:async(_url,options)=>{posted=JSON.parse(options.body);
   return Response.json({status:'draft_market_estimate',market:{},connections:{}});}
 });
 await client.demandPreview({airlineId:A,scheduleId:S,month:11});
 assert.deepEqual(posted,{action:'demand-preview',airlineId:A,scheduleId:S,month:11});
});

function element(tag){
 return {tag,id:'',textContent:'',value:'',children:[],listeners:{},
  append(...nodes){this.children.push(...nodes)},
  replaceChildren(...nodes){this.children=[...nodes]},
  addEventListener(type,cb){this.listeners[type]=cb}};
}
const textOf=el=>[String(el.textContent||''),...(el.children||[]).map(textOf)].join(' ');

const connectionReply={status:'verified_route_connections',readOnly:true,scheduleId:S,maximumMinutes:480,windowDays:7,targetCount:1,inboundMinimumMinutes:55,outboundMinimumMinutes:65,connections:[
 {direction:'inbound',flightNumber:'PA200',airlineName:'Partner',ownAirline:false,originCode:'BER',destinationCode:'HAM',departureUtc:'2026-12-07T08:00:00Z',arrivalUtc:'2026-12-07T09:40:00Z',targetDepartureUtc:'2026-12-07T11:00:00Z',targetArrivalUtc:'2026-12-07T12:00:00Z',transferMinutes:80},
 {direction:'outbound',flightNumber:'PA300',airlineName:'Own airline',ownAirline:true,originCode:'FRA',destinationCode:'VIE',departureUtc:'2026-12-07T13:30:00Z',arrivalUtc:'2026-12-07T15:00:00Z',targetDepartureUtc:'2026-12-07T11:00:00Z',targetArrivalUtc:'2026-12-07T12:00:00Z',transferMinutes:90}
]};
test('actual connections are owner scoped and contain no browser-provided times or airlines',async()=>{
 const payload={action:'route-connections',airlineId:A,scheduleId:S};
 assert.equal(validateFlightSchedulePayload(payload),true);
 assert.equal(validateFlightSchedulePayload({...payload,month:7}),false);
 let calls=0;
 const handler=api(async(sql,args)=>{
  calls++;
  if(sql===SCHEDULE_SQL.owner){assert.deepEqual(args,[A,U]);return {rowCount:1,rows:[{id:A}]};}
  assert.equal(sql,SCHEDULE_SQL.routeConnections);assert.deepEqual(args,[U,A,S]);
  return {rowCount:1,rows:[{result:connectionReply}]};
 });
 const response=await handler(request(payload));
 assert.equal(response.status,200);assert.deepEqual(await response.json(),connectionReply);assert.equal(calls,2);
 const denied=await api(async()=>({rowCount:0,rows:[]}))(request(payload));
 assert.equal(denied.status,403);
 assert.match(SCHEDULE_SQL.routeConnections,/interval '8 hours'/);
 assert.match(SCHEDULE_SQL.routeConnections,/left_approved_at IS NOT NULL AND ag.right_approved_at IS NOT NULL/);
 assert.match(SCHEDULE_SQL.routeConnections,/s\.operationally_verified/);
 assert.match(SCHEDULE_SQL.routeConnections,/minimum_transfer_minutes/);
});
test('Route Details shows actual connections last and no removed forecast or redundant fares',async()=>{
 const host=element('div'),doc={createElement:element,createTextNode:value=>({textContent:value})};
 let requestArgs;
 const route={flightNumber:'PA100',from:{key:'OURAIRPORTS:2214',name:'Hamburg',code:'HAM',countryIso:'DE'},
  to:{key:'OURAIRPORTS:2212',name:'Frankfurt',code:'FRA',countryIso:'DE'},aircraftLabel:'YU-ALX · PASSENGER-BASE',
  operation:{departureStand:'remote',arrivalStand:'terminal',service:{onboard:'basic',baggage:'standard',cargo:'none'}},
  schedule:[{day:0,time:'12:00'}],referenceDepartureUtc:'2026-11-09T11:00:00Z',referenceArrivalUtc:'2026-11-09T12:00:00Z',
  serverScheduleId:S,operationallyVerified:true,serverScheduleStatus:'active'};
 const view=createSection9RouteDetails({doc,host,getRoutes:()=>[route],
  getServer:()=>({connected:true,airline:{id:A},scheduler:{routeConnections:async args=>{
   requestArgs=args;return {...connectionReply,connections:[...connectionReply.connections,
    {...connectionReply.connections[0],flightNumber:'TOO-SHORT',transferMinutes:54},
    {...connectionReply.connections[1],flightNumber:'TOO-LONG',transferMinutes:481}]};
  }}})});
 await view.open(0);
 const output=textOf(host);
 assert.deepEqual(requestArgs,{airlineId:A,scheduleId:S});
 assert.match(output,/PA100/);assert.match(output,/Hamburg/);
 assert.match(output,/YU-ALX/);assert.doesNotMatch(output,/PASSENGER-BASE|Preferred launch|Reference arrival|Market forecast month|Saved pricing and onboard options/);
 assert.match(output,/Route distance/);assert.match(output,/Remote/);assert.match(output,/Terminal/);
 const walk=node=>[node,...(node.children||[]).flatMap(walk)];
 const flags=walk(host).filter(node=>node.tag==='img'&&node.className==='route-summary-flag');
 assert.equal(flags.length,2);
 assert.match(output,/Origin – inbound connections/);assert.match(output,/PA200/);
 assert.match(output,/Destination – outbound connections/);assert.match(output,/PA300/);
 assert.match(output,/Partner \(Interline\)/);assert.match(output,/Own airline \(Own\)/);
 assert.doesNotMatch(output,/TOO-SHORT|TOO-LONG/);
 assert.ok(host.children.at(-1).className.includes('route-connection-section'));
});

const rightsRequest={airlineId:A,originAirportKey:'OURAIRPORTS:2214',destinationAirportKey:'OURAIRPORTS:2212'};
const rightsReply={...rightsRequest,status:'verified_route_rights_scope',readOnly:true,flightActivated:false,homeIso:'RS',originIso:'HR',destinationIso:'RS',passengerAllowed:true,passengerDecision:'L1_HOME_MARKET_ROUTE',licence:1,cargoLicenceAuthorized:false,cargoDecision:'CARGO_SERVICE_NOT_APPROVED',competingAirlines:0,competingRoutes:0};
test('current direct traffic rights query is owner-scoped and rejects browser decisions',async()=>{
 const payload={...rightsRequest,action:'route-rights-status'};
 assert.equal(validateFlightSchedulePayload(payload),true);
 assert.equal(validateFlightSchedulePayload({...payload,passengerAllowed:true}),false);
 assert.equal(validateFlightSchedulePayload({...payload,destinationAirportKey:payload.originAirportKey}),false);
 const handler=api(async(sql,args)=>{
  if(sql===SCHEDULE_SQL.owner){assert.deepEqual(args,[A,U]);return {rowCount:1,rows:[{id:A}]};}
  assert.equal(sql,SCHEDULE_SQL.routeRightsStatus);assert.deepEqual(args,[U,A,payload.originAirportKey,payload.destinationAirportKey]);
  return {rowCount:1,rows:[{result:rightsReply}]};
 });
 const response=await handler(request(payload));assert.equal(response.status,200);assert.deepEqual(await response.json(),rightsReply);
 const denied=await api(async()=>({rowCount:0,rows:[]}))(request(payload));assert.equal(denied.status,403);
 assert.match(SCHEDULE_SQL.routeRightsStatus,/section9_game_route_licence_scope_v1/);
 assert.match(SCHEDULE_SQL.routeRightsStatus,/licence3_cargo_flight_scope_v1/);
 assert.match(SCHEDULE_SQL.routeRightsStatus,/s\.id/);
});
test('passenger and cargo direct rights remain distinct, advanced rights never auto-granted',async()=>{
 const {verifiedRouteRights,serviceTrafficDecisions,trafficRightDisplayState,renderServiceTrafficRights}=await import('../website/route-traffic-rights.mjs');
 assert.equal(verifiedRouteRights({...rightsReply,airlineId:S},rightsRequest),null);
 assert.equal(verifiedRouteRights({...rightsReply,flightActivated:true},rightsRequest),null);
 assert.deepEqual(serviceTrafficDecisions(rightsReply,'passenger'),[{number:4,sourceVerified:true,status:'granted'}]);
 assert.deepEqual(serviceTrafficDecisions(rightsReply,'cargo'),[{number:4,sourceVerified:true,status:'denied'}]);
 const pending={...rightsReply,passengerAllowed:false,passengerDecision:'L2_NEEDS_DIRECTED_ROUTE_QUOTA_CHECK'};
 assert.equal(serviceTrafficDecisions(pending,'passenger')[0].status,'unverified');
 for(const number of [1,2,5,6,8])assert.equal(trafficRightDisplayState(number,{...rightsReply,verifiedDecisions:serviceTrafficDecisions(rightsReply,'passenger')}),'inapplicable');
 const make=tag=>({...element(tag),attributes:{},setAttribute(name,value){this.attributes[name]=value;},showModal(){this.open=true;},close(){this.open=false;}});
 const host=make('div');renderServiceTrafficRights({createElement:make},host,{reply:rightsReply});
 const passenger=host.children[0].children[1].children,cargo=host.children[1].children[1].children;
 assert.equal(passenger.length,9);assert.equal(cargo.length,9);
 assert.equal(passenger[3].attributes['data-right-status'],'approved');
 assert.equal(cargo[3].attributes['data-right-status'],'denied');
 passenger[3].listeners.click();const dialog=host.children.find(n=>n.tag==='dialog');assert.equal(dialog.open,true);assert.match(textOf(dialog),/L1 HOME MARKET ROUTE/);
});
test('next-flight maintenance uses server-selected occurrences and owner scope',async()=>{
 const payload={action:'route-maintenance-readiness',airlineId:A,scheduleId:S};
 assert.equal(validateFlightSchedulePayload(payload),true);
 assert.equal(validateFlightSchedulePayload({...payload,departureUtc:'2026-12-09T12:00:00Z'}),false);
 const result={status:'route_maintenance_readiness',readOnly:true,flightActivated:false,scheduleId:S,today:{readOnly:true},flightWindow:{readOnly:true,flightActivated:false,dispatchApproved:false}};
 const response=await api(async(sql,args)=>{
  if(sql===SCHEDULE_SQL.owner)return {rowCount:1,rows:[{id:A}]};
  assert.equal(sql,SCHEDULE_SQL.routeMaintenanceReadiness);assert.deepEqual(args,[U,A,S]);return {rowCount:1,rows:[{result}]};
 })(request(payload));assert.equal(response.status,200);
 assert.match(SCHEDULE_SQL.routeMaintenanceReadiness,/section9_owned_game_maintenance_flight_window_v1/);
 assert.match(SCHEDULE_SQL.routeMaintenanceReadiness,/section9_owned_game_maintenance_due_v1/);
 assert.match(SCHEDULE_SQL.routeMaintenanceReadiness,/o\.booking_status='open'/);
});
test('commercial next departure and calendar conflicts use exact verified occurrence',async()=>{
 const {nextCommercialOccurrence,aircraftCalendarReadiness,estimateBreakEvenLoad}=await import('../website/section9-route-details.mjs');
 const flight={departureUtc:'2026-12-09T12:00:00Z',arrivalUtc:'2026-12-09T13:04:00Z',bookedSeats:18,capacity:125,bookingStatus:'open',reservedTicketRevenueUsd:1422};
 const window={status:'operating_booking_window',readOnly:true,scheduleId:S,occurrences:[{...flight,bookingStatus:'closed'},flight]};
 assert.equal(nextCommercialOccurrence(window,S),flight);
 assert.equal(nextCommercialOccurrence({...window,scheduleId:A},S),null);
 const event={aircraftInventoryId:A,kind:'flight',label:'PA102',startUtc:flight.departureUtc,arrivalUtc:flight.arrivalUtc,endUtc:'2026-12-09T13:54:00Z',turnaroundMinutes:50,status:'open'};
 const conflict={aircraftInventoryId:A,kind:'maintenance',startUtc:'2026-12-09T13:30:00Z',endUtc:'2026-12-09T14:30:00Z',status:'scheduled'};
 const calendar={status:'verified_aircraft_calendar',readOnly:true,fleet:[{id:A,fleetStatus:'in_service'}],events:[event,conflict,{...conflict,status:'cancelled'}]};
 const ready=aircraftCalendarReadiness(calendar,A,{flightNumber:'PA102'},flight);
 assert.equal(ready.match,event);assert.deepEqual(ready.conflicts,[conflict]);
 assert.equal(aircraftCalendarReadiness(calendar,A,{flightNumber:'PA999'},flight).conflicts,null);
 assert.equal(estimateBreakEvenLoad({estimatedDirectProfitUsd:-4000,passengerCapacity:125},{estimatedDirectProfitUsd:4000,passengerCapacity:125}),'≈ 50% (direct estimate)');
 assert.equal(estimateBreakEvenLoad(null,{estimatedDirectProfitUsd:4000,passengerCapacity:125}),'Unavailable');
});
