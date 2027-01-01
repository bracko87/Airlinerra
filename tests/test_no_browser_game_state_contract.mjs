/** Regression barrier: in the authenticated player website, browser storage
 * must NEVER be used as the persistence destination for game records.
 * Developer-only fake-account previews are intentionally isolated and are NOT
 * the real game. Browser Auth credentials are managed by Supabase Auth only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const site=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../website');
const demoOnly=new Set([
 'local-demo-session.mjs',
 'local-onboarding-draft.mjs',
 'dev-only/registration.mjs',
 'dev-only/state.mjs'
]);
async function sourceFiles(dir=''){
 const entries=await readdir(path.join(site,dir),{withFileTypes:true});
 const out=[];
 for(const e of entries){
  const rel=path.posix.join(dir,e.name);
  if(e.isDirectory()){
   if(['node_modules','assets','dev-data'].includes(e.name))continue;
   out.push(...await sourceFiles(rel));
  }else if(/\.(?:js|mjs)$/i.test(e.name))out.push(rel);
 }
 return out;
}
// Fleet groups are UI preferences, never authoritative fleet ownership or game records.
function withoutFleetGroupPreference(source){
 const group=source.match(/function saveFleetGroups\(\)\{[\s\S]*?\n \}/)?.[0];
 assert.ok(group,'fleet group preference must have a dedicated save function');
 assert.match(source,/const fleetGroupKey=\(\)=>data\.connected&&data\.airline\?\.id\?'airlinerra:fleet-groups:v1:'\+identity\+':'\+data\.airline\.id:null/);
 assert.match(group,/storage\.setItem\(key,JSON\.stringify\(fleetGroups\)\)/);
 assert.equal([...group.matchAll(/\.setItem\s*\(/g)].length,1);
 return source.replace(group,'');
}
// A pending idempotency request is not an employment record. Keep the same
// request across transport errors, and only clear it after a server response.
function withoutPendingCrewRequest(source){
 assert.match(source,/const pendingKey=id=>'airlinerra:crew-hire-pending:'\+id/);
 assert.match(source,/pending=\{\.\.\.quote\.payload,requestId,monthlyLimitUsd:/);
 assert.match(source,/await data\.fleetClient\.crewHireConfirm\(pending\)/);
 assert.match(source,/if\(r\?\.airlineId!==id\|\|typeof r\.status!=='string'\)throw/);
 assert.match(source,/localStorage\?\.removeItem\(pendingKey\(id\)\)/);
 const write='store.setItem(pendingKey(id),JSON.stringify(pending))';
 assert.equal(source.split(write).length,2);
 return source.replace(write,'');
}
test('all player site modules prohibit browser writes outside developer-only demo modules',async()=>{
 const files=await sourceFiles();
 assert.ok(files.length>=45,'inspect the complete game site, not one file');
 for(const filename of files){
  const source=await readFile(path.join(site,filename),'utf8');
  if(demoOnly.has(filename))continue;
  const forbidden=[
   /\b(?:localStorage|sessionStorage)\s*(?:\.|\[)\s*setItem\s*\(/g,
   /\b(?:storage|session|store)\s*\?*\.\s*setItem\s*\(/g,
   /\bindexedDB\s*\.\s*open\s*\(/g
  ];
  for(const rule of forbidden)
   assert.doesNotMatch(filename==='airline-workspace.mjs'?withoutFleetGroupPreference(source):filename==='crew-hiring-panel.mjs'?withoutPendingCrewRequest(source):source,rule,'Forbidden browser game data write in '+filename);
 }
});
test('developer-only browser drafts cannot become authoritative signed-in game records',async()=>{
 const read=filename=>readFile(path.join(site,filename),'utf8');
 const [app,workspace,operations,office,cabin,planner,store]=await Promise.all([
  read('player-app.mjs'),read('airline-workspace.mjs'),
  read('airline-operations-center.mjs'),read('airline-airports-office.mjs'),
  read('cabin-services-manager.mjs'),read('route-planner.mjs'),
  read('player-draft-store.mjs')
 ]);
 assert.match(app,/if\(!preview\|\|!playerData\)return;/);
 assert.match(workspace,/await database\.update\('workplan'/);
 assert.match(operations,/await playerStore\.update\('workplan'/);
 assert.match(office,/await live\.playerDraftStore\.update\('workplan'/);
 assert.match(cabin,/No browser-only writes/);
 assert.match(planner,/No route or flight was saved/);
 assert.doesNotMatch(store,/\.setItem\s*\(/);
});
