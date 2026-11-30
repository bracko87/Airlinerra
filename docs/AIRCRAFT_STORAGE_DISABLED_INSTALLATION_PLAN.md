# Disabled aircraft storage installation plan
Candidate only. Production deployment and facility activation are not authorized.

The 63-component persistent rehearsal and blocked-candidate verification are complete. Use the [final pre-production review and installation checklist](AIRCRAFT_STORAGE_RELEASE_READINESS_2026-11-28.md) for current evidence, recovery requirements and authorization gates. The 62-component receipts and earlier workflow instructions below record the review history.

## Verified baseline and revision boundary
Private rehearsal 46066000877 at 6ca40a133a8984b1a26229550206db2bef6acc02 successfully installed and rolled back 62 components and all candidate data on a schema clone with minimal registry fixture. The subsequent Tarbes dimension restrictions passed isolated regression 46067397627 at f852d2269df836594a4330c097e1207783b5aa25 and were subsequently included in successful private runs 46127961768 and 46151229346. Use exact current manifest blob pins; historical receipts must not be treated as approval for a changed component.

## Package boundary
- One atomic transaction, 63 pinned components in manifest order. The rollback preview ends in ROLLBACK. The blocked review candidate contains an authorization guard before any installation statement. The intended release package requires existing registry identities.
- Require exact existing nine registry identities and current source compatibility before any future authorized installation.
- Nine candidate records and uniform USD 4000/8000/15000 prices; six service proposals; 271 classification proposals. No active billing class assignments, staged operational profiles or final facility reviews.
- All 18 activation control records present and disabled. Exclude separate read-only preflight and background cron component from the installation payload. No scheduler job creation, commercial runway inventory changes, new airport commercial rights or application deployment.
- Before authorization: confirm the exact output digest and commit pin from the completed private clone rehearsal, then complete the manual deployment review, restore/backup procedure and application compatibility assessment.

The commercial lock-order revision adds a source-guarded signed movement patch as the 63rd component. The revised preview fails closed on missing or changed registry identities and missing source fingerprints. The manifest records matching rollback, persistent installation and blocked-candidate evidence for this revision.

## Blocked release candidate — 28 November 2026
Persistent rehearsal 46151229346 committed all 62 ordered components on a disposable schema clone, reconnected and verified disabled states, preserved registry rows and rejected repeat installation. Verified rollback preview SHA-256: 5f49d38e1485c01fa7cfa74819b12a25bdc3b1c8ff089955d3a5ce287a94e706.
The new candidate builder consumes this exact digest and the persistent rehearsal receipt. It generates an SQL review artifact with the same body, an explicit final COMMIT, and an unconditional authorization error before any installation statement. It also generates a separate digest receipt. Neither file belongs in supabase/migrations; routine CI must prove execution is rejected. Do not manually remove the guard.

## Installation and recovery checklist
- Before approval: review branch differences against the current production application, current dispatcher and ledger sources, existing role grants, and all pending independent migrations. Full commercial runtime parity on real data is not established by the schema clone.
- Before any authorized installation: identify database backup/PITR coverage and a verified recovery point, record the exact candidate and approved target, schedule a maintenance window and pause conflicting deployment/schema writers. Confirm existing operation and ledger baselines. No live credentials in repository or CI artifacts.
- Installation must be atomic, fail on any source drift, retain every candidate inactive and leave application/scheduler unchanged. If transaction fails, rollback and inspect before retrying. After successful commit, run read-only verification and compare pre/post operational baselines before authorizing any further changes.
- After commit, do not indiscriminately restore the whole live database or drop the schema: either could lose unrelated transactions. If needed use a separately reviewed forward repair, or coordinated restore with explicit acceptance of recovery-point data loss. Once activated, suspend new work while preserving signed arrival and billing settlement continuity.
- The authorized execution package and target-specific preflight must be separately reviewed and approved; the blocked candidate does not authorize installation.

## Installation versus activation
1. Review-only build against exact manifest and current registry prerequisites; verify source compatibility and disabled state assertions.
2. Obtain explicit approval for database installation only. Separately design execution boundary and verify real data preconditions inside the transaction; any mismatch aborts. Installation must precede exposing storage controls in the application.
3. With installation confirmed, approve class assignments and each facility independently using exact current readiness evidence. No bulk approval based on candidate status.
4. Enable scheduler and player booking only after verified operational and financial controls. Preserve signed arrival and settlement continuity if suspending new bookings; do not blindly drop installed objects when active movements or sessions exist.

## Roswell independent airport correction
Source: data/airports/startup/runways_3140.csv, historical row:
```
3856,US,244233,03,21,13000,3962.4,150,45.7,PEM,YES,YES,YES,KROW
```
Other source rows include closed 12/30 (244234) and currently present 17/35 (244235). Live registry longest qualifying runway is 3050.4 m ASP; live runway inventory contains only 244235. Published evidence corroborates 03/21 dimensions: https://www.airnav.com/airport/KROW and https://vfrmap.com/fe?q=KROW&req=get_afd . Historical PEM code and published concrete description require explicit normalization; do not infer live operational status from historical source is_open. Keep 12/30 excluded. Review shared longest-runway selection and commercial compatibility before any inventory correction. This change is not part of storage installation. ROW activation remains blocked.

## Current blockers
Verify exact nine live registry identities at execution; settle game-only pavement/width policy, access and runway operational status before activation; complete application compatibility and production backup/recovery review; obtain explicit authorization. Do not enable any production release switches.

## 30 November 2026 private installation verification

The verified SQL reference is `bcfcec6d6eb84ffbcc7c26ea427e92fde272630d`. The 63-component existing-registry preview has assembly SHA-256 `02757e35a57788b2a22250701c6d2c8bf544f91646253cb3d6e6a7fb09876326`. The local package hash and shell syntax check passed. The manual workflow dispatch from this session failed before GitHub accepted it because the sandbox blocked the GitHub API connection. The connected GitHub integration can inspect workflow runs and has no dispatch action. Neither historical run published a clone artifact. The current repository secret configuration could not be inspected.

The prior rollback run [46127961768](https://github.com/bracko87/Airlinerra/actions/runs/46127961768) and persistent run [46151229346](https://github.com/bracko87/Airlinerra/actions/runs/46151229346) succeeded for the 62-component package. Their receipts remain historical. The revised compatibility evidence covers the dispatcher, leasing billing, ledger reconciliation, crew reservations and maintenance checks on disposable fixtures. The private rollback run verified the five existing source fingerprints and restored seven structural categories. Persistent clone checks and live operational compatibility remain open. [Storage review](https://github.com/bracko87/Airlinerra/actions/runs/46383632695) · [Leasing review](https://github.com/bracko87/Airlinerra/actions/runs/46383641325) · [Fuel custody and cancellation regression](https://github.com/bracko87/Airlinerra/actions/runs/46383641305)

### Run the private rehearsal

1. Have an authorized repository operator verify that the existing `AIRLINERRA_SCHEMA_READONLY_URL` Actions secret is configured and usable. If the secret gate fails, the operator must configure an approved TLS read-only schema connection in GitHub Actions secrets. Keep the value in the secret store.
2. From a GitHub session with workflow dispatch access, run **Airlinerra private schema-only baseline and restore gate** on `feature/aircraft-leasing-billing-review` with `storage_schema_rehearsal=true`. Record the run ID and exact head SHA. The workflow captures only schema metadata under read-only settings and restores it to an ephemeral local clone.
3. Inspect the rollback run for all source checks, the nine registry identity assertions, the 18 disabled control records, unchanged registry rows, and matching structural fingerprints after rollback. A successful workflow that stops at the new-receipt gate provides rollback evidence only. Record the actual preview SHA-256 and the successful rollback receipt in the manifest.
4. Dispatch the same workflow on the branch containing that receipt. Require the disposable session witness, the commit and reconnect assertions, the nine unchanged identities, the 18 disabled controls, and rejection of duplicate installation with identical post-rejection structural fingerprints. Record the second run ID, its commit and its exact verified preview SHA-256. Compare the private source compatibility results for dispatcher, fuel, maintenance and ledger against the disposable leasing and crew evidence before marking compatibility complete.

### Recovery evidence required before release

Use the production project's Database Backups and Point in Time screens in read-only review. Record the latest successful backup, the earliest and latest available recovery points in UTC if PITR is enabled, the intended pre-install recovery point, the recovery owner, and the agreed recovery time and data-loss targets. Capture evidence of an authorized restore drill on an isolated target and account separately for Storage API objects where relevant. Project-specific backup coverage, PITR and recovery readiness remain unverified. [Supabase Database Backups](https://supabase.com/docs/guides/platform/backups)

## Verified 63-component rollback receipt

Run [46386431561](https://github.com/bracko87/Airlinerra/actions/runs/46386431561) at `1c451d2f207856b22a121022cc751a168731a9d8` verified preview SHA-256 `02757e35a57788b2a22250701c6d2c8bf544f91646253cb3d6e6a7fb09876326`. The private clone matched five source fingerprints. The preview rejected missing and changed registry identities, preserved all nine fixture identities and restored seven schema categories after rollback. The preview asserted all 18 release controls were disabled. The run stopped at the receipt gate before the persistent stage.

The matching persistent run completed at `83b1ee770d6f441069c264620d3dd2402bd87fdd` and verified persistence, disabled controls, registry preservation and duplicate-installation refusal. The generated 63-component candidate was independently hashed and rejected by the authorization guard on disposable PostgreSQL. [Persistent rehearsal](https://github.com/bracko87/Airlinerra/actions/runs/46394773614)
