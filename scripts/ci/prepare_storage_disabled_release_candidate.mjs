// Review artifact only. No database connection, credentials or deployment.
// The blocked candidate has the exact tested installation body and final COMMIT,
// but cannot execute until a separate, explicitly authorized release is prepared.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const [previewPath,candidatePath,receiptPath]=process.argv.slice(2);
assert.equal(process.argv.length,5);
const manifest=JSON.parse(readFileSync('docs/aircraft-storage-release-manifest.json','utf8'));
assert.equal(manifest.productionAuthorized,false);
assert.equal(manifest.executionMode,'inventory_only');
const combined=manifest.combinedReleaseCandidate;
assert.ok(combined,'Combined isolated rollback evidence is required');
assert.equal(combined.status,'full_package_install_rollback_verified','Full package rehearsal is not verified; candidate generation must remain blocked');
assert.equal(combined.productionAuthorized,false);
assert.equal(combined.installationOrderVerifiedByInventory,true);
assert.equal(combined.installationOrderVerifiedInPostgreSQL,true);
assert.equal(combined.dispatcherScopedRollback.status,'passed');
assert.equal(combined.fullPackageRollback.status,'passed');
assert.equal(combined.fullPackageRollback.verified,true);
assert.equal(combined.disabledControlsFullPackageAssertion,true);
const componentCount=manifest.releaseComponentCount;
assert.equal(manifest.groups.reduce((count,group)=>count+group.components.length,0),componentCount);
assert.equal(combined.components,componentCount);
assert.equal(combined.disabledControlRecords,18);
assert.equal(combined.rollbackRestoredOriginalDispatcher,true);
assert.equal(combined.originalDispatcherDefinitionMd5,manifest.dispatcherFingerprints.originalProductionDefinitionMd5);
assert.equal(combined.combinedDispatcherDefinitionMd5,manifest.dispatcherFingerprints.combinedDefinitionMd5);
const reviewedWorkspaceCommit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
assert.match(reviewedWorkspaceCommit,/^[0-9a-f]{40}$/);
const digest=b=>createHash('sha256').update(b).digest('hex');
const bytes=readFileSync(previewPath);
assert.equal(digest(bytes),combined.rollbackPreviewSha256,'Preview differs from combined rollback evidence');
const sql=bytes.toString('utf8');
assert.ok(sql.startsWith('BEGIN;\n'));
assert.equal(sql.match(/^BEGIN;$/gm)?.length,1);
assert.equal(sql.match(/^ROLLBACK;$/gm)?.length,1);
assert.equal(sql.match(/^COMMIT;$/gm)?.length??0,0);
assert.ok(sql.includes('STORAGE_SCHEMA_REHEARSAL storage_candidate_existing_registry_preflight.sql'));
assert.ok(!sql.includes('STORAGE_SCHEMA_REHEARSAL candidate_registry_fixture.sql'));
assert.ok(sql.indexOf('STORAGE_SCHEMA_REHEARSAL 20261202170000_section9_dispatch_blocker_observability.sql')<sql.indexOf('STORAGE_SCHEMA_REHEARSAL aircraft_storage_commercial_dispatcher_integration_review.sql'));
const rollbackIndex=sql.indexOf('\nROLLBACK;\n');
assert.ok(rollbackIndex>'BEGIN;\n'.length);
const body=sql.slice('BEGIN;\n'.length,rollbackIndex+1);
const block="DO $authorization$\nBEGIN\n RAISE EXCEPTION 'STORAGE_PRODUCTION_INSTALLATION_NOT_AUTHORIZED';\nEND $authorization$;\n";
const output='-- BLOCKED RELEASE CANDIDATE. Not an authorized migration. Do not execute.\n'
 +'-- Combined isolated rollback verification: '+combined.rollbackPreviewSha256+'\n'
 +'-- Tested package source commit: '+combined.basedOnCommit+'\n'
 +'-- Current reviewed workspace commit: '+reviewedWorkspaceCommit+'\n'
 +'\\set ON_ERROR_STOP on\nBEGIN;\n'+block+body+'COMMIT;\n';
assert.equal(output.match(/^BEGIN;$/gm)?.length,1);
assert.equal(output.match(/^COMMIT;$/gm)?.length,1);
assert.equal(output.match(/^ROLLBACK;$/gm)?.length??0,0);
const receipt={status:'blocked_pending_explicit_production_installation_authorization',productionAuthorized:false,
 basedOnCommit:combined.basedOnCommit,reviewedWorkspaceCommit,verifiedRollbackPreviewSha256:combined.rollbackPreviewSha256,
 installationBodySha256:digest(body),blockedCandidateSha256:digest(output),
 components:componentCount,airportCandidates:9,serviceCandidates:6,billingProposals:271,disabledControlRecords:18,
 dispatcherOriginalDefinitionMd5:combined.originalDispatcherDefinitionMd5,
 dispatcherCombinedDefinitionMd5:combined.combinedDispatcherDefinitionMd5,
 excludes:['synthetic_registry_inserts','commercial_runway_correction','facility_approval','billing_class_activation','scheduler_installation','application_deployment'],
 execution:'none',next:'Separate authorization and reviewed production execution boundary required; do not remove the block manually.'};
writeFileSync(candidatePath,output,{mode:0o600,flag:'wx'});
writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n',{mode:0o600,flag:'wx'});
console.log('PASS authorization-blocked disabled-installation candidate assembled from the full rollback-verified input; SHA-256 '+receipt.blockedCandidateSha256);
