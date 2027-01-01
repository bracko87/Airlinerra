import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {STAFF_DEPARTMENTS,payrollEstimate,ticketRevenueEstimate} from '../website/airline-operations-center.mjs';
import {PLAYER_VIEWS} from '../website/player-app-model.mjs';
import {verifiedCashMix,operatingMonthlyPoints} from '../website/airline-finance-charts.mjs';
const read=path=>readFile(new URL(path,import.meta.url),'utf8');
test('all requested airline operation views navigate without a Manager dropdown',async()=>{
 const [html,model,app,overlay]=await Promise.all([
  read('../website/private-player-app.html'),read('../website/player-app-model.mjs'),
  read('../website/player-app.mjs'),read('../website/dev-scripts/invited-overlay.mjs')]);
 assert.equal(PLAYER_VIEWS.length,53);
 const ops=html.slice(html.indexOf('data-nav-group="operations"'),html.indexOf('data-nav-group="fleet"'));
 for(const view of ['routes','route-list','interline','hubs','schedule','service','cabin-configurations','licenses']){
  assert.match(ops,new RegExp('data-view-link="'+view+'"'));
  assert.match(html,new RegExp('data-player-view="'+view+'"'));
 }
 const expectedOrder=['hubs','route-list','routes','schedule','service','cabin-configurations','interline','licenses'];
 const actualOrder=[...ops.matchAll(/data-view-link="([^"]+)"/g)].map(match=>match[1]);
 assert.deepEqual(actualOrder,expectedOrder);
 assert.doesNotMatch(ops,/data-view-link="staff"|data-view-link="worlds"|data-view-link="airports"/);
 const people=html.slice(html.indexOf('data-nav-group="employees"'),html.indexOf('data-nav-group="marketing"'));
 assert.match(people,/data-view-link="staff"/);
 assert.doesNotMatch(html,/data-nav-group="manager"/);
 const settings=html.slice(html.indexOf('data-nav-group="settings"'),html.indexOf('</nav>'));
 for(const view of ['worlds','airports','airport-profile','airline','profile'])assert.match(settings,new RegExp('data-view-link="'+view+'"'));
 assert.match(app,/createOperationsCenter/);
 assert.match(app,/operationsController\?\.updateData/);
 assert.match(overlay,/'airline-operations-center.mjs'/);
 assert.match(model,/'route-list','route-details','interline','hubs','tickets'/);
 assert.match(html,/data-player-view="route-details"/);
});
test('current flights full width below authentic company news; cash uses game-colored donut',async()=>{
 const [html,css,finance,dashboard]=await Promise.all([
  read('../website/private-player-app.html'),read('../website/player-app.css'),
  read('../website/airline-finance-charts.mjs'),read('../website/airline-dashboard.mjs')]);
 const view=html.split('<section data-player-view="overview">')[1].split('<section data-player-view="onboarding"')[0];
 const top=view.indexOf('dashboard-news-panel'),flights=view.indexOf('dashboard-full-flights');
 const graph=view.indexOf('dashboard-bottom-grid');
 assert.ok(top>=0&&flights>top&&graph>flights);
 assert.match(view,/id="dashboard-news-items"/);
 assert.match(view,/id="dashboard-flights-body"/);
 assert.match(view,/id="dashboard-cash-chart"/);
 assert.match(css,/dashboard-flights-full/);
 assert.match(css,/dashboard-donut-chart/);
 assert.match(finance,/income:'#1976bf'/);
 assert.match(finance,/expenses:'#ff741f'/);
 assert.match(finance,/stroke:FINANCE_CHART_COLORS.income/);
 assert.match(finance,/stroke:FINANCE_CHART_COLORS.expenses/);
 assert.match(dashboard,/renderCompanyNews\(doc,airline,worlds,ledgerEntries\)/);
 assert.doesNotMatch(css,/\.nav-links a\[aria-current="page"\]\{[^}]*inset 3px 0 var\(--orange\)/);
});
test('financial donut only reports verifiable cash and known costs',()=>{
 const entries=[{kind:'STARTING_CAPITAL',amountUsd:'5000000.00',recordedAt:'2026-10-29T08:12:26Z'}];
 assert.deepEqual(verifiedCashMix('5000000.00',entries),
  {balance:5000000,costs:0,total:5000000,cashShare:1});
 assert.equal(verifiedCashMix(null,entries),null);
 assert.deepEqual(operatingMonthlyPoints(entries),[]);
 const extra=[...entries,{kind:'FUEL_COST',amountUsd:'-200',recordedAt:'2026-10-29T17:00:00Z'}];
 assert.equal(verifiedCashMix('4999800',extra).costs,200);
});
test('staff structure includes executive board, crew, engineering, ground, support with editable salary plan',async()=>{
 assert.ok(Object.keys(STAFF_DEPARTMENTS).length>=6);
 for(const group of ['Board and Executive','Flight Operations','Cabin Services','Maintenance and Engineering','Ground and Hub Operations','Commercial and Support'])
  assert.ok(STAFF_DEPARTMENTS[group]?.length>=3);
 const roles=Object.values(STAFF_DEPARTMENTS).flat();
 assert.ok(roles.length>=30);
 assert.ok(roles.some(([title])=>title==='Captain'));
 assert.ok(roles.some(([title])=>title==='Chief Executive Officer'));
 assert.deepEqual(payrollEstimate([{count:2,salary:6000},{count:3,salary:3000}]),{people:5,monthly:21000,yearly:252000});
 assert.equal(payrollEstimate([{count:-2,salary:1000}]),null);
 assert.deepEqual(ticketRevenueEstimate({seats:100,occupancy:80,price:200,flights:7,cost:5000}),
  {passengers:560,revenue:112000,costs:35000,net:77000});
 assert.equal(ticketRevenueEstimate({seats:100,occupancy:140,price:200,flights:7,cost:5000}),null);
 const workspace=await read('../website/airline-workspace.mjs');
 assert.match(workspace,/airlinerra:route-draft-saved/);
 assert.match(workspace,/freshest=getDraft\(\)/);
 // Only the owner+airline-scoped fleet group preference is browser-local.
 // Staffing, routes and salary drafts must not gain localStorage writes.
 const groupSave=workspace.match(/function saveFleetGroups\(\)\{[\s\S]*?\n \}/)?.[0];
 assert.ok(groupSave);
 assert.match(workspace,/fleetGroupKey=\(\)=>data\.connected&&data\.airline\?\.id\?'airlinerra:fleet-groups:v1:'\+identity\+':'\+data\.airline\.id:null/);
 assert.match(groupSave,/storage\.setItem\(key,JSON\.stringify\(fleetGroups\)\)/);
 assert.equal([...groupSave.matchAll(/\.setItem\s*\(/g)].length,1);
 assert.doesNotMatch(workspace.replace(groupSave,''),/\.setItem\s*\(/);
});

test('route and fleet profiles place compact lifecycle actions after content',async()=>{
 const [ops,fleet,css]=await Promise.all([read('../website/airline-operations-center.mjs'),read('../website/airline-workspace.mjs'),read('../website/player-app.css')]);
 const route=ops.slice(ops.indexOf("if(root['route-details'])"),ops.indexOf('if(root.tickets)'));
 assert.match(route,/class="route-text-action" data-ops-page="route-list">Back to My routes/);
 assert.ok(route.indexOf('id="operations-route-detail"')<route.indexOf('profile-action-footer'));
 assert.ok(route.indexOf('profile-action-footer')<route.indexOf('id="operations-route-cancel-open"'));
 const profile=fleet.slice(fleet.indexOf("'fleet-aircraft':()=>card"),fleet.indexOf("'aircraft-new-orders':()=>card"));
 assert.doesNotMatch(profile,/id="fleet-game-maintenance-jobs"|id="fleet-starter-commissioning"/);
 assert.ok(profile.indexOf('id="fleet-maintenance-preview"')<profile.indexOf('id="fleet-profile-actions"'));
 assert.ok(profile.indexOf('id="fleet-profile-actions"')<profile.indexOf('id="fleet-store-aircraft"'));
 assert.match(css,/\.profile-action-footer\{[^}]*justify-content:flex-end/);
 assert.match(fleet,/storagePreviewAvailable=!!\(planningReady&&p\.verified/);
});

test('route cancellation confirms the selected route and reports only verified success',async()=>{
 const ops=await read('../website/airline-operations-center.mjs');
 assert.match(ops,/<dialog id="operations-route-cancel-confirm"/);
 assert.match(ops,/dialog\.showModal\(\)/);
 assert.match(ops,/response\?\.deleted!==true\|\|response\.planId!==serverPlanningId/);
 assert.match(ops,/route\.flightNumber!==selection\.number/);
 assert.match(ops,/Route successfully cancelled/);
 assert.match(ops,/Cancellation not confirmed/);
 assert.match(ops,/There is no player action or other menu/);
 assert.match(ops,/Operations → My routes → Route Details/);
 assert.match(ops,/No route, booking or aircraft assignment has been changed/);
 assert.match(ops,/route-danger-button" id="operations-route-cancel-open"/);
 const css=await read('../website/player-app.css');
 assert.match(css,/button\.route-danger-button\{background:#c62828/);
 const staffing=await read('../website/staffing-overview.mjs');
 assert.match(staffing,/Promise\.resolve\(\)\.then\(\(\)=>d\.fleetClient\.crewCapacity\(id\)\)/);
});

test('browser history records real navigation and restores previous route identity',async()=>{
 const {playerHistoryTransition}=await import('../website/player-app-model.mjs');
 const first=playerHistoryTransition('/player.html#overview',{},'route-list');
 assert.equal(first.push,true);assert.equal(first.url,'/player.html#route-list');
 const detail=playerHistoryTransition(first.url,first.state,'route-details',{routeFlight:'PA102'});
 assert.equal(detail.push,true);assert.equal(detail.state.routeFlight,'PA102');
 const second=playerHistoryTransition(detail.url,detail.state,'route-details',{routeFlight:'PA101'});
 assert.equal(second.push,true);assert.equal(second.state.routeFlight,'PA101');
 assert.equal(playerHistoryTransition(second.url,second.state,'route-details',{routeFlight:'PA101'}).push,false);
 assert.equal(playerHistoryTransition(detail.url,detail.state,'routes').state.routeFlight,undefined);
 const app=await read('../website/player-app.mjs');
 assert.match(app,/history\.pushState\(transition.state/);
 assert.match(app,/addEventListener\('popstate',restorePlayerHistory\)/);
 assert.match(app,/addEventListener\('hashchange',restorePlayerHistory\)/);
 assert.match(app,/navigatePlayer\(link.dataset.viewLink\)/);
 assert.match(app,/goTo:navigatePlayer/);
 const ops=await read('../website/airline-operations-center.mjs');
 assert.match(ops,/restoreRouteDetails/);
 assert.match(ops,/goTo\?\.\('route-details',\{routeFlight:/);
});
