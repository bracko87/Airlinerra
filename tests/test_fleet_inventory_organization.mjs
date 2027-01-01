import test from 'node:test';
import assert from 'node:assert/strict';
import {fleetInventoryPage,cleanFleetGroups,factoryConfigurationLabel,usedAircraftMetricTone,fleetInventorySummary} from '../website/fleet-inventory-status.mjs';
const fleet=Array.from({length:45},(_,i)=>({id:String(i),registration:'YU-'+i,model:'E175',manufacturer:'Embraer',fleetStatus:i===44?'returned_to_lessor':'stored',ownershipType:i%2?'leased':'owned',locationStatus:'grounded',locationAirportKey:i%2?'BEG':'HAM'}));
test('fleet pagination caps each page to 20 without changing total fleet counts',()=>{
 assert.deepEqual([0,1,2,99].map(p=>fleetInventoryPage(fleet,{}, {},p).rows.length),[20,20,5,5]);
 assert.equal(fleetInventoryPage(fleet,{}, {},99).page,2);
 assert.equal(fleetInventorySummary(fleet).current,44);
});
test('fleet filters compose, reset page, and retain returned history',()=>{
 const f={search:'e175',ownership:'leased',status:'stored',location:'BEG',group:'group:Regional'};
 const result=fleetInventoryPage(fleet,f,{'1':'Regional','2':'Regional'},8);
 assert.deepEqual(result.rows.map(a=>a.id),['1']);assert.equal(result.page,0);
 assert.equal(fleetInventoryPage(fleet,{group:'@ungrouped'},{'1':'Regional'}).total,44);
 assert.equal(fleetInventoryPage(fleet,{status:'returned_to_lessor'}).total,1);
});
test('groups are cleaned without changing aircraft records',()=>{
 assert.deepEqual(cleanFleetGroups({groups:[' Regional ','regional','Cargo',''],assignments:{a:'Regional',b:'missing',c:'Cargo'}}),{groups:['Regional','Cargo'],assignments:{a:'Regional',c:'Cargo'}});
});
test('configuration presentation preserves meaning of factory passenger, cargo and combi',()=>{
 assert.equal(factoryConfigurationLabel('PASSENGER-BASE','passenger'),'Factory default');
 assert.equal(factoryConfigurationLabel('GROUP2-15-CARGO','cargo'),'Cargo (freighter)');
 assert.equal(factoryConfigurationLabel('GROUP3-05-COMBI','combi'),'Combi (passenger + cargo)');
});
test('condition and maintenance estimate colors are informational and unknown stays neutral',()=>{
 assert.deepEqual([94,80,40,null,101].map(v=>usedAircraftMetricTone(v,'condition')),['good','warning','critical','neutral','neutral']);
 assert.deepEqual([1278,500,200,null].map(v=>usedAircraftMetricTone(v,'maintenance')),['good','warning','critical','neutral']);
});

test('assigned delivery origin and cost are displayed without inventing a verified position',async()=>{
 const {acquisitionHandoverLabel,acquisitionTransferSummary,fleetLocationFilterKey}=await import('../website/fleet-inventory-status.mjs');
 const aircraft={deliveryStatus:'awaiting_delivery',acquisitionTransfer:{originAirportCode:'TLS',destinationAirportCode:'BEG',estimatedDirectCostUsd:'12797.11',paidDirectCostUsd:'0'}};
 assert.equal(acquisitionHandoverLabel(aircraft),'Handover TLS · Awaiting delivery');
 assert.equal(fleetLocationFilterKey(aircraft),'@delivery:TLS');
 assert.equal(acquisitionTransferSummary(aircraft),'TLS → BEG · Estimated direct cost $12,797.11 · Paid $0.00');
 assert.equal(acquisitionTransferSummary({...aircraft,acquisitionTransfer:{...aircraft.acquisitionTransfer,estimatedDirectCostUsd:'14257.11',estimatedCrewCostUsd:'1460'}}),'TLS → BEG · Estimated direct cost $14,257.11 (crew $1,460.00) · Paid $0.00');
 assert.equal(fleetLocationFilterKey({...aircraft,locationStatus:'grounded',locationAirportKey:'BEG'}),'BEG');
 assert.equal(acquisitionHandoverLabel({...aircraft,deliveryStatus:'delivered_pending_inspection'}),null);
 assert.equal(acquisitionTransferSummary({}),'');
});

test('hybrid inventory status follows real planning deadline, blocked state and actual transitions',async()=>{
 const {acquisitionTransferState,acquisitionTransferNotice}=await import('../website/fleet-inventory-status.mjs');
 const a={deliveryStatus:'awaiting_delivery',acquisitionTransfer:{status:'quoted',planningStartsAt:'2027-01-01T10:00:00Z',planningDeadlineAt:'2027-01-02T10:00:00Z'}};
 assert.equal(acquisitionTransferState(a,Date.parse('2027-01-01T09:00:00Z')),'Awaiting collection');
 assert.equal(acquisitionTransferState(a,Date.parse('2027-01-01T12:00:00Z')),'Transfer planning');
 assert.equal(acquisitionTransferState(a,Date.parse('2027-01-02T12:00:00Z')),'Awaiting transfer');
 assert.equal(acquisitionTransferState({...a,acquisitionTransfer:{...a.acquisitionTransfer,planningReview:{status:'blocked'}}}),'Transfer blocked');
 assert.equal(acquisitionTransferState({...a,acquisitionTransfer:{...a.acquisitionTransfer,status:'ferry_reserved',transferPhase:'in_transfer'}}),'In transfer');
 assert.match(acquisitionTransferNotice({registration:'YU-AAA',kind:'blocked',reason:'runway_unavailable'}),/Runway is unsuitable/);
});
