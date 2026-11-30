# Aircraft storage release readiness — 30 November 2026

Review only. No approval to install, merge to main, deploy application or activate storage.

## Verified evidence
- The persistent rehearsal installed all 63 components on a disposable schema clone at commit `83b1ee770d6f441069c264620d3dd2402bd87fdd`. A fresh connection confirmed persistence and all 18 disabled controls. The registry was preserved and a repeat installation was refused without structural drift. [GitHub Actions run 46394773614](https://github.com/bracko87/Airlinerra/actions/runs/46394773614)
- The locally assembled rollback preview matched SHA-256 `02757e35a57788b2a22250701c6d2c8bf544f91646253cb3d6e6a7fb09876326`. The existing candidate script generated a blocked SQL artifact with SHA-256 `cf16977286859b0037c17d20e1855ce877046d56981d570c8b720dd19ff48eec`, independently checked from the file bytes.
- On disposable local PostgreSQL 17, the exact candidate raised `STORAGE_PRODUCTION_INSTALLATION_NOT_AUTHORIZED` and `psql` exited with code 3 before any installation component or final commit. A fresh connection showed identical schema and relation fingerprints.
- Synchronized review commit 84f7d9c84147f136cb13e34ad6d45624aac7c1d1 includes main 63a904b329e56094f7c5424ae8dde10a8a3f51a0. Eight workflow runs successful. Route planner suite 661/661, application build successful, both factory lease budget tests passed. Other runs: 46154422548, 46154422589, 46154422568, 46154422590, 46154422640, 46154422572, 46154419157.
- No production data copied into the disposable clone except separately recorded minimal public airport identity fixtures.

## Before requesting production installation approval
1. Recheck current main, the exact candidate digest, source functions and ledger fingerprints, nine airport registry identities, existing storage object absence, and existing aircraft configuration coverage using read-only queries. Check dependencies and live operational baselines; do not infer full live-data compatibility from schema-only verification.
2. Review shared commercial dispatcher and crew history changes under disabled controls, including non-atomic departure path and existing in-flight arrivals. Confirm no new scheduler or booking path can run on installation alone. Resolve any gaps before installation approval.
3. Confirm backup/PITR availability, recovery point and a coordinated maintenance window; a full restore can lose unrelated transactions. No production backup has been created or verified by this review.
4. Prepare a separate target-specific execution package with explicit authorization, atomic preflight and post-install assertions. Current blocked candidate must never be executed or manually unblocked.

## Distinct approvals
- Disabled database installation only: nine inactive candidate facilities; six service proposals; 271 billing proposals; no scheduler, application deployment or activation. Keep main unchanged during installation review.
- Application deployment: separate approval and smoke checks of existing fleet, factory budget, route and finance functions.
- Operational activation: separate approval for class mappings, individual facility readiness, service and access rules, and worker/booking release order. Roswell runway correction and unverified operational/pavement status remain separate blockers. Do not bulk activate.

Agreed monthly prices USD 4000 / 8000 / 15000; unlimited storage duration and occupancy. No production changes performed.
