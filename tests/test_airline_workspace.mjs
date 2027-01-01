import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {AIRLINE_UI_DEFAULTS,AIRLINE_UI_VIEWS,cleanUiPreferences,financialScenario,validateRouteIdea,aircraftStoragePanelState,factoryLeaseBudget} from '../website/airline-workspace.mjs';
import {PLAYER_VIEWS} from '../website/player-app-model.mjs';
const read=path=>readFile(new URL(path,import.meta.url),'utf8');

test('expanded management pages and operations/settings navigation stay linked',async()=>{
 const html=await read('../website/private-player-app.html');
 assert.equal(PLAYER_VIEWS.length,53);
 assert.equal(new Set(PLAYER_VIEWS).size,PLAYER_VIEWS.length);
 for(const page of PLAYER_VIEWS)
  assert.match(html,new RegExp('data-player-view="'+page+'"'));
 // Aircraft profile and Route Details open contextually; neither needs a navigation item.
 assert.equal([...html.slice(html.indexOf('<nav class="app-navigation"'),html.indexOf('</nav>')+6).matchAll(/data-view-link="([^"]+)"/g)].length,PLAYER_VIEWS.length-4);
 assert.ok(html.indexOf('>Dashboard</a>')<html.indexOf('data-nav-group="operations"'));
 assert.match(html,/href="#holding" data-view-link="holding">Holding/);
 assert.doesNotMatch(html,/data-nav-group="manager"/);
 const operations=html.slice(html.indexOf('data-nav-group="operations"'),html.indexOf('data-nav-group="fleet"'));
 for(const name of ['routes','route-list','hubs','schedule','service','cabin-configurations'])
  assert.match(operations,new RegExp('data-view-link="'+name+'"'));
 assert.doesNotMatch(operations,/data-view-link="staff"|data-view-link="worlds"|data-view-link="airports"|data-view-link="tickets"/);
 const employees=html.slice(html.indexOf('data-nav-group="employees"'),html.indexOf('data-nav-group="marketing"'));
 assert.match(employees,/data-view-link="staff"/);
 const statistics=html.slice(html.indexOf('data-nav-group="statistics"'),html.indexOf('data-nav-group="account"'));
 assert.match(statistics,/data-view-link="rankings"/);
 const settings=html.slice(html.indexOf('data-nav-group="settings"'),html.indexOf('</nav>'));
 for(const name of ['airline','profile','worlds','airports','settings','roadmap','interface','notifications','help'])
  assert.match(settings,new RegExp('data-view-link="'+name+'"'));
 assert.doesNotMatch(settings,/data-view-link="rankings"/);
 assert.equal(new Set(AIRLINE_UI_VIEWS).size,AIRLINE_UI_VIEWS.length);
});

test('real connected views remain while 16 richer section mounts render',async()=>{
 const [html,js,overlay,workspace]=await Promise.all([
  read('../website/private-player-app.html'),read('../website/player-app.mjs'),
  read('../website/dev-scripts/invited-overlay.mjs'),read('../website/airline-workspace.mjs')
 ]);
 for(const view of ['fleet','routes','schedule','finances','worlds','airport-insights',
  'airline','staff','salary-management','rankings','service','aircraft-new-orders','aircraft-market','maintenance',
  'interface','notifications','help'])
  assert.match(html,new RegExp('id="workspace-'+view+'"'));
 assert.match(html,/id="world-directory"/);
 assert.match(html,/id="airport-results"/);
 assert.match(js,/createAirlineWorkspace/);
 assert.match(js,/workspaceController\?\.updateData/);
 assert.match(js,/getLandingView\(\)/);
 assert.match(overlay,/'airline-workspace.mjs'/);
 assert.doesNotMatch(workspace,/\.auth\.signUp|service_role|sb_secret_|fetch\(/);
});

test('cabin service startup mounts its host before manager initialization and cannot block account access',async()=>{
 const [workspace,html,overlay]=await Promise.all([
  read('../website/airline-workspace.mjs'),
  read('../website/private-player-app.html'),
  read('../website/dev-scripts/invited-overlay.mjs')
 ]);
 const render=workspace.indexOf('for(const [name,render] of Object.entries(pages))');
 const cabin=workspace.indexOf('cabinManager=createCabinServiceManager(');
 assert.ok(render>=0&&cabin>render,'Cabin manager must start AFTER workspace markup renders');
 assert.match(workspace,/const cabinHost=\$\('cabin-services-manager'\)/);
 assert.match(workspace,/if\(cabinHost\)\{/);
 assert.match(workspace,/cabinManager\?\.updateData\(data\)/);
 assert.match(workspace,/Airlinerra cabin service interface unavailable/);
 assert.match(workspace,/id="cabin-services-manager"/);
 assert.match(html,/id="workspace-service"/);
 assert.match(overlay,/'cabin-services-manager\.mjs'/);
});

test('settings validate choices and refuse unimplemented language and notification control',()=>{
 assert.deepEqual(cleanUiPreferences(null),AIRLINE_UI_DEFAULTS);
 const pref=cleanUiPreferences({units:'mi',time:'12',landing:'routes',density:'compact',
  theme:'dark',motion:'reduced',language:'de',unexpected:'unsafe',hints:false});
 assert.equal(pref.units,'mi');
 assert.equal(pref.time,'12');
 assert.equal(pref.landing,'routes');
 assert.equal(pref.theme,'dark');
 assert.equal(pref.density,'compact');
 assert.equal(pref.motion,'reduced');
 assert.equal(pref.language,'en');
 assert.equal(pref.hints,false);
 assert.equal('unexpected' in pref,false);
 assert.equal(Object.isFrozen(pref),true);
});

test('monthly scenario is user-provided only and does not mutate the game ledger',()=>{
 const positive=financialScenario({revenue:100000,leases:10000,crew:20000,fuel:15000,
  maintenance:5000,airportFees:10000,services:2000,marketing:3000,cash:5000000});
 assert.equal(positive.income,100000);
 assert.equal(positive.expenses,65000);
 assert.equal(positive.net,35000);
 assert.equal(positive.months,null);
 const deficit=financialScenario({revenue:0,leases:100000,crew:100000,cash:5000000});
 assert.equal(deficit.net,-200000);
 assert.equal(deficit.months,25);
 assert.equal(financialScenario({revenue:-5,leases:Infinity,cash:0}).expenses,0);
});

test('route draft cannot use identical or missing airports and never launches a flight',()=>{
 const a={key:'OURAIRPORTS:4610'},b={key:'OURAIRPORTS:4614'};
 assert.equal(validateRouteIdea({from:a,to:b,flights:7}),true);
 assert.equal(validateRouteIdea({from:a,to:a,flights:7}),false);
 assert.equal(validateRouteIdea({from:a,to:b,flights:0}),false);
 assert.equal(validateRouteIdea({from:a,to:b,flights:29}),false);
 assert.equal(validateRouteIdea({from:null,to:b,flights:7}),false);
});

test('settings and local hypothetical briefs remain separate from owner-scoped planning routes',async()=>{
 const [workspace,html,model,client]=await Promise.all([
  read('../website/airline-workspace.mjs'),read('../website/private-player-app.html'),
  read('../website/player-app-model.mjs'),read('../website/player-read-client.mjs')
 ]);
 assert.match(workspace,/const DRAFT_KEY='airlinerra.local.workplan.v1.'/);
 assert.match(workspace,/const PREF_KEY='airlinerra.ui.preferences.v1.'/);
 assert.match(workspace,/getLandingView:\(\)=>preferences.landing/);
 assert.doesNotMatch(workspace,/YOUR PROCUREMENT PLAN|Simulation aircraft|Save local fleet brief/);
 assert.match(workspace,/fleet-owned-aircraft/);
 assert.match(workspace,/id="fleet-detail-nickname"/);
  assert.ok(workspace.includes('id="fleet-maintenance-preview"')||
    workspace.includes('id=\\\"fleet-maintenance-preview\\\"'));
 assert.match(workspace,/loadMaintenancePreview/);
 assert.match(workspace,/Maintenance data loading/);
 assert.match(workspace,/canScheduleMaintenance!==false/);
 assert.match(workspace,/Base cost/);
 assert.match(workspace,/data-fleet-aircraft-open/);
 assert.match(workspace,/Location not verified/);
 assert.match(workspace,/fleet-detail-save/);
 assert.match(html,/data-player-view="fleet-aircraft"/);
 assert.match(workspace,/Route idea saved as a non-operational planning draft in your airline database/);
 assert.match(workspace,/confirmed flights and maintenance/);
 assert.doesNotMatch(workspace,/schedule-board-legend|Departure only:/);
 assert.match(workspace,/cabinConfigurationManager\?\.updateData\(data\)/);
 assert.match(workspace,/factory-cabin-customizer/);
 assert.match(workspace,/Maintenance cycle/);
 assert.match(workspace,/fleet-owned-aircraft/);
 assert.match(workspace,/id=\\?"market-acquire\\?"/);
 assert.match(workspace,/role="status"/);
 assert.match(workspace,/id="schedule-aircraft-board"/);
 assert.match(workspace,/buildDatedCalendar\(enriched,scheduleSnapshot\?\.events,selectedDate\)/);
 assert.match(workspace,/renderDatedCalendar\(doc,host,rows,selectedDate\)/);
 assert.doesNotMatch(workspace,/plans:scheduleSnapshot\?\.plans/);
 assert.match(workspace,/scheduler\.aircraftCalendar\(airlineId\)/);
 assert.match(workspace,/scheduleSnapshot\?\.events/);
 assert.match(workspace,/cabin-configuration-manager/);
 assert.match(workspace,/mro-directory/);
 assert.match(html,/data-player-view="cabin-configurations"/);
 assert.match(workspace,/Account verification and recovery/);
 assert.match(html,/settings-timezone/);
 assert.match(model,/AIRLINE_CREATION_ENABLED=false/);
 assert.match(client,/PLAYER_READ_API_ENABLED=false/);
});


test('Manage airline replaces membership and strategy with one owner-scoped logo editor and planned public page',async()=>{
 const [html,workspace,css,app]=await Promise.all([
  read('../website/private-player-app.html'),
  read('../website/airline-workspace.mjs'),
  read('../website/player-app.css'),
  read('../website/player-app.mjs')
 ]);
 assert.match(html,/data-view-link="airline">Manage airline<\/a>/);
 assert.match(html,/<h1>Manage airline<\/h1>/);
 const start=workspace.indexOf("'airline':()=>card('Company identity'");
 const end=workspace.indexOf("'fleet':()=>",start);
 assert.ok(start>=0&&end>start);
 const page=workspace.slice(start,end);
 assert.ok(!page.includes('<span>Membership</span>'));
 assert.ok(!page.includes('Build your company'));
 assert.ok(!page.includes('STRATEGY'));
 assert.match(page,/id="manage-airline-logo-file"/);
 assert.match(page,/id="manage-airline-logo-save" disabled/);
 assert.match(page,/id="manage-airline-logo-preview"/);
 assert.match(page,/Public airline presentation/);
 assert.match(page,/This editor is not active yet/);
 assert.match(page,/name, ICAO\/IATA codes and home airport remain fixed/);
 assert.match(app,/auth\.uploadAirlineLogo\(\{airlineId:id,blob:manageLogoBlob\}\)/);
 assert.match(app,/clearManageLogoSelection\(\)/);
 assert.match(app,/operationsController\?\.refreshAirlineLogo\?\.\(\)/);
 assert.match(css,/\.manage-airline-logo-layout\{display:grid/);
});
test('Manage account uses a full-width editable private profile with secure password reset flow',async()=>{
 const [html,app,css]=await Promise.all([
  read('../website/private-player-app.html'),
  read('../website/player-app.mjs'),
  read('../website/player-app.css')
 ]);
 assert.match(html,/data-view-link="profile">Manage account<\/a>/);
 const start=html.indexOf('data-player-view="profile"'),end=html.indexOf('data-player-view="worlds"',start);
 assert.ok(start>=0&&end>start);
 const page=html.slice(start,end);
 assert.match(page,/class="panel manager-account-panel"/);
 assert.doesNotMatch(page,/class="panel narrow"/);
 assert.doesNotMatch(page,/profile-avatar/);
 assert.match(page,/id="manager-profile-form"/);
 for(const id of ['manager-name','manager-hometown','manager-country','manager-email',
  'manager-joined','manager-change-password','manager-save'])assert.ok(page.includes('id="'+id+'"'),id);
 assert.match(page,/Hometown and country are optional and private/);
 assert.match(app,/auth\.updateManagerProfile\(/);
 assert.match(app,/auth\.requestPasswordReset\(user\.email\)/);
 assert.match(css,/#player-main \.manager-account-panel\{width:100%;max-width:none\}/);
});

test('owned-aircraft details import the defined five-phase fuel estimator and cannot wipe the verified fleet',async()=>{
 const workspace=await read('../website/airline-workspace.mjs');
 const fuelEngine=await read('../website/flight-fuel-phase-engine.mjs');
 assert.match(fuelEngine,/export function estimateFivePhaseFuel\(/);
 assert.match(workspace,/import \{estimateFivePhaseFuel\} from '\.\/flight-fuel-phase-engine\.mjs';/);
 assert.match(workspace,/const fuelReference=aircraft\?estimateFivePhaseFuel\(\{/);
 assert.match(workspace,/try\{renderAircraftDetail\(\);\}\s*catch\{/);
 assert.match(workspace,/try\{renderFactorySelectors\(\);updateNewOrderAvailability\(\);\}/);
 assert.match(workspace,/if\(!result\|\|!Array\.isArray\(result\.fleet\)/,
  'owner-scoped fleet responses are validated before rendering');
});


test('all four aircraft library profile actions share one top navigation row',async()=>{
 const [html,js,css]=await Promise.all([
  read('../website/private-player-app.html'),
  read('../website/aircraft-library.mjs'),
  read('../website/aircraft-library.css')
 ]);
 const start=html.indexOf('<div class="library-profile-actions"');
 const end=html.indexOf('</div>',start);
 const actions=html.slice(start,end);
 assert.ok(start>=0);
 assert.match(actions,/Lease Airplane/);
 assert.match(actions,/Purchase Airplane/);
 assert.match(actions,/Compare Airplane/);
 assert.match(actions,/id="library-profile-cabin-button"/);
 assert.match(js,/cabinNavButton\.hidden=/);
 assert.doesNotMatch(js,/header\.append\(cabinButton\)/);
 assert.match(css,/min-width:174px;min-height:38px/);
 assert.match(css,/library-profile-actions.*button\.library-profile-action/);
});

test('used airframes open refreshed individual read-only pages, including cargo',async()=>{
 const [workspace,client,profile,model,css,overlay]=await Promise.all([
  read('../website/airline-workspace.mjs'),
  read('../website/fleet-acquisition-client.mjs'),
  read('../website/used-aircraft-profile.mjs'),
  read('../website/player-app-model.mjs'),
  read('../website/player-app.css'),
  read('../website/dev-scripts/invited-overlay.mjs')
 ]);
 assert.match(workspace,/used-aircraft-profile/);
 assert.match(workspace,/const view=doc\.createElement\('button'\)/);
 assert.match(workspace,/view\.dataset\.usedProfileOpen=aircraft\.listingId/);
 assert.match(workspace,/client\.usedDetail\(\{airlineId,listingId:id\}\)/);
 assert.match(workspace,/readOnly!==true/);
 assert.match(workspace,/selectedUsedProfileId!==id/);
 assert.match(workspace,/onCabin:offer=>void openReadonlyCabin\('used',offer\)/);
 assert.match(client,/usedDetail:.*post\(\{action:'used-detail'/);
 assert.match(profile,/offer\.listingId/);
 assert.match(profile,/offer\.conditionPct/);
 assert.match(profile,/offer\.cabinSnapshot/);
 assert.match(profile,/offer\.sourceKind/);
 assert.match(profile,/offer\.nextCCheckInHours/);
 assert.match(profile,/offer\.rangeKm/);
 assert.doesNotMatch(profile,/\.innerHTML|bidUsed\(|acquire\(/);
 assert.match(model,/USED_AIRCRAFT_ROUTE/);
 assert.match(css,/\.used-aircraft-profile-groups/);
 assert.match(overlay,/'used-aircraft-profile\.mjs'/);
 const mod=await import('../website/player-app-model.mjs');
 const id='11111111-1111-4111-8111-111111111111';
 assert.equal(mod.safePlayerView('#aircraft-market/'+id),'aircraft-market');
 assert.equal(mod.playerViewUrl('aircraft-market/'+id),'/player.html#aircraft-market/'+id);
 const startup=await read('../website/player-app.mjs');
 assert.match(startup,/workspaceController\.openUsedAircraft\?\.\(window\.location\.hash\)/);
});

test('management-page state messages have no decorative orange vertical bars',async()=>{
 const css=await read('../website/player-app.css');
 const info=css.match(/\.workspace-state\{[\s\S]*?\}/)?.[0]||'';
 assert.match(info,/border:1px/);
 assert.doesNotMatch(info,/border-left/);
 const notice=css.match(/\.notice\{[^}]*\}/)?.[0]||'';
 assert.doesNotMatch(notice,/border-left/);
 assert.match(css,/#workspace-aircraft-market>.workspace-panel>h2\{display:none\}/);
});

test('Finance view uses posted ledger totals and labels bounded history accurately',async()=>{
 const {verifiedFinanceView}=await import('../website/airline-workspace.mjs');
 const entries=[{kind:'REVENUE',amountUsd:'6083',recordedAt:'2026-11-25T13:38:00Z'},{kind:'EXPENSE',amountUsd:'-13155.19',recordedAt:'2026-11-25T13:38:00Z'}];
 const recent=verifiedFinanceView('4992927.81',entries,null);
 assert.equal(recent.full,false);assert.equal(recent.net,-7072.19);
 const full=verifiedFinanceView('4992927.81',entries,{transactionCount:6,ledgerBalanceUsd:'4992927.81',postedIncomeUsd:'6083.00',postedExpensesUsd:'13155.19'});
 assert.equal(full.full,true);assert.equal(full.reconciled,true);assert.equal(full.count,6);
 assert.equal(verifiedFinanceView(null,null,null).available,false);
});

test('aircraft profile places full-width image and livery below the maintenance cycle',async()=>{
 const [css,workspace]=await Promise.all([read('../website/player-app.css'),read('../website/airline-workspace.mjs')]);
 const rules=[...css.matchAll(/\.fleet-aircraft-profile-top\{([^}]+)\}/g)];
 assert.ok(rules.length>=1);
 assert.ok(rules.some(rule=>rule[1].includes('grid-template-columns:repeat(2,minmax(0,1fr))')));
 assert.match(css,/\.fleet-aircraft-profile-top>\.fleet-aircraft-image-panel\{width:100%;min-width:0\}/);
 const top=workspace.indexOf('<div class="fleet-aircraft-profile-top">');
 const identity=workspace.indexOf('<div class="fleet-aircraft-identity-panel">',top);
 const image=workspace.indexOf('<section class="fleet-aircraft-image-panel"',identity);
 const airframe=workspace.indexOf('Airframe condition and usage',identity);
 const maintenance=workspace.indexOf('id="fleet-maintenance-preview"',airframe);
 assert.ok(top>=0&&top<identity&&identity<airframe&&airframe<maintenance&&maintenance<image);
 assert.match(css,/\.fleet-aircraft-image-frame img\{display:block;width:auto;height:auto;max-width:min\(100%,800px\);max-height:420px;object-fit:contain;border-radius:10px\}/);
});

test('aircraft image remains centered without stretching the full-width upload section',async()=>{
 const css=await read('../website/player-app.css');
 assert.match(css,/\.fleet-aircraft-image-frame\{\s*display:flex;align-items:center;justify-content:center;/);
 assert.match(css,/#workspace-fleet-aircraft \.fleet-aircraft-image-frame\{height:auto;min-height:0;padding:0;border:0;border-radius:10px;background:transparent;overflow:hidden\}/);
 assert.match(css,/#workspace-fleet-aircraft #fleet-aircraft-image-file\{\s*width:100%;max-width:none;/);
});

test('aircraft picture disclosure starts collapsed and resets only on profile selection or company change',async()=>{
 const [css,workspace]=await Promise.all([read('../website/player-app.css'),read('../website/airline-workspace.mjs')]);
 const opening=workspace.match(/<details id="fleet-aircraft-picture-disclosure"[^>]*>/)?.[0];
 assert.ok(opening);
 assert.doesNotMatch(opening,/\sopen(?:\s|=|>)/);
 const body=workspace.slice(workspace.indexOf(opening),workspace.indexOf('</details>',workspace.indexOf(opening)));
 assert.match(body,/<summary class="fleet-aircraft-picture-summary">/);
 assert.match(body,/fleet-aircraft-picture-chevron/);
 assert.match(body,/id="fleet-aircraft-image"/);
 assert.match(body,/id="fleet-aircraft-image-file"/);
 assert.match(body,/id="fleet-aircraft-image-save"/);
 assert.match(body,/id="fleet-aircraft-image-reset"/);
 assert.match(workspace,/function collapseAircraftPicture\(\)\{\s*const disclosure=\$\('fleet-aircraft-picture-disclosure'\);\s*if\(disclosure\)disclosure.open=false;/);
 assert.match(workspace,/selectedFleetAircraftId=id;collapseAircraftPicture\(\);renderAircraftDetail\(\);/);
 assert.match(workspace,/selectedFleetAircraftId=aircraftId;collapseAircraftPicture\(\);/);
 assert.match(css,/\.fleet-aircraft-picture-disclosure:not\(\[open\]\)>\.fleet-aircraft-picture-content\{display:none\}/);
 assert.match(css,/\.fleet-aircraft-picture-disclosure\[open\] \.fleet-aircraft-picture-chevron::before/);
});

test('factory lease budget uses exact server cents and cash for one or multiple aircraft',()=>{
 const atr={transactionType:'lease',upfrontPriceUsd:'266000.00',recurringMonthlyUsd:'133000.00',contractMonths:60};
 assert.deepEqual(factoryLeaseBudget(atr,'4992927.81',2),{quantity:2,months:60,upfrontUsd:532000,monthlyUsd:266000,firstMonthUsd:798000,cashAfterOrderUsd:4460927.81,cashAfterFirstRentUsd:4194927.81,totalRentUsd:15960000,affordableUpfront:true,affordableFirstMonth:true});
 const short=factoryLeaseBudget(atr,'600000',2);
 assert.equal(short.affordableUpfront,true);
 assert.equal(short.affordableFirstMonth,false);
 assert.equal(short.cashAfterFirstRentUsd,-198000);
 for(const quantity of [0,11,1.5,NaN])assert.equal(factoryLeaseBudget(atr,'5000000',quantity),null);
 for(const cash of [null,'',-1,'NaN','1e5'])assert.equal(factoryLeaseBudget(atr,cash,1),null);
 assert.equal(factoryLeaseBudget({...atr,transactionType:'purchase'},'5000000',1),null);
 assert.equal(factoryLeaseBudget({...atr,contractMonths:null},'5000000',1),null);
 assert.equal(factoryLeaseBudget({...atr,recurringMonthlyUsd:'1.005'},'5000000',1),null);
 assert.equal(factoryLeaseBudget({...atr,upfrontPriceUsd:'0.01',recurringMonthlyUsd:'0.02'},'0.09',3).cashAfterFirstRentUsd,0);
});
test('lease budget is a non-binding preview and cannot bypass order release',async()=>{
 const app=await read('../website/airline-workspace.mjs');
 assert.ok(app.includes('id=\\"factory-lease-budget\\"'));
 assert.match(app,/Planning only\. No reservation, order or payment is created/);
 assert.match(app,/factoryLeaseBudget\(offer,marketSnapshot\?\.cashUsd,quantity\)/);
 assert.match(app,/privateFactoryPurchaseAvailable\(\)&&newAircraftChoice\.payment==='cash'&&isReleasedFactoryOffer\(offer\)/);
 assert.match(app,/privateFactoryLeaseAvailable\(\)&&offer\.offerStatus==='draft'&&offer\.configurationReviewStatus==='verified'&&budget\?\.quantity===1&&budget\.affordableUpfront/);
 assert.match(app,/Lease order not available/);
});

test('storage panel shows verified owner-scoped details and enables only eligible planning actions',async()=>{
 const aircraft={id:'tail-a',ownershipType:'owned',fleetStatus:'stored'};
 const overview={status:'storage_overview_verified',readOnly:true,airlineId:'airline-a',aircraftId:'tail-a',ownershipType:'owned',fleetStatus:'stored',session:{airportKey:'OURAIRPORTS:316427',startedUtc:'2026-11-26T10:00:00Z',monthlyUsd:5000,billing:{arrearsUsd:0,nextDueGameDate:'2026-12-26'}},pendingRequest:{purpose:'storage_reactivation',departed:false,originAirportKey:'OURAIRPORTS:316427',destinationAirportKey:'OURAIRPORTS:999',departureUtc:'2026-11-27T10:00:00Z'},history:[]};
 const p=aircraftStoragePanelState(aircraft,'airline-a',overview);
 assert.equal(p.verified,true);assert.equal(p.status,'Reactivation requested');
 assert.equal(p.monthly,'$5,000.00');assert.equal(p.arrears,'$0.00');assert.equal(p.storeDisabled,true);assert.equal(p.reactivateDisabled,true);
 for(const invalid of [null,{...overview,airlineId:'other'},{...overview,aircraftId:'other'},{...overview,fleetStatus:'in_service'}]){
  const q=aircraftStoragePanelState(aircraft,'airline-a',invalid);
  assert.equal(q.verified,false);assert.equal(q.monthly,'Not available');assert.equal(q.airport,'Not available');assert.equal(q.status,'Stored');
 }
 assert.equal(aircraftStoragePanelState({...aircraft,ownershipType:'leased'},'airline-a',overview).visible,false);
 const ready={...overview,pendingRequest:null};
 assert.equal(aircraftStoragePanelState(aircraft,'airline-a',ready).reactivateDisabled,false);
 assert.equal(aircraftStoragePanelState(aircraft,'airline-a',{...ready,session:null}).reactivateDisabled,true);
 assert.equal(aircraftStoragePanelState({...aircraft,fleetStatus:'in_service'},'airline-a',{...ready,fleetStatus:'in_service',session:null}).storeDisabled,false);
 assert.equal(aircraftStoragePanelState(aircraft,'other',ready).reactivateDisabled,true);
 const workspace=await read('../website/airline-workspace.mjs');
 assert.match(workspace,/id="fleet-store-aircraft" disabled/);
 assert.match(workspace,/id="fleet-reactivate-aircraft" disabled/);
 assert.match(workspace,/version===storageReadVersion&&selectedFleetAircraftId===aircraft.id/);
});

test('routine maintenance defaults follow the Berlin game clock and the profile has ordered flight sections',async()=>{
 const {routineMaintenanceUtc,nextRoutineMaintenanceDate}=await import('../website/airline-workspace.mjs');
 assert.equal(routineMaintenanceUtc('2026-12-07','02:00'),'2026-12-07T01:00:00Z');
 assert.equal(routineMaintenanceUtc('2026-07-06','02:00'),'2026-07-06T00:00:00Z');
 assert.equal(routineMaintenanceUtc('2026-03-29','02:30'),null);
 const now=Date.parse('2026-12-04T20:42:00Z');
 assert.equal(nextRoutineMaintenanceDate(now,'daily','01:00'),'2026-12-05');
 assert.equal(nextRoutineMaintenanceDate(now,'weekly','02:00'),'2026-12-07');
 const source=await readFile(new URL('../website/airline-workspace.mjs',import.meta.url),'utf8');
 assert.ok(source.indexOf('id="fleet-next-flights"')<source.indexOf('id="fleet-flight-history"'));
 assert.ok(source.indexOf('id="fleet-maintenance-preview"')<source.indexOf('id="fleet-aircraft-picture-disclosure"'));
 assert.ok(source.indexOf('id="fleet-maintenance-preview"')<source.indexOf('id="fleet-storage-panel"'));
 assert.match(source,/renderRoutineMaintenanceAppointments/);
 assert.match(source,/scheduler\.maintenanceProviderBook\(request\)/);
 assert.match(source,/loadAircraftUpcomingFlights/);
});

test('upcoming ticket labels use exact departure and arrival, not route-wide totals',async()=>{
 const {scheduledFlightTicketLabel}=await import('../website/airline-workspace.mjs');
 const event={startUtc:'2026-12-09T12:00:00Z',arrivalUtc:'2026-12-09T13:04:00Z'};
 const record={departureUtc:'2026-12-09T12:00:00.000Z',arrivalUtc:'2026-12-09T13:04:00Z',bookedSeats:23,capacity:114};
 assert.equal(scheduledFlightTicketLabel(event,[{...record,departureUtc:'2026-12-08T12:00:00Z'},record]),'23 / 114');
 assert.equal(scheduledFlightTicketLabel(event,[record,record]),'Unavailable');
 assert.equal(scheduledFlightTicketLabel(event,[{...record,bookedSeats:0}]),'0 / 114');
 assert.equal(scheduledFlightTicketLabel(event,[{...record,bookedSeats:115}]),'Unavailable');
 const source=await read('../website/airline-workspace.mjs');
 assert.match(source,/fleet-profile-facts-columns/);
 assert.match(source,/fleet-maintenance-cycle-table/);
 assert.match(source,/'Last completed','Next scheduled','Base cost'/);
 assert.match(source,/UPCOMING_BOOKING_REFRESH_MS=8\*60\*60\*1000/);
 assert.match(source,/Airborne time','Sold tickets','Details'/);
 assert.match(source,/physicalFlightId===flight.occurrenceId/);
 assert.match(source,/settledFlightFinancialLines/);
});

test('aircraft profile balances facts and reliability and keeps routine booking status verified',async()=>{
 const [css,workspace]=await Promise.all([read('../website/player-app.css'),read('../website/airline-workspace.mjs')]);
 const heading=workspace.indexOf('class="fleet-profile-heading"'),registration=workspace.indexOf('Registration and status',heading),reliability=workspace.indexOf('id="fleet-operational-reliability"',registration),facts=workspace.indexOf('class="fleet-profile-facts-columns"',reliability);
 assert.ok(heading>=0&&heading<registration&&registration<reliability&&reliability<facts);
 assert.match(workspace,/class="fleet-profile-title"><h3 id="fleet-detail-name"/);
 assert.doesNotMatch(workspace,/id="fleet-detail-tech-evidence"|class="hint fleet-detail-disclaimer"/);
 assert.match(css,/\.fleet-configuration-value\{justify-content:flex-end/);
 assert.match(css,/\.fleet-profile-facts-columns\{align-items:stretch/);
 assert.match(css,/\.fleet-routine-columns\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 assert.match(workspace,/Default times are not reservations/);
 assert.match(workspace,/booking\?prettyFleetText\(booking.status\)/);
 assert.match(workspace,/result\?\.status!=='verified_aircraft_calendar'/);
});

test('aircraft movement tables align their shared columns and maintenance directory is collapsed below the quote',async()=>{
 const {compactAircraftEngineLabel}=await import('../website/airline-workspace.mjs');
 assert.equal(compactAircraftEngineLabel('CFM56-5A/5B or IAE V2500-A5 (model choices; not installed-engine confirmation)'),'CFM56-5A/5B or IAE V2500-A5');
 assert.equal(compactAircraftEngineLabel('CFM56-5A/5B or IAE V2500-A5 (model choices; not installed engine confirmation)'),'CFM56-5A/5B or IAE V2500-A5');
 assert.equal(compactAircraftEngineLabel('CFM56 (variant A)'),'CFM56 (variant A)');
 assert.equal(compactAircraftEngineLabel(null),'Not recorded');
 const [source,css]=await Promise.all([read('../website/airline-workspace.mjs'),read('../website/player-app.css')]);
 const section=source.slice(source.indexOf('function renderMaintenancePreview'),source.indexOf('function renderMaintenanceAirportNetwork'));
 assert.ok(section.indexOf('renderRoutineMaintenanceAppointments(host,aircraft)')<section.indexOf('const quotePanel='));
 assert.ok(section.indexOf('const quotePanel=')<section.indexOf("const airportDisclosure=doc.createElement('details')"));
 assert.doesNotMatch(section,/airportDisclosure\.open\s*=\s*true/);
 assert.match(css,/\.fleet-maintenance-location-columns\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
 assert.match(css,/\.fleet-flight-aligned\{table-layout:fixed/);
 assert.match(css,/\.fleet-flight-aligned-history col:nth-child\(9\)\{width:7%\}/);
 assert.doesNotMatch(source,/id="fleet-storage-plan"|id="fleet-storage-cancel"/);
 assert.match(source,/id="fleet-sell-aircraft" disabled/);
 assert.match(source,/id="fleet-scrap-aircraft" disabled/);
 assert.match(source,/id="fleet-end-lease" disabled/);
 assert.match(source,/Transaction service not released/);
});

test('completed flight modal groups actual expenses before income and final balance',async()=>{
 const {groupAircraftFlightFinancialLines,nextScheduledMaintenanceLabel}=await import('../website/airline-workspace.mjs');
 const groups=groupAircraftFlightFinancialLines([['Ticket income','$3,160.00'],['Fuel','$1,347.45'],['Other expenses','$17.55'],['Total operating cost','$6,131.06'],['Total revenue','$3,160.00'],['Balance','-$2,971.06','route-balance-negative']]);
 assert.deepEqual(groups.map(g=>g.title),['Direct operating expenses','Other expenses','Income','Flight balance']);
 assert.deepEqual(groups.at(-1).lines.at(-1),['Balance','-$2,971.06','route-balance-negative']);
 const jobs=[{checkCode:'daily',status:'scheduled',gameStartUtc:'2026-12-06T00:00:00Z'},{checkCode:'weekly',status:'scheduled',gameStartUtc:'2026-12-07T01:00:00Z'},{checkCode:'c',status:'scheduled',gameStartUtc:'2026-12-13T10:00:00Z'},{checkCode:'a',status:'cancelled',gameStartUtc:'2026-12-08T10:00:00Z'}];
 assert.deepEqual(nextScheduledMaintenanceLabel('daily',jobs,'2026-12-05T19:00:00Z'),{label:'Next day · 01:00',status:'Booked'});
 assert.deepEqual(nextScheduledMaintenanceLabel('weekly',jobs),{label:'Monday · 02:00',status:'Booked'});
 assert.deepEqual(nextScheduledMaintenanceLabel('c',jobs),{label:'13.12.2026 11:00',status:'Booked'});
 assert.deepEqual(nextScheduledMaintenanceLabel('a',jobs),{label:'Not scheduled',status:''});
 assert.deepEqual(nextScheduledMaintenanceLabel('weekly',[]),{label:'Monday · 02:00',status:'Default · not booked'});
 const source=await read('../website/airline-workspace.mjs');
 assert.match(source,/fleet-flight-financial-dialog/);
 assert.match(source,/modal\.showModal\(\)/);
 assert.match(source,/refreshMaintenanceNext\(aircraftId\)/);
});
test('local routine booking is explicitly opt-in and limited to daily and weekly',async()=>{
 const {allowedLocalOwnerRead,allowedLocalRoutineMaintenanceBooking,createLiveReadOnlyPreviewHandler}=await import('../website/dev-scripts/real-player-read-gateway.mjs');
 const path='/api/v1/player/flight-schedule-drafts';
 const payload={action:'maintenance-provider-book',airlineId:'11111111-1111-4111-8111-111111111111',aircraftInventoryId:'22222222-2222-4222-8222-222222222222',checkCode:'daily',airportKey:'OURAIRPORTS:123',providerKey:'OURAIRPORTS:123:standard',startUtc:'2026-12-06T00:00:00Z'};
 assert.equal(allowedLocalOwnerRead(path,payload),false);
 assert.equal(allowedLocalRoutineMaintenanceBooking(path,payload),true);
 assert.equal(allowedLocalRoutineMaintenanceBooking(path,{...payload,checkCode:'c'}),false);
 assert.equal(allowedLocalRoutineMaintenanceBooking(path,{...payload,startUtc:null}),false);
 assert.equal(allowedLocalRoutineMaintenanceBooking(path,{...payload,extra:true}),false);
 assert.equal(allowedLocalOwnerRead(path,{action:'maintenance-job-status',airlineId:payload.airlineId,aircraftInventoryId:payload.aircraftInventoryId}),true);
 let forwarded=0;
 const fetchImpl=async(url,options)=>{forwarded++;assert.deepEqual(JSON.parse(options.body),payload);return new Response(JSON.stringify({status:'scheduled',created:true}),{status:200,headers:{'content-type':'application/json'}});};
 const request=()=>new Request('http://localhost:5188'+path,{method:'POST',headers:{origin:'http://localhost:5188',authorization:'Bearer test-token-abcdefghijklmnop','content-type':'application/json'},body:JSON.stringify(payload)});
 const rejected=await createLiveReadOnlyPreviewHandler({fetchImpl})(request());
 assert.equal(rejected.status,403);assert.equal((await rejected.json()).error,'LOCAL_MAINTENANCE_BOOKINGS_DISABLED');assert.equal(forwarded,0);
 const accepted=await createLiveReadOnlyPreviewHandler({fetchImpl,allowRoutineMaintenanceBookings:true})(request());
 assert.equal(accepted.status,200);assert.equal(forwarded,1);
});

test('compact page introductions apply to every player view while preserving header controls',async()=>{
 const [html,css]=await Promise.all([read('../website/private-player-app.html'),read('../website/player-app.css')]);
 const views=[...html.matchAll(/<section data-player-view="([^"]+)"/g)];
 for(const [index,view] of views.entries()){
  const markup=html.slice(view.index,views[index+1]?.index??html.length);
  if(view[1]!=='aircraft-profile')assert.match(markup,/class="page-head(?:\s[^"]*)?"/,view[1]);
 }
 assert.match(css,/#player-main \[data-player-view\] > \.page-head\{display:none!important\}/);
 assert.match(css,/\.page-head:has\(button:not\(\[hidden\]\)/);
 assert.match(css,/\.page-head > div > :is\(h1,p\)/);
 assert.match(html,/class="airport-profile-back" data-office-action="back"/);
 assert.match(html,/data-go-view="onboarding" data-setup-only hidden/);
});

// Fleet organization and display regression coverage.
import './test_fleet_inventory_organization.mjs';

// AIR-003 normal localhost used-market route regression.
import './test_air003_used_market_gateway.mjs';
