import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {isReturnedAircraft,fleetInventorySummary,selectableOperationalAircraft} from '../website/fleet-inventory-status.mjs';
const a=(id,ownershipType,fleetStatus)=>({id,ownershipType,fleetStatus,configurationId:1});
test('returned leases remain historical, not current assets',()=>{
 const rows=[a('owned','owned','in_service'),a('leased','leased','in_service'),a('old','leased','returned_to_lessor')];
 assert.deepEqual(fleetInventorySummary(rows),{owned:1,leased:1,current:2,returned:1});
 assert.equal(rows.length,3);
 assert.deepEqual(rows.filter(selectableOperationalAircraft).map(x=>x.id),['owned','leased']);
 assert.equal(isReturnedAircraft(rows[2]),true);
 assert.equal(selectableOperationalAircraft(null),false);
 assert.deepEqual(fleetInventorySummary(null),{owned:0,leased:0,current:0,returned:0});
});
test('fleet, routes and cabin editor use returned-lease filtering',async()=>{
 const read=p=>readFile(new URL(p,import.meta.url),'utf8');
 const [fleet,route,cabin,server]=await Promise.all([
 read('../website/airline-workspace.mjs'),read('../website/route-planner.mjs'),
 read('../website/cabin-configuration-manager.mjs'),read('../server/fleet-acquisition-service.mjs')]);
 assert.ok(fleet.includes('fleetInventorySummary(fleet)'));
 assert.ok(fleet.includes("isReturnedAircraft(aircraft)?'History':'View'"));
 assert.ok(fleet.includes('Returned to lessor — historical record'));
 assert.ok(fleet.includes('void loadAircraftHistory(aircraftId)'));
 assert.ok(route.includes('response.fleet.filter(selectableOperationalAircraft)'));
 assert.ok(cabin.includes("a.fleetStatus!=='returned_to_lessor'"));
 assert.ok(server.includes('cabinAircraft:'));
 assert.ok(server.slice(server.indexOf('cabinAircraft:'),server.indexOf('cabinDirectory:')).includes('i.fleet_status'));
});
