# Airlinerra World 1 disabled installation review package

| Item | Reviewed value |
| --- | --- |
| Intended target | Supabase project `hwllkabgzaynalahvkpz`, database `postgres`, World 1 |
| Review branch | `feature/aircraft-leasing-billing-review` |
| Review base | `080e6316da388df27409cdbf72802aa939bd2b16` |
| Pinned components | 63 in manifest order, existing-registry mode |
| Persistent rehearsal | GitHub Actions `46394773614` at `83b1ee770d6f441069c264620d3dd2402bd87fdd` |
| Rollback preview SHA-256 | `02757e35a57788b2a22250701c6d2c8bf544f91646253cb3d6e6a7fb09876326` |
| Installation body SHA-256 | `76ec83c45951a02e3d4ae887a312c28d9cb336a83982cf802d6104b325b4eb97` |
| Blocked candidate SHA-256 | `cf16977286859b0037c17d20e1855ce877046d56981d570c8b720dd19ff48eec` |
| Authorization | Blocked. Operator, UTC window, cutover backup receipt and execution approval pending. |

The package consists of the [manifest and pins](aircraft-storage-release-manifest.json), the exact blocked SQL and generated receipt, the [recovery runbook](AIRCRAFT_STORAGE_RECOVERY_RUNBOOK_2026-11-30.md), and the target assertions below. The existing scripts regenerate the review artifacts from the checkout into a local directory:

```powershell
node scripts/ci/assemble_storage_schema_rehearsal.mjs "$out/preview.sql" --existing-registry-data
node scripts/ci/prepare_storage_disabled_release_candidate.mjs "$out/preview.sql" "$out/blocked-candidate.sql" "$out/blocked-candidate-receipt.json"
Get-FileHash -Algorithm SHA256 -LiteralPath "$out/blocked-candidate.sql"
```

Set `$out` to an existing local review directory outside the checkout with fresh output paths. This package is for review. The generated SQL retains the unconditional authorization exception. An authorized runner must be prepared separately after sign-off and independently checked against the exact installation body and this target contract.

## Cutover acceptance contract

1. **Before the transaction.** Record approved operator and target from the dashboard, current main and deployed app revisions, planned UTC start and end, and the fresh cutover backup receipt with verified hash and restore evidence. Resolve the usage warning and confirm there is no active provider maintenance. Coordinate the existing commercial dispatcher job, other writers and owners for arrival coverage. Document the disposition of any existing in-flight departures. Freeze unrelated schema and application deployments. Validate target endpoint and TLS binding independently of database name, which may match on other projects.
2. **Atomic preflight.** The authorized runner must use one transaction, stop on the first error and preserve the reviewed per-lock and per-statement timeouts of 5 s and 60 s. Confirm the expected database and installer role, review digest, four function fingerprints and validated ledger constraint, signed writer lock anchors, existing execute grants, nine registry identities, bidirectional 271-row configuration coverage, and absence of package objects. Retain the existing registry lock and coordinate concurrency so the other checked sources and baseline cannot drift before commit. Capture baseline cron definitions and active state, dispatcher and crew policies, movement/crew history, booking and financial counts. Abort on drift, unplanned work or lock timeout.
3. **Before commit.** Assert the pinned payload completed once. Confirm nine inactive facilities at USD 4,000/8,000/15,000, six service proposals and 271 billing proposals. Confirm all 18 release records and their flags disabled. Require zero approved billing classes, active profiles, final facility approvals, storage bookings, handoffs, movements or charges. Compare the registry, shared release policies, existing dispatch and signed writer grants, cron definitions and ledger/movement baseline to their expected unchanged state. Verify installed dispatcher and signed-writer definitions against expected reviewed outcomes. Abort and roll back on any failed assertion or unexpected effect.
4. **After commit.** Reconnect read-only, repeat disabled-state, grant, definition and cron comparisons, and reconcile commercial dispatch and the next eligible arrival, crew, fuel, booking and ledger effects without invoking production writers for verification. Check scheduler activity and lock waits. If normal arrivals are absent during observation, document the remaining check and have operations approve continued monitoring. Keep application and all storage activation outside this change.
5. **Failure.** Before commit, verify rollback from a new session and compare the baseline before any retry. If the client disconnects around commit, determine actual transaction outcome from the database before retrying. After commit, keep all release controls disabled and escalate unexpected effects to the recovery owner for a reviewed repair or a separately authorized restore and reconciliation.
