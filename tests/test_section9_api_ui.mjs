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
