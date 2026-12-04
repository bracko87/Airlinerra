import test from 'node:test';
import assert from 'node:assert/strict';
import {validateFlightSchedulePayload,createFlightScheduleHandler,SCHEDULE_SQL,FLIGHT_SCHEDULE_API_ROUTE} from '../server/flight-schedule-service.mjs';
import {readFile} from 'node:fs/promises';
const airlineId='00000000-0000-4000-8000-000000000001',scheduleId='00000000-0000-4000-8000-000000000002',playerId='00000000-0000-4000-8000-000000000003',occurrenceId='00000000-0000-4000-8000-000000000004',requestId='00000000-0000-4000-8000-000000000005';
const effectiveUtc='2026-12-11T15:05:00Z',quote='a'.repeat(32);
const preview={action:'route-cancellation-preview',airlineId,scheduleId,mode:'notice',occurrenceId:null};
const confirm={...preview,action:'route-cancellation-confirm',effectiveUtc,quote,requestId};
test('cancellation validation accepts four modes but rejects injected player, payment and unknown fields',()=>{
 for(const mode of ['today','flight','immediate','notice','notice3','tomorrow'])assert.equal(validateFlightSchedulePayload({...preview,mode}),true);
 assert.equal(validateFlightSchedulePayload(confirm),true);
 assert.equal(validateFlightSchedulePayload({...confirm,mode:'flight',occurrenceId}),true);
 for(const body of [{...confirm,mode:'flight'},{...confirm,occurrenceId},{...confirm,playerId},{...confirm,refundUsd:100},{...confirm,requestId:null},{...confirm,quote:'bad'},{...confirm,effectiveUtc:'2026-12-11'},{...preview,mode:'delete'}])assert.equal(validateFlightSchedulePayload(body),false);
});
function handler(result,calls,auth={user:{id:playerId}}){
 return createFlightScheduleHandler({verifyUserToken:async()=>auth,database:{connect:async()=>({query:async(sql,args)=>{calls.push({sql,args});return {rowCount:1,rows:[{result}]};},release(){}})}});
}
const request=body=>new Request('https://airlinerra.com'+FLIGHT_SCHEDULE_API_ROUTE,{method:'POST',headers:{origin:'https://airlinerra.com','x-airlinerra-route':FLIGHT_SCHEDULE_API_ROUTE,'content-type':'application/json',authorization:'Bearer '+'a'.repeat(32)},body:JSON.stringify(body)});
test('preview forwards authenticated owner, never a request key or mutation quote',async()=>{
 const calls=[];const result={status:'cancellation_preview',scheduleId,mode:'notice',confirmed:false};
 const res=await handler(result,calls)(request(preview));assert.equal(res.status,200);
 assert.deepEqual(calls,[{sql:SCHEDULE_SQL.routeCancellation,args:[playerId,airlineId,scheduleId,'notice',null,null,null,null]}]);
});
test('confirmation forwards exact quote and idempotency key and rejects mismatched success',async()=>{
 const calls=[];const result={status:'closure_scheduled',scheduleId,mode:'notice',confirmed:true};
 let res=await handler(result,calls)(request(confirm));assert.equal(res.status,200);
 assert.deepEqual(calls[0].args,[playerId,airlineId,scheduleId,'notice',null,effectiveUtc,quote,requestId]);
 res=await handler({...result,scheduleId:occurrenceId},[])(request(confirm));assert.equal(res.status,503);
 res=await handler(result,[])(request(preview));assert.equal(res.status,503);
 res=await handler({...result,confirmed:false,status:'passenger_recovery_blocked'},[])(request(confirm));assert.equal(res.status,200);assert.equal((await res.json()).confirmed,false);
 res=await handler(result,[],{user:null})(request(confirm));assert.equal(res.status,401);
});
test('local candidate has explicit isolation guard, preserves history, and retains slots through final settlement',async()=>{
 const sql=await readFile(new URL('../server/sql/player_route_cancellation_local_candidate.sql',import.meta.url),'utf8');
 assert.match(sql,/current_database\(\)<>'airlinerra_route_cancel_test'/);
 assert.match(sql,/section9_route_posted_flight_financials_v1/);
 assert.match(sql,/section9_cancel_with_passenger_recovery_v1/);
 assert.match(sql,/player_route_cancellation/);
 assert.match(sql,/route_closure_requests_v1 c WHERE c.schedule_id=p_schedule AND expected_utc>=c.effective_utc/);
 assert.match(sql,/DELETE FROM airlinerra_game.section6_weekly_airport_slot_reservations_v1 WHERE schedule_id=p_schedule/);
 assert.doesNotMatch(sql,/DELETE FROM airlinerra_game.section9_dated_flight_occurrences_v1/);
});
