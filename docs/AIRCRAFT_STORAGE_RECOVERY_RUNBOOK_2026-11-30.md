# Airlinerra World 1 recovery without PITR

The operator reported a Supabase Pro project with eight visible daily physical backups, latest `2026-11-30 06:06:10 UTC`, PITR off, scheduled maintenance in progress, and an exceeded-usage warning. Recheck this evidence after maintenance. Keep the physical backups as the managed fallback and use a fresh, verified logical snapshot as the pre-install recovery point. The synthetic Windows drill passed. Independent copy recovery and a drill with production data are pending.

## After maintenance

1. In the dashboard for `hwllkabgzaynalahvkpz`, verify maintenance has ended and the database is healthy. Confirm the latest usable physical backup in UTC, the exact usage limit affected, and sufficient headroom for a full read and an isolated restore. Defer if the project is degraded, access is restricted, or capacity is unclear.
2. Assign a backup operator, verifier and recovery owner. Agree acceptable data loss and downtime, including the maximum age of a cutover snapshot. Schedule a low-traffic backup and restore drill, then a final snapshot near any separately approved installation window. Freeze concurrent schema changes during the dumps. For cutover, coordinate commercial dispatcher and arrival coverage and pause or explicitly reconcile writes after the snapshot.
3. Use an approved workstation and a restricted encrypted directory outside the checkout, GitHub, cloud sync and shared temp. Prepare a second encrypted copy in an independent approved location. Keep archives, baseline data, credentials and detailed logs private. Use an existing authorized backup credential with full visibility over intended data, including RLS-protected rows. Use a password file restricted to the operator and a separate libpq service file. Configure service `airlinerra-backup-source` with the dashboard's direct or session-pooler endpoint, `sslmode=verify-full`, the trusted CA, a short connection timeout, and `options=-c default_transaction_read_only=on`. Set `PGSERVICEFILE` and `PGPASSFILE` to the private file paths in both source shells. Use separate scratch credentials for restoration. [Supabase connection and backup guidance](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)

## Capture and verify a consistent logical snapshot

After maintenance, confirm the service endpoint, database and user against the dashboard before connecting. The installed Windows tools are PostgreSQL 17.12. Confirm the server major is still 17 before taking the dump. In the first PowerShell window, run:

```powershell
$pg = 'C:\Program Files\PostgreSQL\17\bin'
$env:PGSERVICEFILE = Read-Host 'Absolute path to the private libpq service file'
$env:PGPASSFILE = Read-Host 'Absolute path to the private libpq password file'
& "$pg\psql.exe" -X -w -v ON_ERROR_STOP=1 --dbname 'service=airlinerra-backup-source'
```

In that session run:

```sql
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT current_database(), current_user, current_setting('server_version'),
       current_setting('transaction_read_only');
SELECT pg_export_snapshot(), clock_timestamp() AT TIME ZONE 'UTC' AS exported_at_utc;
```

Keep the transaction open. From that snapshot, capture a private baseline of expected schemas and extensions, critical table counts and stable key ranges or digests. Include registry and catalogue coverage, fleet, ledger counts and exact sums by currency and entry kind, movements and crew bindings, release policy, sequence bounds, grants and cron inventory. Record external dependencies separately. Run in a second PowerShell window:

```powershell
$pg = 'C:\Program Files\PostgreSQL\17\bin'
$env:PGSERVICEFILE = Read-Host 'Absolute path to the private libpq service file'
$env:PGPASSFILE = Read-Host 'Absolute path to the private libpq password file'
$backup = Read-Host 'Absolute path for a new folder under the approved encrypted volume'
$snapshot = (Read-Host 'Snapshot ID from the first window').Trim()
if ($snapshot -notmatch '^[0-9A-Fa-f]+-[0-9A-Fa-f]+-[0-9]+$') { throw 'Invalid PostgreSQL snapshot ID.' }
New-Item -ItemType Directory -Path $backup -ErrorAction Stop | Out-Null
$archive = Join-Path $backup 'airlinerra-world1.dump'
$log = Join-Path $backup 'pg-dump.stderr.log'
& "$pg\pg_dump.exe" -w --format=custom --lock-wait-timeout=5s --no-publications --no-subscriptions "--snapshot=$snapshot" "--file=$archive" --dbname 'service=airlinerra-backup-source' 2> $log
if ($LASTEXITCODE -ne 0) { throw 'Backup failed. Keep diagnostics private and exclude the partial archive from recovery inventory.' }
```

Close the exporting transaction with `ROLLBACK;` as soon as the dump completes or fails. Review warnings and confirm full intended coverage. If permissions, unsupported managed objects or quota prevent the dump, stop and have the database owner approve the Supabase roles/schema/data export with an explicit consistency and coverage plan before substituting it. [PostgreSQL snapshot and dump options](https://www.postgresql.org/docs/17/app-pgdump.html)

```powershell
& "$pg\pg_restore.exe" --list --file (Join-Path $backup 'archive.toc') $archive
if ($LASTEXITCODE -ne 0) { throw 'Archive catalogue is unreadable.' }
Get-Item -LiteralPath $archive | Select-Object Name,Length
Get-FileHash -LiteralPath $archive -Algorithm SHA256
```

Compare the catalogue to the expected schemas and critical tables. In a private manifest record the project, database, snapshot UTC, tool and server versions, exit codes, expected omissions, file sizes and SHA-256 hashes. Verify the secondary copy after retrieval and rehash before restoring. Hash and TOC checks establish byte integrity and readable metadata. A successful restore is required to establish recoverability.

## Verify independent encrypted recovery

1. Select a second approved storage location with a separate failure boundary from the workstation. Use an encrypted container or approved encrypted backup store. Keep the recovery key or certificate and its unlock material in separately controlled escrow. Workstation EFS alone depends on the local key and user profile.
2. Use the retained synthetic archive for the first independent verification. Place the encrypted copy and the private trusted hash manifest in their approved locations. Have a designated recovery operator retrieve and decrypt the copy on the isolated target using escrow, without access to the source workstation, its Windows profile or original archive. Write decrypted data only to the isolated target's restricted encrypted working volume.
3. Compare the decrypted archive SHA-256 with the trusted manifest, require `pg_restore --list` to succeed, then restore the selected entries and run the nine reconciliation checks. Record the custodian, retrieval and restore times, coverage, and pass or fail privately. Repeat verification for the selected cutover archive. The same-workstation copy matched in the synthetic test. Independent storage, escrow access and decryption on a separate target remain unverified.

## Restore only on an isolated target

Before accepting the VM, confirm an encrypted scratch volume with measured capacity for the archive, restored database, temporary data, WAL and logs. The Windows host had 76.2 GiB free for a reported 2,235 MB source. Measure capacity inside the VM separately. Verify PostgreSQL major and build, required Supabase extensions and inert prerequisites before disconnecting it. Verify that virtual adapters are disconnected or otherwise deny external traffic, with production routes absent. Verify loopback-only listening, empty scheduler preload, zero logical replication workers, and no production credentials, external workers or runnable jobs. Record the evidence before importing recovery data. Only the synthetic loopback cluster controls were verified. Hyper-V inventory was unavailable to the current account, so no offline VM has been confirmed.

1. Prepare an ephemeral Windows VM with the PostgreSQL 17 tools and compatible Supabase dependencies installed before going offline. Before importing any bytes, disconnect external ingress and egress, including production routes. Keep application processes, queues, workers, webhooks, auth callbacks, Edge Functions and replication disconnected. Use a fresh loopback cluster with scheduler preload off and a drill-only password. Independently confirm the scratch endpoint, database, role and network isolation.
2. Privately inspect the TOC and restore statements. Create an allowlisted TOC in original dependency order, commenting out excluded lines. Exclude scheduler job rows, outbound integrations, foreign servers and user mappings, subscriptions, publications, webhook/event triggers and secret payloads where feasible. Prepare inert extensions or prerequisite schemas and local NOLOGIN role stubs as needed. Record omissions and their consequences. If a critical dependency is missing, use a reviewed inert substitute or mark the drill incomplete.
3. Use the commands below to build the scratch cluster, check the target, and restore with the reviewed TOC. Capture exit code and logs privately. Stop on errors and restart on a fresh scratch target after diagnosis. Validate ownership and grants separately with local-only role mappings before claiming privilege parity. [PostgreSQL restore options](https://www.postgresql.org/docs/17/app-pgrestore.html)
4. Reconnect read-only and compare critical counts and digests, ledger totals, registry identities, catalogue coverage, movements, crew history, constraints, indexes, sequence bounds and source fingerprints to the snapshot. Verify zero runnable jobs or outbound subscriptions, no worker processes, no egress and no production credentials in the environment. Record the actual duration and any intentional differences. Retain the private evidence and retire the scratch instance under the retention policy.

### Windows scratch cluster and restore commands

Run in the offline Windows VM from a fresh PowerShell session. Use new paths on its encrypted volume and a free loopback port. PostgreSQL prompts for the new local password during initialization and for the same password on each client connection. Apply any reviewed inert prerequisites to the scratch database after its identity check and before restore.

```powershell
$pg = 'C:\Program Files\PostgreSQL\17\bin'
Get-ChildItem Env:PG* | Remove-Item
$drill = Read-Host 'Absolute path for a new private drill directory'
New-Item -ItemType Directory -Path $drill -ErrorAction Stop | Out-Null
$data = Join-Path $drill 'pgdata'
$port = 55439
& "$pg\initdb.exe" -D $data -U drill_admin -A scram-sha-256 -W --encoding=UTF8
if ($LASTEXITCODE -ne 0) { throw 'Scratch cluster initialization failed.' }
$options = "-h 127.0.0.1 -p $port -c max_logical_replication_workers=0"
& "$pg\pg_ctl.exe" start -D $data -l (Join-Path $drill 'postgres.log') -o $options -w -t 20
if ($LASTEXITCODE -ne 0) { throw 'Scratch cluster did not start.' }
$local = @('-h','127.0.0.1','-p',"$port",'-U','drill_admin','-W')
& "$pg\createdb.exe" @local --maintenance-db=postgres airlinerra_recovery_drill
if ($LASTEXITCODE -ne 0) { throw 'Scratch database creation failed.' }
$check = "SELECT (current_database()='airlinerra_recovery_drill' AND current_user='drill_admin' AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port()=$port AND current_setting('shared_preload_libraries')='' AND current_setting('max_logical_replication_workers')='0' AND NOT EXISTS (SELECT 1 FROM pg_subscription))::int"
$identity = & "$pg\psql.exe" @local -X -v ON_ERROR_STOP=1 -Atq -d airlinerra_recovery_drill -c $check
if ($LASTEXITCODE -ne 0 -or $identity -ne '1') { throw 'Scratch target verification failed.' }
```

A fresh standalone cluster leaves `shared_preload_libraries` empty. With a prepared scratch cluster, set `shared_preload_libraries = ''` in its `postgresql.conf` before startup and keep the identity check. Windows `pg_ctl` passes the single quotes in `-c shared_preload_libraries=''` as part of the library name, which prevents startup.

After the TOC review and any prerequisites, continue in the same scratch session:

```powershell
$archive = Read-Host 'Absolute path to the private archive copy'
$toc = Read-Host 'Absolute path to the reviewed private TOC'
$expected = (Read-Host 'Archive SHA-256 from the private manifest').Trim()
if ($expected -notmatch '^[a-fA-F0-9]{64}$' -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expected) { throw 'Archive hash does not match.' }
$restoreLog = Join-Path $drill 'pg-restore.stderr.log'
& "$pg\pg_restore.exe" @local --dbname airlinerra_recovery_drill --use-list $toc --single-transaction --exit-on-error --no-owner --no-privileges $archive 2> $restoreLog
if ($LASTEXITCODE -ne 0) { throw 'Restore failed. Review the private log.' }
& "$pg\psql.exe" @local -X -v ON_ERROR_STOP=1 -d airlinerra_recovery_drill
```

In the last session, run `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;`, perform the baseline and scheduler comparisons, then run `ROLLBACK;` and `\q`. After recording the evidence, stop the scratch cluster with `& "$pg\pg_ctl.exe" stop -D $data -m fast -w -t 20`.

## Recorded synthetic recovery results

The 30 November 2026 Windows test used PostgreSQL 17.12 and two disposable loopback clusters. It exported a repeatable-read read-only snapshot, produced a custom dump, verified a readable archive catalogue and matching copied SHA-256, then restored the reviewed entries atomically. The target excluded the fixture scheduler job and had no subscriptions. All nine outputs below matched the source snapshot exactly. Both clusters stopped after the test. The archive and detailed evidence remain in private EFS storage outside Git.

| Check | Matching synthetic result |
| --- | --- |
| Aircraft catalogue | 1 row, digest `5f42da2cf4449e6cecd46602414ea93d` |
| Aircraft inventory | 1 row, digest `92d2cb976a3f58a3a44abe37b5aff2e1` |
| Airport registry | 2 rows, digest `1a8c26bf9533f0a99b885e0af1d1a2ec` |
| Crew bindings | 1 row, digest `4dc58c2206f3921aa8e99f75831b1ef5` |
| Flight movements | 2 rows, digest `89affb1c8bf3c56d01b84b1c126f1019` |
| Financial ledger | 2 rows, digest `f189ddb07cf5acbe8f2254ece339b827` |
| CASH ledger entries | 1 row, net USD 12,000.12 |
| EXPENSE ledger entries | 1 row, net USD −430.28 |
| Cross-table checks | 0 unmapped aircraft, 0 unpaired arrivals, 0 unpaired departures, 0 crew bindings without a matching departure |

## Recovery limits

- The physical backup and logical export are discrete recovery points. Without PITR, every commit after the selected snapshot can be lost. Agree how to preserve or reconcile intervening ledger, booking and flight writes. A successful drill of an earlier dump does not validate the final cutover archive's bytes.
- The logical dump covers one database, subject to credential visibility and provider restrictions. Capture cluster-wide role definitions, credentials, project settings, Storage API object bytes, Edge Functions, replication configuration and external state through separate approved procedures where relevant. Vault data may require an independently recoverable root key. Treat every gap as an explicit limit of the recovery claim. [Supabase recovery coverage](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)
- Before commit, verify transactional rollback from a fresh connection. After commit, prefer a reviewed forward repair when it preserves unrelated writes. Any production restore requires separate approval covering the recovery point, interruption and reconciliation plan. [Supabase managed backups](https://supabase.com/docs/guides/platform/backups)
