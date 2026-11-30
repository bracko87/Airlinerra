# Aircraft storage release readiness — 30 November 2026

Review only. No approval to install, merge to main, deploy application or activate storage.

## Verified evidence
- The persistent rehearsal installed all 63 components on a disposable schema clone at commit `83b1ee770d6f441069c264620d3dd2402bd87fdd`. A fresh connection confirmed persistence and all 18 disabled controls. The registry was preserved and a repeat installation was refused without structural drift. [GitHub Actions run 46394773614](https://github.com/bracko87/Airlinerra/actions/runs/46394773614)
- The locally assembled rollback preview matched SHA-256 `02757e35a57788b2a22250701c6d2c8bf544f91646253cb3d6e6a7fb09876326`. The existing candidate script generated a blocked SQL artifact with SHA-256 `cf16977286859b0037c17d20e1855ce877046d56981d570c8b720dd19ff48eec`, independently checked from the file bytes.
- On disposable local PostgreSQL 17, the exact candidate raised `STORAGE_PRODUCTION_INSTALLATION_NOT_AUTHORIZED` and `psql` exited with code 3 before any installation component or final commit. A fresh connection showed identical schema and relation fingerprints.
- Synchronized review commit 84f7d9c84147f136cb13e34ad6d45624aac7c1d1 includes main 63a904b329e56094f7c5424ae8dde10a8a3f51a0. Eight workflow runs successful. Route planner suite 661/661, application build successful, both factory lease budget tests passed. Other runs: 46154422548, 46154422589, 46154422568, 46154422590, 46154422640, 46154422572, 46154419157.
- No production data copied into the disposable clone except separately recorded minimal public airport identity fixtures.

## Final pre-production review — 30 November 2026

- Remote `main` was `63a904b329e56094f7c5424ae8dde10a8a3f51a0`, the same commit recorded in the combined application review. It is an ancestor of reviewed head `9f249363d06d228001bcdaa5489ad9279057ee9f`. The branch comparison was 0 main-only and 369 review-only commits. No new main-side change was identified. The pinned installation SQL is unchanged since disposable storage regression commit `bcfcec6d6eb84ffbcc7c26ea427e92fde272630d`. Confirm the currently deployed application revision and pending independent migrations before the window.
- Production project `hwllkabgzaynalahvkpz`, PostgreSQL 17.11, was queried in explicit read-only transactions between 12:46 and 12:50 UTC. All four function fingerprints and the validated ledger `valid_entry_kind` constraint matched the pinned preflight. The checked functions were automatic fuel supply (`ec884e2b3c7fae76b7fe129067f32e2c`), departure fuel verification (`8485598ffa10225b14b17adbc2a45867`), the maintenance dispatch window (`55a3903eb1fa311df18a51e90f666676`) and the automatic dispatcher (`7ef977a05bec5b899d52d1548afbf1d8`). The ledger matched `8acbb97bdb2207e8ceae41f2d6f3f216`.
- All nine airport identities matched the pinned source type, source ID, country, ident and GPS code. The idents were KMHV, KMZJ, KVCV, EGBP, EGDX (GPS EGSY), YBAS, LETL, KROW and LFBT. The live catalogue had 271 rows and 271 distinct IDs, with exact four-column coverage in both directions. The one live fleet row had a reviewed configuration mapping. Billing-class approval remains separate.
- None of the 168 statically identified package table, view, type, sequence or routine names were present in the checked schemas. Additional storage-name catalog checks returned zero relations, routines and trigger functions. All 25 existing cron jobs were active, zero matched aircraft-storage name or command patterns, and one directly called the commercial dispatcher.
- The World 1 atomic event isolation, normal crew enforcement, delayed crew binding and crew movement capture switches were false. The signed writer matched the package's source anchors, with the shared dispatcher advisory lock before the airline-lock insertion point and the aircraft lock after it. Anon, authenticated and service_role lacked execute permission on both the dispatcher and signed writer. The snapshot contained two World 1 commercial signed departures and two paired arrivals, zero unmatched departures across movement sources, and zero crew binding rows. This baseline must be refreshed for the maintenance window.
- Disposable regression exercised ordinary dispatch with controls disabled, legacy arrival and replay with advisory crew failure, and arrival continuity for a previously storage-bound flight after disabling binding. It also exercised rollback of movement, fuel and crew effects on arrival failure. The separate enabled `pg_cron` test produced one monthly charge across two executions and removed its test job. Live arrival behavior after installation remains a window observation. [Storage regression run](https://github.com/bracko87/Airlinerra/actions/runs/46383632695)
- Installed defaults keep all 18 release records disabled. Booking functions check their release rows, the worker exits when its flags are off, and candidate data contains zero approved billing classes. The pinned component list excludes the separate cron registration component and contains no `cron.schedule` call. The reviewed database installation therefore supplies neither a storage schedule nor permission for fresh storage bookings or background billing. The existing commercial job still calls a dispatcher whose implementation would change.

## Production installation checklist

### Recovery update

The operator verified the Pro plan, eight daily physical backups visible, latest `2026-11-30 06:06:10 UTC`, PITR off, scheduled maintenance in progress and an exceeded-usage warning. After maintenance, the database owner must confirm project health and quota headroom, capture a fresh logical backup, and prove recovery on an isolated target with schedulers and external workers disabled. Keep the managed physical backup as the fallback. The logical backup and drill are pending. [Recovery runbook](AIRCRAFT_STORAGE_RECOVERY_RUNBOOK_2026-11-30.md)

The Windows PostgreSQL 17.12 synthetic test passed the snapshot, archive copy, transactional restore, scheduler exclusion and all nine reconciliation checks. The runbook records the tested startup command. Confirm the offline VM, independent encrypted copy and escrow recovery before using production data. The synthetic test used two loopback clusters on one workstation. [Synthetic results and independent recovery procedure](AIRCRAFT_STORAGE_RECOVERY_RUNBOOK_2026-11-30.md#recorded-synthetic-recovery-results)

The World 1 package is prepared for review with the exact blocked candidate, target identity and atomic acceptance contract. Its guard remains in place. Execution approval, the maintenance window and the cutover backup receipt are pending. [World 1 installation review package](AIRCRAFT_STORAGE_WORLD1_INSTALLATION_REVIEW_2026-11-30.md)

### Before scheduling

- [ ] Obtain explicit authorization for disabled database installation and independently review a target-specific execution package, with target, operator, immutable input digests and expected grants recorded. The blocked artifact remains a review artifact.
- [ ] Have the database owner verify the managed fallback after maintenance and approve the fresh logical snapshot and isolated restore evidence. Record the selected recovery point in UTC, the recovery owner, measured recovery time, acceptable data loss and the plan for reconciling later transactions. [Supabase Database Backups](https://supabase.com/docs/guides/platform/backups)
- [ ] Agree on a low-traffic UTC window with database, dispatch and application owners. Freeze concurrent schema and application deployments. Coordinate treatment of the current dispatcher job and other conflicting writers. Drain or explicitly account for each unmatched departure and arrange continuous arrival handling. Allocate time for lock acquisition, post-commit observation and a recovery decision. No window is booked.

### Inside the authorized transaction

- [ ] Fail on any error or lock timeout. Verify target, role, digests, expected existing grants, exact function and ledger fingerprints, signed-writer anchors, all nine registry identities, bidirectional catalogue coverage and object absence. Keep relevant inputs stable with reviewed locks and writer coordination. Capture baseline cron definitions, movement and crew policy, arrivals, bookings and ledger counters using the same cutover boundary.
- [ ] Install the reviewed disabled payload atomically. Before commit, assert nine inactive priced facilities, six service proposals and 271 billing proposals, with zero approved billing assignments, operational profiles or final facility reviews. Assert all 18 release records and every worker flag remain disabled, no new storage booking, handoff, movement or billing rows exist, the registry and shared policies match baseline, existing commercial grants are preserved, and cron definitions are unchanged. Abort before commit on any mismatch.

### After commit

- [ ] From a fresh read-only connection, repeat the disabled-state, grants and cron assertions. Confirm ordinary dispatch operates and reconcile the next eligible arrival and crew history with the pre-window baseline. Check for duplicate movements, fuel or ledger effects, storage jobs, charges, and new lock waits. Obtain operations sign-off before closing the window.
- [ ] If a transaction fails, confirm rollback and diagnose before retrying. If a check fails after commit, keep release controls disabled and escalate to the recovery owner for a reviewed forward repair or coordinated restore. Restore requires separate approval and agreement on downtime and post-recovery reconciliation.

## Distinct approvals
- Disabled database installation only: nine inactive candidate facilities; six service proposals; 271 billing proposals; no scheduler, application deployment or activation. Keep main unchanged during installation review.
- Application deployment: separate approval and smoke checks of existing fleet, factory budget, route and finance functions.
- Operational activation: separate approval for class mappings, individual facility readiness, service and access rules, and worker/booking release order. Roswell runway correction and unverified operational/pavement status remain separate blockers. Do not bulk activate.

Agreed monthly prices USD 4000 / 8000 / 15000; unlimited storage duration and occupancy. No production changes performed.
