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
| Final review refresh | 1 December 2026. Artifact regenerated in private EFS staging and its SHA-256 matched the reviewed candidate. |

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

## Recovery coverage and commercial rollback

The 13:19:45 UTC production snapshot passed the isolated restore and all 10 reconciliation records. The complete logical archive remains encrypted. The offline restore list deliberately excluded the following 102 entries.

| Excluded entries | Count | Cutover safeguard |
| --- | ---: | --- |
| `pg_cron`, `pg_net` and their extension comments | 4 | The pinned 63 components do not register a storage schedule. Preserve existing job definitions, active flags and worker configuration. The active commercial cron job still calls the dispatcher changed by the package. |
| Cron table-data and sequence settings | 4 | Privately capture the existing schedule, dispatcher job state and a run-history checkpoint. Any managed recovery must restore or reconcile that state, including work due during the outage. Prevent duplicate execution on resumption. |
| Vault table data | 1 | Three pinned signing routines reference the existing operated-flight signing secret. A read-only metadata check confirmed that the entry exists. Capturing data does not prove signer recovery. Preserve the existing Vault entry and require the secret owner to confirm a supported restoration or re-provisioning route before authorizing a destructive fallback. Keep decrypted values out of review artifacts and logs. |
| Ordinary and event triggers | 93 | The data drill did not exercise trigger behavior. Several pinned components install triggers on shared movement and crew tables. Record pre-install definitions, enabled modes, ownership and routine grants, and approve a post-commit reversal or repair against that baseline before the window. |

1. **Before cutover.** Keep the application and existing dispatch and arrival service on their current revisions. The operations owner must approve a quiet interval and a plan for each in-flight or scheduled event. If a conflicting writer must be paused, keep arrival coverage through the agreed existing path or drain all affected departures first. Record the exact pause and resume boundaries and any queued events. Do not rely on bulk job disablement.
2. **Before commit or if commit status is unknown.** On an assertion error, timeout or operator abort, roll back and use a new read-only session to compare object absence, original routine and trigger fingerprints, grants, shared policy and cron state. For disconnect at commit, compare the pre-install and installed fingerprints before choosing the rollback or post-commit procedure. Do not retry on ambiguous state.
3. **After commit.** Leave all 18 controls disabled. If ordinary dispatch, arrivals, fuel, crew, ledger or lock behavior differs from acceptance criteria, preserve event IDs and committed movement and accounting history. Coordinate the affected writer with the dispatcher owner and use the separately reviewed, authorized transactional repair or reversal of shared definitions and added hooks. Require a dependency check and compare original definitions, ownership, grants and enablement before releasing writers. Avoid dropping package objects with live dependencies or reversing valid commercial rows.
4. **Last resort.** A database-wide restore requires a separate incident decision and a recovery point with accepted data loss. Confirm a recoverable managed backup, approved signer/Vault and cron recovery, and a private record of every inbound arrival, departure, ledger entry, fuel or crew change since the recovery point. Reconcile or replay only under the operations owner's approved idempotent procedure. Bring existing commercial operations back in dependency order and verify exactly-once movement and accounting before resuming the normal dispatcher. The scoped offline archive alone does not establish this full restoration path.

The post-commit reversal inventory must cover five existing routines: the dispatcher, signed movement writer, automatic fuel supply, pre-departure fuel verification and maintenance dispatch window. Preserve their live definitions and original owner, privileges and settings in private staging before DDL. Capture the trigger catalogue on shared movement and crew tables by relation and name, including the enabled mode and definition fingerprint. The pinned SQL adds at least nine hooks on the movement table and one on the crew binding table. Trigger names use several prefixes, so compare the full baseline against the independently reviewed installed catalogue. Inside the approved reversal transaction, restore the original shared definitions and remove only the dependency-checked hooks introduced by this installation. Require an exact baseline match before releasing the writer pause. Keep movement and ledger history intact and leave dormant package objects in place until any separate cleanup is reviewed.

## Proposed cutover window

Reserve a 60-minute low-traffic UTC window after operators verify the live schedule. Use the first 15 minutes for writer coordination and fresh preflight, up to 15 minutes for the authorized transaction and fresh-session assertions, and at least 30 minutes for operational observation and the rollback decision. Extend the window or defer if an eligible arrival cannot be observed under the agreed plan. No UTC slot is booked.

Capture the fresh logical backup after the schema/deployment freeze and before DDL. As a proposed starting point, require the snapshot to be less than 60 minutes old at commit, or use a stricter owner-approved RPO. Verify both USB fingerprints and archive coverage, accept isolated restore evidence for the selected cutover archive, and account for every commercial write after the snapshot. Confirm the latest managed physical fallback, current maintenance and quota status, and leave time for the approved recovery decision. The owner must approve the cutoff, RPO/RTO, participants and observation criteria before execution.
