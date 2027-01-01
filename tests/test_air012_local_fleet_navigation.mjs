import test from 'node:test';
import assert from 'node:assert/strict';
import {SCHEDULE_SQL,LOCAL_AIRCRAFT_HISTORY_SQL,LOCAL_TRANSFER_CALENDAR_SQL,createFlightScheduleHandler} from '../server/flight-schedule-service.mjs';
import {createLiveReadOnlyPreviewHandler} from '../website/dev-scripts/real-player-read-gateway.mjs';
const a='00000000-0000-4000-8000-000000000003',p='00000000-0000-4000-8000-000000000004',id='00000000-0000-4000-8000-000000000005';
const origin='http://localhost:5188',path='/api/v1/player/flight-schedule-drafts',token='verified-token-1234567';
const req=body=>new Request(origin+path,{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
test('isolated gateway reads transfer calendar and completed transfer history without hosted fallback',async()=>{
 const calls=[];const database={connect:async()=>({query:async(sql,args)=>{
 calls.push(sql);
 if(sql===SCHEDULE_SQL.owner){assert.deepEqual(args,[a,p]);return {rowCount:1,rows:[{}]};}
 if(sql===SCHEDULE_SQL.fleet||sql===SCHEDULE_SQL.aircraftCalendar)return {rows:[]};
 if(sql===LOCAL_TRANSFER_CALENDAR_SQL){assert.deepEqual(args,[a,p]);return {rows:[{kind:'transfer',status:'automatic plan — estimate'},{kind:'transfer',status:'manually confirmed — estimate'}]};}
 if(sql===LOCAL_AIRCRAFT_HISTORY_SQL){assert.deepEqual(args,[p,a,id]);return {rowCount:1,rows:[{aircraftInventoryId:id,completedCount:1,settledCount:1,averageCostUsd:'1000',flights:[{movementLabel:'Aircraft transfer',costUsd:'1000'}]}]};}
 throw Error('unexpected query');
 },release(){}})};
 const handler=createFlightScheduleHandler({verifyUserToken:async()=>({user:{id:p}}),database,localWorld1ReadOnly:true});
 const gateway=createLiveReadOnlyPreviewHandler({localScheduleHandler:handler,localWorld1Handler:async()=>Response.json({error:'Unsupported'},{status:404}),fetchImpl:()=>{throw Error('Hosted fallback prohibited');}});
 const calendar=await gateway(req({action:'aircraft-calendar',airlineId:a}));assert.equal(calendar.status,200);assert.equal((await calendar.json()).events.length,2);
 const history=await gateway(req({action:'aircraft-history',airlineId:a,aircraftInventoryId:id}));assert.equal(history.status,200);assert.equal((await history.json()).flights[0].costUsd,'1000');
 assert.ok(calls.includes(LOCAL_AIRCRAFT_HISTORY_SQL));assert.ok(!calls.includes(SCHEDULE_SQL.aircraftHistory));
 assert.equal((await gateway(req({action:'list',airlineId:a}))).status,404);
});
test('local SQL retains verified movement and owner predicates',()=>{
 assert.match(LOCAL_AIRCRAFT_HISTORY_SQL,/owner_player_id=\$1::uuid/);assert.match(LOCAL_AIRCRAFT_HISTORY_SQL,/expense_ledger_id/);assert.match(LOCAL_AIRCRAFT_HISTORY_SQL,/arrived_aircraft_usage_receipts/);
 assert.doesNotMatch(SCHEDULE_SQL.aircraftHistory,/acquisition_ferry_leg_id/);
 assert.match(LOCAL_TRANSFER_CALENDAR_SQL,/owner_player_id=\$2::uuid/);assert.match(LOCAL_TRANSFER_CALENDAR_SQL,/waiting_for_operating_window/);
});

import {readFileSync} from 'node:fs';
test('fleet profile places the single transfer panel immediately before maintenance',()=>{
 const source=readFileSync(new URL('../website/airline-workspace.mjs',import.meta.url),'utf8');
 assert.equal((source.match(/id="fleet-transfer-plan"/g)||[]).length,1);
 assert.ok(source.indexOf('id="fleet-flight-history"')<source.indexOf('id="fleet-transfer-plan"'));
 assert.ok(source.indexOf('id="fleet-transfer-plan"')<source.indexOf('id="fleet-maintenance-preview"'));
 assert.match(source,/row\.dataset\.fleetAircraftOpen/);assert.match(source,/fleet-row-menu-panel/);assert.match(source,/menuButton\('Rename',true\)/);
});

test('transfer-only calendar stays available when commercial calendar has schema drift',async()=>{
 const database={connect:async()=>({query:async(sql)=>{
  if(sql===SCHEDULE_SQL.owner)return {rowCount:1,rows:[{}]};
  if(sql===LOCAL_TRANSFER_CALENDAR_SQL)return {rows:[{kind:'transfer',startUtc:'2027-01-16T05:00:00Z'}]};
  if(sql===SCHEDULE_SQL.fleet)throw Object.assign(Error('schema mismatch'),{code:'42703'});
  throw Error('unexpected query');
 },release(){}})};
 const handler=createFlightScheduleHandler({verifyUserToken:async()=>({user:{id:p}}),database,localWorld1ReadOnly:true});
 const gateway=createLiveReadOnlyPreviewHandler({localScheduleHandler:handler,localWorld1Handler:async()=>Response.json({error:'Unsupported'},{status:404}),fetchImpl:()=>{throw Error('Hosted fallback prohibited');}});
 const resp=await gateway(req({action:'aircraft-calendar',airlineId:a}));
 assert.equal(resp.status,200);const payload=await resp.json();
 assert.equal(payload.commercialCalendarAvailable,false);
 assert.equal(payload.events[0].kind,'transfer');
 assert.equal(payload.events[0].startUtc,'2027-01-16T05:00:00Z');
});
test('booking uses persisted quote and per-leg times, not removed embedded quote',()=>{
 assert.match(LOCAL_TRANSFER_CALENDAR_SQL,/CASE i\.quote->>'status'/);
 assert.doesNotMatch(LOCAL_TRANSFER_CALENDAR_SQL,/hybrid_review->'quote'/);
 assert.match(LOCAL_TRANSFER_CALENDAR_SQL,/legSchedule/);
 const sql=readFileSync(new URL('../server/sql/review-air-011-hybrid-transfer.sql',import.meta.url),'utf8');
 assert.match(sql,/hybrid_planning_deadline_at=o\.created_at\+interval '24 hours'/);
 assert.match(sql,/greatest\(i\.available_for_transfer_at,airlinerra_game\.section9_verified_world_instant_v1\(\)\)/);
 assert.match(sql,/legSchedule/);
 assert.match(sql,/aircraft_not_ready_for_transfer/); // native reservation still enforces handover
});
test('profile polling is scoped and transfer detail follows booking controls',()=>{
 const source=readFileSync(new URL('../website/airline-workspace.mjs',import.meta.url),'utf8');
 assert.ok(source.indexOf('id="fleet-transfer-confirm"')<source.indexOf('class="fleet-transfer-info"'));
 assert.match(source,/beforeHandover\?'Book transfer'/);
 assert.match(source,/panel\.style\.left/);
 const css=readFileSync(new URL('../website/player-app.css',import.meta.url),'utf8');
 assert.match(css,/fleet-row-menu-panel\{position:fixed/);
 assert.match(css,/down-menu-trigger\{box-sizing:border-box;min-height:32px;height:32px/);
});
