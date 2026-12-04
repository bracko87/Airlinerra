import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {routeAirportPairStatus,routeDraftSaveMode,routePlannerMarkup}
 from '../website/route-planner.mjs';
import {gameTimeValue} from '../website/game-time-pickers.mjs';

const read=name=>readFile(new URL('../website/'+name,import.meta.url),'utf8');

test('Create new route saves, while Blank new flight clears only the editor',async()=>{
 const html=routePlannerMarkup(),source=await read('route-planner.mjs');
 const css=await read('player-app.css');
 assert.match(html,/<button type="button" id="route-plan-save" class="primary">Create new route<\/button>/);
 assert.match(html,/<button type="button" id="route-plan-new" class="secondary">Blank new flight<\/button>/);
 assert.doesNotMatch(html,/>Apply route draft<\/button>/);
 assert.match(html,/class="workspace-actions route-apply-actions"/);
 assert.match(source,/if\(target.id==='route-plan-new'\|\|target.id==='route-plan-blank'\)/);
 assert.match(source,/await resetRouteForm\(\{blank:true\}\)/);
 assert.match(source,/if\(target.id!=='route-plan-save'\)return;/);
 assert.match(source,/await draftWrite\('routes',\[\.\.\.filtered,draft\]\)/);
 assert.match(source,/doc\.dispatchEvent\(new CustomEvent\('airlinerra:route-draft-saved'/);
 assert.match(source,/Blank new flight\. The suggestion was cleared/);
 assert.match(css,/#workspace-routes \.route-step1-actions \.primary/);
 assert.match(css,/#workspace-routes #route-plan-save\{background:var\(--orange\)/);
 assert.match(css,/min-height:35px;padding:7px 13px;font-size:12px/);
});

test('identical airport key is blocked even if displayed under another name',()=>{
 const a={key:'OURAIRPORTS:4610',name:'Belgrade Nikola Tesla'};
 const renamed={key:'OURAIRPORTS:4610',name:'Another name'};
 const b={key:'OURAIRPORTS:4611',name:'Aleksandrovo'};
 assert.equal(routeAirportPairStatus(a,renamed),'SAME_AIRPORT');
 assert.equal(routeAirportPairStatus(a,b),'VALID');
 assert.equal(routeAirportPairStatus(null,b),'INCOMPLETE');
 assert.equal(routeAirportPairStatus(a,null),'INCOMPLETE');
});

test('read-only localhost schedule checks cannot be mistaken for server-save support',()=>{
 const readonly={list:async()=>({drafts:[]}),slotCheck:async()=>({available:true})};
 assert.equal(routeDraftSaveMode(readonly),'browser');
 assert.equal(routeDraftSaveMode(null),'browser');
 assert.equal(routeDraftSaveMode({save:null}),'browser');
 assert.equal(routeDraftSaveMode({...readonly,save:async()=>({status:'draft'})}),'browser');
 assert.equal(routeDraftSaveMode({...readonly,planSave:async()=>({status:'planning'})}),'server-planning');
});

test('route creation is blocked for same airport in UI, preview and save; invalid 0-km map does not render',async()=>{
 const src=await read('route-planner.mjs');
 assert.match(src,/routeAirportPairStatus\(from,to\)==='SAME_AIRPORT'/);
 assert.match(src,/equal\?null:from,equal\?null:to/);
 assert.match(src,/routeAirportPairStatus\(from,to\)!=='VALID'/);
 assert.match(src,/button\.disabled=pairStatus==='SAME_AIRPORT'/);
 assert.match(src,/reason:'SAME_AIRPORT'/);
 assert.match(src,/Restricted — same airport/);
});

test('authenticated route creation requires Supabase and no longer saves browser-only games',async()=>{
 const [route,workspace,directory]=await Promise.all([
  read('route-planner.mjs'),read('airline-workspace.mjs'),read('airline-operations-center.mjs')
 ]);
 assert.match(route,/const canCreateOperational=typeof data\?\.scheduler\?\.operationalSingleCreate==='function'/);
 assert.match(route,/if\(!canCreateOperational\)\{/);
 assert.match(route,/NOT CREATED — the operational flight service is not connected/);
 assert.match(route,/if\(preflight\?\.gameHardBlocked===true\)/);
 assert.match(route,/await draftWrite\('routes',\[\.\.\.filtered,draft\]\)/);
 assert.match(route,/airlinerra:route-draft-saved/);
 assert.match(route,/draft\.storage='server-operational'/);
 const creationOnly=route.slice(route.indexOf('const canCreateOperational='));
 assert.doesNotMatch(creationOnly,/scheduler\.planSave\(/);
 assert.match(route,/if\(edit\?\.serverScheduleId\|\|edit\?\.operationallyVerified\)/);
 assert.match(route,/result\?\.planId!==edit\.serverPlanningId/);
 assert.match(route,/const result=await scheduler\.operationalSingleCreate\(/);
 assert.match(route,/OPERATIONAL_ROUTE_NOT_CONFIRMED/);
 assert.match(route,/blockingTimelineErrors=timeline\.errors\.filter\(issue=>issue\.code!=='AIRCRAFT_WRONG_AIRPORT'\)/);
 assert.match(route,/The aircraft cannot reach this flight/);
 assert.match(route,/Schedule a valid positioning flight first/);
 assert.doesNotMatch(route,/saved as a LOCAL planning draft/);
 assert.match(workspace,/await database\.update\('workplan'/);
 assert.match(directory,/await playerStore\.update\('workplan'/);
 assert.doesNotMatch(directory,/\.setItem\s*\(/);
 assert.match(directory,/airlinerra:route-draft-saved/);
});

test('weekday time picker uses in-game hours and minutes, not browser-native time popup',async()=>{
 assert.equal(gameTimeValue('09:00'),'09:00');
 assert.equal(gameTimeValue('23:59'),'23:59');
 assert.equal(gameTimeValue('00:00'),'00:00');
 for(const bad of ['24:00','00:60','9:30','10:05Z','',null])assert.equal(gameTimeValue(bad),null);
 const [picker,app,build,css]=await Promise.all([
  read('game-time-pickers.mjs'),read('player-app.mjs'),
  read('dev-scripts/invited-overlay.mjs'),read('player-app.css')
 ]);
 assert.match(picker,/input\.type='text';input\.readOnly=true/);
 assert.match(picker,/new Event\('change',\{bubbles:true\}\)/);
 assert.match(picker,/\['hour',24,/); // allow custom picker hour / minute range
 assert.match(picker,/input\.disabled/);
 assert.match(picker,/MutationObserver/);
 assert.match(app,/installGameTimePickers\(\{doc,root:doc\.getElementById\('player-main'\)\}\)/);
 assert.match(build,/'game-time-pickers\.mjs'/);
 assert.match(css,/\.game-time-popup/);
 assert.match(css,/\.route-apply-actions \.primary/);
 assert.match(routePlannerMarkup(),/data-route-time="0"/);
});


test('edit mode uses existing-route buttons, never new-route creation',async()=>{
 const html=routePlannerMarkup(),source=await read('route-planner.mjs'),operations=await read('airline-operations-center.mjs');
 assert.match(html,/id="route-plan-cancel-existing"[^>]*hidden>Cancel route/);
 assert.match(html,/id="route-plan-back"[^>]*>Back to My routes/);
 assert.match(source,/save.textContent=editing\?'Save changes':'Create new route'/);
 assert.match(source,/editingRoute=route;editingFlightNumber=route.flightNumber\|\|null;syncEditActions/);
 assert.match(source,/if\(editingRoute\)return;/);
 assert.match(operations,/target.id==='route-plan-cancel-existing'/);
 assert.match(operations,/r.serverScheduleId\|\|null\)===cancelTarget.scheduleId/);
 assert.match(operations,/!sel.canConfirm/);
});
