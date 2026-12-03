# Combined dispatcher and aircraft-storage cutover review

## Decision

**NO-GO for production backup start and cutover.** The post-commit reversal with populated crew fixtures, compatibility acceptance against the exact deployed application revision, and historical production-sized under-60-minute recovery timing now have verified PASS evidence. Current quota/restriction status, fresh production preflight and owner-approved Dec 3 window are not established; the USB is intentionally disconnected. The prior recovery timing had only 180.7 seconds of margin, so all feasible preparation must finish before the fresh snapshot. No production SQL or release control was activated.

Evidence update based on review workspace commit: `d7ea3e943b9609bc80b614d0b0fe66db9fa7893a`.

## Combined package and protected runner state

The package contains 64 pinned SQL components: dispatcher blocker observability first, followed by the 63 aircraft-storage components. The manifest records the required installation order and the full-package PostgreSQL rollback receipt. The source-test receipt is anchored at `ea7c434056cfcdf4f39001b3b7057ee4443cf770`; commit `449b6ebc83d261c70a81257b723f825b5b5208f3` carries the completed rehearsal evidence. The package and dispatcher fingerprints remain guarded by `scripts/ci/assemble_storage_schema_rehearsal.mjs` and `scripts/ci/prepare_storage_disabled_release_candidate.mjs`.

The candidate generator now records both the tested source commit and the current reviewed workspace commit in the blocked artifact header and receipt. Its database body retains a first-statement exception guard, the 18 disabled-control assertions, and the final transaction boundary. It is an authorization-blocked review artifact, not a production runner. The older private `%LOCALAPPDATA%\Airlinerra-Recovery\scratch\world1-cutover-approval-76a295b6\Invoke-World1-Cutover.ps1` remains preserved at SHA-256 `c66865fb8e1b7b40b40c9368289c7cd9e94deffa579143761706d538117cd960`; its Review mode passed, but it is bound to the expired Dec 2 window and old package hashes. Its original reversal and installed-state assertion files contain no dispatcher-observability references.

A separate EFS-protected private set now exists at `%LOCALAPPDATA%\Airlinerra-Recovery\scratch\world1-combined-cutover-20261203`. It contains the 64-component rollback-only preview (SHA-256 `12040834ada5401172e3eb77a3bbcba1eaf60bf95e3f5e7f32c04b1b0b20fed6`), authorization-blocked candidate (SHA-256 `033ccfa7245c9f26369d44fabb5de977c83a4331f65c9f407e34b4fc5553734c`), combined installed-state assertion (SHA-256 `9d6be212085ab3fde2c05db97377180003fdeb4ae6618896c817d84a8db8ee80`), and combined reversal review copy (SHA-256 `cb10760485a6a73a1c3d26e34d05530094a13904bb3ffd96772c36c03c39bacc`). The assertion checks the combined dispatcher fingerprint, RLS and client privilege state for telemetry. The reversal copy asserts restoration of the original dispatcher fingerprint and retains the RLS-protected telemetry table as residual schema. The new private runner `Invoke-World1-Cutover-Combined64.ps1` is EFS-encrypted (SHA-256 `4ae0eec168a9759c6b737c64353aa3b9e9a23ea9df81836e6c8aa5c4ab6ad26d`); its PowerShell parser check reports zero syntax errors and its read-only Review mode passed. It binds those hashes, the verified Netlify revision, current cron fingerprint, and Dec 3 candidate slot. Its backup gate requires combined post-commit reversal, populated crew fixture acceptance, and under-60-minute end-to-end recovery receipts. Genuine PASS evidence for these technical gates is now recorded; the overall gate remains incomplete until current owner, quota, maintenance, login, live preflight, scheduler, arrival, and USB conditions are verified.

Pinned preview fingerprints from the verified manifest:

- Rollback-only preview: 584,246 bytes; SHA-256 `12040834ada5401172e3eb77a3bbcba1eaf60bf95e3f5e7f32c04b1b0b20fed6`.
- Blocked candidate body: SHA-256 `2d1b3c9b5c5472e08d7a19d3ab1d0b66a7e80d705a5530599eb186d4642e358b`.
- Candidate with authorization guard: SHA-256 `cfb2c11c16461637174a4927b909cc759dc82065d615b2801f1919022eee9022`.
- Combined dispatcher definition MD5: `58febab75534d69d6d50a18178ac97c4`.
- Original dispatcher restored by rollback: definition MD5 `7ef977a05bec5b899d52d1548afbf1d8`, body MD5 `4bb28ed7fe834e7cba4b1fae28677aae`.

## Isolated rehearsal accepted

The existing verified receipt records a PostgreSQL 17.12 synthetic scratch database, with the exact five pinned source function definitions and nine existing registry identities. All 64 components ran inside one transaction; the 18 release controls remained disabled; rollback restored the original dispatcher fingerprints and the normalized whole-schema/data dump matched its pre-test hash (`c421c4f2354e1c881d5514ab6dcfe484496d2bd3c6b983d504fc7a8297ec4019`). The initial transaction rehearsal used empty crew relations matching repository DDL columns and omitted unrelated production roster foreign-key fixtures. A separate post-commit reversal acceptance then used populated synthetic batch, pilot, cabin-member, and duty fixtures matching production constraint shapes; its scoped assertions passed in a rollback transaction.

The focused dispatcher receipt records 11 synthetic modes (3 successful, 8 blocked), three arrival scenarios, no blocker telemetry on successful dispatch, and duplicate dispatch/arrival effects rejected. This does not resolve the historical PA101 departure issue or prove production operational outcomes.

## Refreshed read-only production facts

Database SQL facts below were sampled **2026-12-03 11:28 UTC** through the connected authorized Supabase tools. Project and organization metadata were refreshed at **2026-12-03 12:28 UTC**:

- Supabase project `hwllkabgzaynalahvkpz`: `ACTIVE_HEALTHY`, PostgreSQL 17.11, Pro organization.
- Refreshed metadata still reports project `ACTIVE_HEALTHY`, PostgreSQL 17.11. Organization `lifmwvekivufrqxquvey` is Pro. These management responses expose no current usage totals or organization Fair Use restriction status.
- Database connections: 5 of 60; one non-idle client; no client transaction older than five minutes.
- Scheduler: 25 of 25 cron jobs active. The commercial dispatcher job is scheduled every minute. This is a refreshed count; no scheduler jobs were changed.
- Current sorted cron identity fingerprint (job ID, schedule, command and active flag): MD5 `3989253dbeaedd1c2bda3a2aa851cc3b`.
- Database `default_transaction_read_only` is `off`, so future backup operations must continue to enforce read-only transaction policy in the approved temporary-login/pg_dump workflow.
- World 1 authoritative game date is 2026-12-03. There are two active recurring commercial schedules, PA101 and PA102. No dated occurrence appeared in the read-only lookahead for the 72 hours after the sample, and no dated occurrence overlapped 15:00–16:00 UTC. This does not prove that ungenerated recurrence instances, last-minute schedule changes, or flight-state changes cannot occur; repeat the schedule and movement checks immediately before cutover.
- Production has zero rows in `section9_planned_crew_duties_v1` and `section9_crew_plan_batches_v1` at the sample. The live crew-duty table enforces complete-or-empty actual-release evidence, at most 12-hour duty duration, exactly one pilot or cabin member, and foreign keys to the live crew plan, pilot and cabin crew relations. The rehearsal's empty crew fixtures did not validate production crew data. The two recurring commercial schedules have no generated occurrences in the proposed window, but crew/operation checks remain mandatory at cutover.
- The primary calendar returned no busy blocks for the owner through this evening. This does not replace explicit approval of a newly proposed window or confirm staffing of the required recovery/operations roles.

The Supabase management connection did not expose current organization quota headroom or an organization-level Fair Use restriction indicator. Project health is `ACTIVE_HEALTHY`, authenticated metadata queries succeed, and database `default_transaction_read_only` is `off`, so a database read-only restriction was not observed. The latest owner-provided dashboard snapshot (Dec 2) showed 239.807 GB egress and 85.522 GB storage headroom, but the organization-wide exceeded-quota warning remained. Supabase documents that this warning may persist after a grace period and also describes `402` API responses as a restriction indicator; neither the warning alone nor project health/current direct DB access proves current organization usage or clears all service restrictions. The quota gate remains **unverified**; confirm current organization Usage and service restriction status in the dashboard before backup. See [Supabase Usage Summary](https://supabase.com/kb/troubleshooting/understanding-the-usage-summary-on-the-dashboard-D7Gnle), [egress guidance](https://supabase.com/docs/guides/platform/manage-your-usage/egress), and [Billing FAQ](https://supabase.com/docs/guides/platform/billing-faq).

Netlify's authenticated read-only API verified site `airlinerra.com`: published deploy `6af42a86d42f1fd3fb966666`, state `ready`, production branch `main`, commit `6d2afe8cc7c6aaf461b60cb358b731574608cfd6`, created Nov 11, 2026 08:42:46 UTC. The query did not link or modify the repository. The deployment revision was verified and the exact revision has since passed the 69/69 compatibility acceptance recorded below. Refresh the live deployment revision at backup start; do not repeat those tests unless it changed. No USB query was attempted because the approved drive is disconnected.

## Window and USB plan

The protected runner was bound to **17:00–18:00 CET (16:00–17:00 UTC)** with preliminary checks at **14:00 CET (13:00 UTC)**. Its backup-start cutoff has passed and no owner-decision receipt is present; this candidate is unusable. Do not shift the runner times locally. A new owner-approved window and matching protected decision receipt are required before invoking the date-bound modes. USB stays disconnected until the encrypted archive is ready for copy and read-back.

Minimize USB heat exposure: keep the drive disconnected during all source checks, backup streaming, catalogue review, encryption, and local offline restore preparation. Connect it only when the encrypted bundle is ready; verify physical identity, free space and destination, copy, read back and compare SHA-256, then safely eject and disconnect. The snapshot must remain strictly younger than 60 minutes at the installation decision and immediately before commit. If the required checks and independent restoration cannot finish within the approved timing while the snapshot is fresh, stop and choose another owner-approved window.

## 2026-12-03 acceptance and recovery-timing receipts

| Gate | Result | Evidence |
|---|---|---|
| Exact combined post-commit scoped reversal | PASS | Ran the local-only reversal acceptance against the already installed 64-component package; restored-baseline routine and trigger assertions passed. The acceptance transaction ended with `ROLLBACK`, preserving the installed combined candidate. |
| Populated crew constraints | PASS | Synthetic batch, pilot, cabin-member and duty rows were populated in the disposable database using the production constraint shape. Required role, actual-release completeness, duration, and relationship checks passed. |
| Deployed application compatibility | PASS | Exact revision `6d2afe8cc7c6aaf461b60cb358b731574608cfd6`; **69/69** targeted Node tests passed. No current live deploy lookup was repeated. |
| Retained production archive integrity | PASS | SHA-256 matched for the 93,061,330-byte source dump, 88,539,915-byte encrypted bundle, its retained offline copy, and both 529-byte parameter files. No plaintext contents, keys, or credentials were displayed. USB was not accessed. |
| End-to-end recovery age | PASS, narrow margin | Snapshot `2026-12-01T13:19:45Z`; backup/encryption receipt verified at `13:30:21.774Z`; offline restore receipt file timestamp `14:16:44.284Z`; derived age **56m 59.3s** of 60m, leaving **3m 0.7s**. Restore receipt: transactional restore passed, 10 reconciliation records matched, VM powered off. |
| Local integrity-read timing | Measured | One local read pass: source dump hash 0.298s; encrypted bundle hash 0.186s; offline encrypted copy hash 0.114s; parameter copies 0.017s and 0.004s. These local file-read timings are not production network, USB, or cold-storage estimates. |

The private EFS verification receipt recorded these test/timing results at `2026-12-03T16:05:43Z`; it leaves `approvedUtc` and `approver` blank and all unverified production-gate fields false. No owner decision is inferred. The private runner's Dec 3 `StartBackup` cutoff was 16:00 UTC, which had passed when the receipt was recorded, and its date-specific owner-decision receipt is absent. Do not invoke either backup or cutover mode for this expired candidate. No fresh production backup was started.

## Remaining cutover gates

1. Obtain fresh, authorized evidence that organization quota headroom is sufficient and no active restriction blocks the read-only backup.
2. At backup start, refresh the live Netlify revision and confirm it remains the tested `6d2afe8cc7c6aaf461b60cb358b731574608cfd6`; do not rerun the completed 69-test acceptance unless that revision changed.
3. Before backup, refresh database health, all 25 scheduler identities/fingerprint, active movements, generated and recurring commercial schedule/arrival coverage, crew state, and TLS/temporary-login validity.
4. Confirm the external drive identity, capacity and recovery directory only when the encrypted copy is ready; confirm temperature/stability and sufficient disk capacity for local encrypted staging and offline restoration.
5. Select and explicitly approve a future maintenance slot with named staffing for database cutover, scheduler continuity, Vault recovery, application compatibility and commercial arrival monitoring. The Dec 3 runner slot has expired. Keep the final exact production installation authorization separate until after the fresh backup and isolated recovery verification.

After all gates pass, use the protected backup workflow, review complete archive coverage, encrypt with the verified HKDF recovery procedure, verify USB readback, and restore offline. Require snapshot age strictly under 60 minutes, all existing scheduler/Vault recovery safeguards, all 18 controls disabled, exact preflight fingerprints, and commercial/crew/financial acceptance checks. No production installation SQL, application deployment or release activation has occurred.
