import assert from 'node:assert/strict';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const manifest=JSON.parse(readFileSync('docs/aircraft-storage-release-manifest.json','utf8'));
const billing=JSON.parse(readFileSync('docs/aircraft-storage-billing-class-candidates.json','utf8'));
assert.equal(manifest.productionAuthorized,false);
assert.equal(manifest.executionMode,'inventory_only');
assert.equal(manifest.status,'combined_candidate_full_package_rehearsal_blocked');
const components=manifest.groups.flatMap(g=>g.components).concat(manifest.separateReview);
const paths=components.map(c=>c.path);
assert.equal(paths.length,new Set(paths).size,'Duplicate component');
const releaseComponents=manifest.groups.flatMap(g=>g.components);
const storagePaths=components.filter(c=>c.path.startsWith('server/sql/aircraft_storage_')).map(c=>c.path);
assert.deepEqual([...storagePaths].sort(),readdirSync('server/sql').filter(x=>/^aircraft_storage_.*\.sql$/.test(x)).map(x=>'server/sql/'+x).sort(),'Storage SQL inventory completeness');
assert.equal(releaseComponents.length,manifest.releaseComponentCount,'Release component count');
assert.deepEqual(manifest.installationOrder,[
 'supabase/migrations/20261202170000_section9_dispatch_blocker_observability.sql',
 'server/sql/aircraft_storage_commercial_dispatcher_integration_review.sql'
]);
assert.deepEqual(releaseComponents.slice(0,manifest.installationOrder.length).map(c=>c.path),manifest.installationOrder,'Observability migration and storage dispatcher integration must be release steps one and two');
assert.deepEqual(manifest.groups.slice(0,2).map(g=>g.name),['dispatcher_observability','dispatcher_storage_integration']);
assert.deepEqual(releaseComponents.filter(c=>!c.path.startsWith('server/sql/aircraft_storage_')).map(c=>c.path),[manifest.installationOrder[0]],'Unapproved non-storage component');
for(const c of components){
 const bytes=readFileSync(c.path);
 const actual=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
 assert.equal(actual,c.gitBlobSha,'SQL revision drift: '+c.path);
 assert.equal(createHash('sha256').update(bytes).digest('hex'),c.sha256,'SQL SHA-256 drift: '+c.path);
}
const combined=manifest.combinedReleaseCandidate;
assert.equal(combined.status,'full_package_rehearsal_blocked');
assert.equal(combined.installationOrderVerifiedByInventory,true);
assert.equal(combined.installationOrderVerifiedInPostgreSQL,true);
assert.equal(combined.dispatcherScopedRollback.status,'passed');
assert.equal(combined.dispatcherScopedRollback.restoredDefinitionMd5,manifest.dispatcherFingerprints.originalProductionDefinitionMd5);
assert.equal(combined.dispatcherScopedRollback.restoredBodyMd5,manifest.dispatcherFingerprints.originalProductionBodyMd5);
assert.equal(combined.fullPackageRollback.verified,false);
assert.equal(combined.fullPackageRollback.transactionRolledBack,true);
assert.equal(combined.disabledControlRecords,18);
assert.equal(combined.disabledControlsFullPackageAssertion,false);
assert.equal(combined.productionInstallationExecuted,false);
assert.equal(combined.storageControlsActivated,false);
assert.equal(combined.applicationDeploymentExecuted,false);
assert.equal(combined.usbDriveAccessed,false);
const assemblySource=readFileSync('scripts/ci/assemble_storage_schema_rehearsal.mjs','utf8');
const releaseChecks=assemblySource.match(/DO \$rehearsal\$([\s\S]*?)END \$rehearsal\$;/)?.[1];
assert.ok(releaseChecks,'Missing all-controls-disabled release assertion');
assert.equal((releaseChecks.match(/NOT EXISTS\(SELECT 1 FROM airlinerra_game\./g)||[]).length,18,'Expected exactly 18 separate disabled storage control guards');
const candidatePath=join(tmpdir(),'airlinerra-blocked-candidate-'+randomUUID()+'.sql'),receiptPath=candidatePath+'.json';
const blockedRunner=spawnSync(process.execPath,['scripts/ci/prepare_storage_disabled_release_candidate.mjs','docs/aircraft-storage-release-manifest.json',candidatePath,receiptPath],{encoding:'utf8'});
assert.notEqual(blockedRunner.status,0,'Unverified full package must block candidate generation');
assert.match(blockedRunner.stderr,/Full package rehearsal is not verified/);
assert.equal(existsSync(candidatePath),false,'Blocked runner must not write an SQL candidate');
assert.equal(existsSync(receiptPath),false,'Blocked runner must not write a release receipt');
assert.equal(billing.status,'proposed_game_balance_review_not_approved');
const ids=new Set(),totals={regional:0,narrowbody:0,widebody:0},counts={regional:0,narrowbody:0,widebody:0};
for(const f of billing.families){
 assert.ok(Number.isSafeInteger(f.family_id)&&f.family_id>0);
 assert.ok(!ids.has(f.family_id),'Duplicate aircraft family');
 ids.add(f.family_id);
 assert.ok(f.family_name&&f.manufacturer_name);
 assert.ok(Object.hasOwn(totals,f.billingClass));
 assert.ok(Number.isSafeInteger(f.configurations)&&f.configurations>0);
 totals[f.billingClass]+=f.configurations;
 counts[f.billingClass]++;
}
assert.equal(ids.size,81);
assert.deepEqual(totals,{regional:129,narrowbody:75,widebody:67});
assert.deepEqual(counts,{regional:46,narrowbody:19,widebody:16});
console.log('PASS pinned '+storagePaths.length+' storage SQL files and '+releaseComponents.length+' release components; exact Git blob and SHA-256 fingerprints');
console.log('PASS proposed pricing classification: 81 families, 271 configurations; production not authorized');

const familyBytes=readFileSync('docs/aircraft-storage-billing-class-candidates.json');
const configurationReview=JSON.parse(readFileSync('docs/aircraft-storage-billing-configuration-candidates.json','utf8'));
assert.equal(configurationReview.status,'proposed_game_balance_review_not_approved');
assert.equal(configurationReview.catalogueDate,billing.catalogueDate);
assert.equal(configurationReview.familyMappingBlob,createHash('sha1').update('blob '+familyBytes.length+'\0').update(familyBytes).digest('hex'),'Family review drift');
const configurationIds=new Set(),familyCounts=new Map(),families=new Map(billing.families.map(f=>[f.family_id,f]));
for(const c of configurationReview.configurations){
 assert.ok(Number.isSafeInteger(c.configuration_id)&&c.configuration_id>0);
 assert.ok(Number.isSafeInteger(c.variant_id)&&c.variant_id>0);
 assert.ok(typeof c.configuration_code==='string'&&c.configuration_code.length>0);
 assert.ok(!configurationIds.has(c.configuration_id),'Duplicate configuration ID');
 configurationIds.add(c.configuration_id);
 assert.ok(families.has(c.family_id),'Unknown aircraft family');
 assert.equal(c.billingClass,families.get(c.family_id).billingClass,'Family/class mismatch: '+c.configuration_id);
 familyCounts.set(c.family_id,(familyCounts.get(c.family_id)||0)+1);
}
assert.equal(configurationIds.size,271);
for(const f of billing.families) assert.equal(familyCounts.get(f.family_id),f.configurations,'Family configuration count mismatch');
const seedSql=readFileSync('server/sql/aircraft_storage_billing_class_staging_review.sql','utf8');
const seedBlock=seedSql.split('INSERT INTO airlinerra_game.storage_billing_class_candidates_v1 VALUES\n');
assert.equal(seedBlock.length,2);
const lines=seedBlock[1].slice(0,seedBlock[1].indexOf(';')+1).trim().split('\n');
const sqlRows=lines.map(line=>{
 const match=line.match(/^\((\d+),(\d+),(\d+),'([^']+)','(regional|narrowbody|widebody)'\)[,;]$/);
 assert.ok(match,'Unrecognized configuration seed row');
 return {configuration_id:Number(match[1]),family_id:Number(match[2]),variant_id:Number(match[3]),configuration_code:match[4],billingClass:match[5]};
});
assert.deepEqual(sqlRows.sort((a,b)=>a.configuration_id-b.configuration_id),[...configurationReview.configurations].sort((a,b)=>a.configuration_id-b.configuration_id),'SQL seed differs from reviewed configuration inventory');
console.log('PASS exact 271-row billing seed matches all 81 reviewed families and configuration identities');
