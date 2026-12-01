# Airlinerra World 1 recovery without PITR

The operator reported a Supabase Pro project with eight visible daily physical backups, latest `2026-11-30 06:06:10 UTC`, PITR off, scheduled maintenance in progress, and an exceeded-usage warning. Recheck this evidence after maintenance. Keep the physical backups as the managed fallback and use a fresh, verified logical snapshot as the pre-install recovery point. The Windows and offline Ubuntu synthetic drills passed. Independent media and escrow recovery and a drill with production data are pending.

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
SELECT extname, nspname AS extension_schema, extversion
FROM pg_extension JOIN pg_namespace ON pg_namespace.oid = extnamespace
ORDER BY extname;
SELECT pg_export_snapshot(), clock_timestamp() AT TIME ZONE 'UTC' AS exported_at_utc;
```

Keep the transaction open. Require the approved database and role, read-only mode `on`, PostgreSQL major 17, and a valid exported snapshot. From that snapshot, capture a private baseline of expected schemas and extensions, critical table counts and stable key ranges or digests. Run the reviewed private reconciliation SQL in the exporting transaction and retain its output for the offline comparison. Include registry and catalogue coverage, fleet, ledger counts and exact sums by currency and entry kind, movements and crew bindings, release policy, sequence bounds, grants and cron inventory. Record external dependencies separately. Stop if the backup role cannot read the full approved scope or the expected extension inventory is unclear. Run in a second PowerShell window:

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
2. Use the retained synthetic archive for the first independent verification. In an approved offline encryption environment use `gpg --no-symkey-cache --symmetric --cipher-algo AES256 --output "$SECONDARY/airlinerra.dump.gpg" -- "$ARCHIVE"`. Use pinentry and a separately escrowed passphrase. Record `sha256sum -- "$ARCHIVE" "$SECONDARY/airlinerra.dump.gpg"` in the trusted private manifest. Keep the manifest and escrow separate from the encrypted copy, and include the reviewed TOC and reconciliation files in the controlled recovery set.
3. Have the recovery operator retrieve the copy and escrow material independently of the source workstation and Windows profile. Compare ciphertext SHA-256 first. Then use `gpg --no-symkey-cache --output "$WORK/retrieved.dump" --decrypt -- "$SECONDARY/airlinerra.dump.gpg"` on restricted encrypted scratch storage. Require the plaintext digest to match the trusted manifest and `pg_restore --list` to succeed. Restore and compare all nine reconciliation outputs. Record custodian, retrieval time, restore time, coverage and pass or fail privately. Repeat for the selected cutover archive. The cross-VM test used the same physical workstation. The separate storage and escrow-custodian recovery remain unverified.

### Derive a production archive passphrase from the verified root

The separately stored paper root passed the Windows masked check against the USB read-back ciphertext. The USB archive also passed the earlier offline restore and all nine reconciliations. The EFS-protected root file was generated from 32 cryptographically random bytes and has the canonical RFC 4648 Base64 representation of those bytes. A local proof confirmed that it decrypts the exact earlier synthetic archive. The production paper-key enrollment had no verified PASS receipt and is retired.

1. On the approved recovery workstation, decode the canonical Base64 root to exactly 32 bytes. Apply RFC 5869 HKDF-SHA-256 with a fresh 32-byte cryptographically random public salt per archive, output length 32 bytes, and exact UTF-8 info `airlinerra:world1:hwllkabgzaynalahvkpz:production-backup:gpg-passphrase:v1`. Encode the result as canonical RFC 4648 Base64 with padding. Supply that encoding to GnuPG through private standard input for AES-256 symmetric encryption. GnuPG's own string-to-key processing still applies. [RFC 5869](https://www.rfc-editor.org/rfc/rfc5869)
2. Record the version, salt hex, context, lengths, encodings and ciphertext hash in the trusted receipt. Keep the public derivation parameters with the encrypted bundle and retain a trusted copy separately. The decryptor must validate the exact profile and the trusted ciphertext hash before using the root. Keep the root, HKDF output and passphrase out of arguments, terminal output, logs, Git, and the backup medium. Use an isolated process and disable GnuPG's symmetric passphrase cache.
3. Use the private `execution/hkdf-v1` script set for the derived-key workflow. The versioned `Backup-World1.ps1` takes the existing arguments plus `-RecoveryRootFile` and `-RecoveryProofDirectory`. It validates the protected root against the existing proof before the backup confirmation and database connection. Quota, approval, role and TLS checks still apply. The pinentry examples above remain applicable to the original synthetic bundle.
4. Run `bash encrypt-recovery-set.sh SOURCE_DIR APPROVED_SECONDARY_MOUNT ROOT_FILE PROOF_DIRECTORY` with approved paths. It validates the root and source manifest, generates the archive's own salt, and streams archive data and the passphrase to distinct GnuPG descriptors. It copies only ciphertext and the public HKDF parameter file to the destination and checks both by read-back. Record the SHA-256 of the parameter file in trusted custody. Preserve the earlier proof parameters for reproducing the canary only.
5. In the offline guest, run `bash restore-offline.sh ENCRYPTED_RECOVERY_SET HKDF_PARAMETER_FILE ROOT_FILE`. Supply the trusted parameter-file SHA-256 to validate both the derivation settings and the ciphertext before decryption. Keep the existing isolation, archive, extension, transaction, and reconciliation checks. Transfer the root separately and avoid mounting shared directories.
6. On recovery, retrieve the root from approved custody separate from the archive and recompute with the original archive parameters. The paper root remains the proven independent fallback. For recovery without transcription after loss of the workstation, have a custodian hold a separate encrypted root-file envelope and verify retrieval on another trusted device. The recipient private key and its unlock material stay in the custodian's approved storage. Keep the root envelope off the backup USB. The workstation EFS copy alone cannot cover loss of the workstation.

Python passed RFC 5869 test case 1 and created a non-sensitive AES-256 canary using the derived passphrase. A separate .NET HMAC implementation passed its known-answer check and independently derived a passphrase that decrypted that canary to the expected SHA-256. This verifies the root binding and reproducibility on the current workstation. It does not test a production archive or off-host file escrow. Exposure of the root would compromise both the synthetic key and derived production passphrases. Keep the existing recovery files intact and change roots before production use if there is evidence of exposure.

The owner approved the verified paper root as the emergency recovery fallback, with routine encryption using the protected workstation file. Paper recovery is manual and depends on legibility, physical custody and authorized operator access. The masked paper verification ran on the original workstation, so it did not establish recovery times or hardware-loss recovery on a second machine. Recovery also needs the encrypted bundle and trusted HKDF parameters and receipt, stored independently of the workstation. The archive, quota, TLS and offline restore checks still apply.

For the direct read-only login, use the private Windows launcher `Start-World1-ReadOnlyTls.ps1`. Its initial setup accepts the approved role, the trusted dashboard CA and the database password in the existing masked interface. Subsequent runs report previously verified EFS-protected libpq files for reuse. The backup script separately verifies live TLS, target, role and read-only state before capture.

### Approved temporary login with role switching

The Supabase temporary login previously authenticated to the World 1 direct endpoint using the trusted CA and `sslmode=verify-full`. Its password lifetime was 300 seconds. A production catalog check found that the login can assume `supabase_read_only_user`. The assumed role has schema usage and read grants across all 595 checked tables, partitioned tables, materialized views and sequences and has `BYPASSRLS`. It also holds write privileges on four objects in `cron` and `net`. Catalog coverage does not demonstrate that every managed object can be dumped or restored.

`pg_dump --role=supabase_read_only_user` issues `SET ROLE` after authentication. PostgreSQL 17 runs the dump in a read-only transaction. An explicit `BEGIN ... READ ONLY` constrains the snapshot exporter, and `default_transaction_read_only=on` provides a session default for all backup clients. Read-only transactions block ordinary writes to persistent tables and sequences. The authenticated principal can still start a read-write transaction elsewhere or change its session default. The fixed command sequence and read-only transactions reduce operational risk while the role's underlying grants remain in effect. The owner approved this exception exclusively for the Airlinerra recovery backup. [pg_dump options](https://www.postgresql.org/docs/17/app-pgdump.html) [PostgreSQL transaction modes](https://www.postgresql.org/docs/17/sql-set-transaction.html)

Automation sequence

1. Retain every existing gate, including quota headroom, maintenance clearance, encrypted staging, independent recovery custody and the approved backup scope. Pin the project reference, direct hostname, database, CA, PostgreSQL 17 binaries and exact assumed role. Clear inherited libpq settings. Disable password prompts and retries.
2. Use the existing CLI account to request the project-scoped temporary login with `read_only=true`. Keep the returned password in the dedicated launcher process and pass it to the database clients through their process environment. Keep it out of command arguments, password files and terminal output. Require sufficient validity before starting each client, including the exporter, the extension and reconciliation snapshot readers, and the dump. Expiration controls new password authentication. An established connection can outlive it.
3. Keep a single exporter connection open. Run `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL ROLE supabase_read_only_user;`. Assert the authenticated and effective roles, trusted TLS, PostgreSQL major version, expected database and Airlinerra identity, read-only transaction state, required extension inventory, complete scope grants and RLS bypass. Run only the reviewed reconciliation SQL and export the snapshot. Abort on any unexpected result or credential lifetime shortfall.
4. Open a second connection via the same pinned TLS settings. Run the existing custom-format dump command with the exported snapshot and add `--role=supabase_read_only_user`. Use a single dump process. Keep the exporter alive through dump completion, then roll it back. The snapshot fixes MVCC-visible table data. Sequence counters can advance independently, so capture and reconcile their bounds under the existing write coordination requirements.
5. Require a clean dump exit and compare the archive inventory against the approved scope. Hold incomplete artifacts in encrypted staging. Continue with the existing HKDF encryption, independent copy and isolated restore checks only after archive verification. The existing production launcher and gates continue to govern execution.

The disposable PostgreSQL 17.12 fixture passed certificate and hostname verification, rejected a mismatched hostname, and rejected a fresh SCRAM connection after password expiration. An explicit read-only transaction blocked both a table update and sequence advancement despite the effective role's grants. The custom-format dump imported the exported snapshot and restored both forced-RLS rows with the original sum of 30 after a concurrent source update and insert. These checks used synthetic data on loopback. Full production archive coverage, production snapshot import timing within the credential lifetime, and quota headroom remain unverified.

The fixture shutdown was verified with `pg_ctl status`, an absent postmaster PID file, and a closed loopback port. Windows did not detect the approved USB partition at `G:` and the recovery directory was unavailable. Reverify USB device identity, directory and free space after reconnecting. Verify organization usage and headroom for the expected database transfer before requesting a fresh temporary credential.

The private EFS-protected `execution/hkdf-v1/Backup-World1-TemporaryLogin.ps1` launcher was staged and syntax-checked. It takes the trusted CA, the fresh private gate receipt, the recovery root file and its proof directory. The receipt must include the approved temporary-login and paper-root flags alongside the established maintenance, quota and recovery evidence. The launcher checks the USB before requesting credentials and stops at the encrypted local staging and manifest stage. The reviewed archive inventory and restore preparation remain required before running the existing HKDF encryption and USB copy wrapper. The launcher has not run against production.

The versioned workflow passed a synthetic test using the retained snapshot dump. The encryption wrapper verified a separate-mount read-back, and an incorrect trusted parameter hash was rejected before plaintext creation. The offline guest retrieved a disposable root from a separate recipient-encrypted envelope, restored the examined bundle transactionally, and matched all nine reconciliation outputs. No physical USB or production archive was written. The real root has yet to be escrowed to an approved recipient.

Use the private `recovery-hkdf.py` helper to create and recover a recipient envelope. Confirm the full recipient fingerprint through a separate trusted channel before packaging the real root. Keep the envelope SHA-256 in trusted custody. Recover only to an approved encrypted path. The unwrap operation verifies the actual root against the independent canary before writing the recovered file.

```bash
python3 recovery-hkdf.py wrap-root ROOT_FILE APPROVED_RECIPIENT_CERT VERIFIED_FULL_FINGERPRINT ROOT_ENVELOPE
python3 recovery-hkdf.py unwrap-root CUSTODIAN_GNUPGHOME ROOT_ENVELOPE TRUSTED_ENVELOPE_SHA256 RECOVERED_ROOT_FILE PROOF_DIRECTORY
```

## Restore only on an isolated target

The dedicated `Airlinerra-Recovery-Offline` VirtualBox guest runs verified Ubuntu 24.04.5 LTS and PostgreSQL 17.12. All eight NICs are disabled and the setup NAT rule and seed media were removed. The guest showed only loopback, no default routes, inactive SSH and OS cron, empty PostgreSQL preload, no scheduler or network worker, and no subscription. The 24 GiB virtual disk is EFS-encrypted on the host and had 19 GiB free inside the guest after the drill. Recheck free capacity for the archive, restored database, temporary data, WAL and logs. The guest is powered off. The offline drill verified encrypted and plaintext hashes, a transactional restore and all nine reconciliation outputs.

| Requirement | Known production evidence | Offline guest and cutover decision |
| --- | --- | --- |
| PostgreSQL | 17.11 at read-only review | 17.12 server and tools, same major. Recheck production major after maintenance. |
| `http` | 1.6 | 1.6 available. Local load passed and rolled back without an HTTP request. |
| `pg_cron` | 1.6.4 | 1.6.4 available through the versioned Supabase-compatible build. Keep cron out of preload and exclude runnable jobs. Capture cron definitions separately. |
| `pg_net` | 0.20.4 | 0.20.4 available. Keep the worker out of preload and exclude outbound jobs. |
| `pg_stat_statements` | 1.11 | 1.11 available. Do not enable workload instrumentation for the restore. |
| `pgcrypto` | 1.3 | 1.3 available. |
| `plpgsql` | 1.0 | 1.0 available. |
| `supabase_vault` | 0.3.1 | 0.3.1 available. Vault payload and root-key recovery require a separate approved procedure if in scope. |
| `uuid-ossp` | 1.1 | 1.1 available. |
| Other extensions and managed schemas | Complete production inventory pending | Compare each source extension, version and schema with `pg_available_extension_versions` and the archive TOC. Block unresolved critical dependencies. Record approved inert substitutions and omissions. |

1. Use the dedicated Ubuntu VM from the VirtualBox console and confirm all virtual adapters are still disabled. Before importing any bytes, confirm external ingress and egress are disconnected, including production routes. Keep application processes, queues, workers, webhooks, auth callbacks, Edge Functions and replication disconnected. Use a fresh scratch database and independently confirm its identity and isolation.
2. Privately inspect the TOC and restore statements. Create an allowlisted TOC in original dependency order, commenting out excluded lines. Exclude scheduler job rows, outbound integrations, foreign servers and user mappings, subscriptions, publications, webhook/event triggers and secret payloads where feasible. Prepare inert extensions or prerequisite schemas and local NOLOGIN role stubs as needed. Record omissions and their consequences. If a critical dependency is missing, use a reviewed inert substitute or mark the drill incomplete.
3. Use the Ubuntu commands below to check the target and restore with the reviewed TOC. Capture exit code and logs privately. Stop on errors and restart on a fresh scratch target after diagnosis. Validate ownership and grants separately with local-only role mappings before claiming privilege parity. [PostgreSQL restore options](https://www.postgresql.org/docs/17/app-pgrestore.html)
4. Reconnect read-only and compare critical counts and digests, ledger totals, registry identities, catalogue coverage, movements, crew history, constraints, indexes, sequence bounds and source fingerprints to the snapshot. Verify zero runnable jobs or outbound subscriptions, no worker processes, no egress and no production credentials in the environment. Record the actual duration and any intentional differences. Retain the private evidence and retire the scratch instance under the retention policy.

### Production-data restore on the offline Ubuntu guest

Use the VirtualBox console. Confirm all eight adapters show `none` and no forwarding or shared folder is configured. Stage the encrypted archive via reviewed read-only media. After the independent retrieval steps above, place the decrypted `retrieved.dump`, `reviewed.toc`, `reconcile.sql` and `baseline.jsonl` in one restricted directory on the encrypted guest disk. Bind their hashes to the cutover receipt. Review schema statements privately with `pg_restore --schema-only --use-list reviewed.toc --file reviewed-schema.sql retrieved.dump` before accepting the TOC. Confirm all extension, role, schema and platform prerequisites and the omission list before executing any restore. Use a fresh database name if a previous attempt exists and diagnose it before retrying.

Run the following in Bash on the isolated console after the operator and verifier sign off. Use the server's local socket and stop the scratch cluster on exit. Any failed check aborts.

```bash
(
set -euo pipefail
umask 077
read -r -p 'Absolute path to the verified staged recovery set: ' staged
cd -- "$staged"
test "$(find /sys/class/net -mindepth 1 -maxdepth 1 -printf '%f\n')" = lo
test -z "$(ip -4 route show default)"
test -z "$(ip -6 route show default)"
for unit in ssh.service ssh.socket cron.service apt-daily.timer apt-daily-upgrade.timer; do
  if systemctl is-active --quiet "$unit"; then
    printf 'Unexpected active unit: %s\n' "$unit" >&2
    exit 1
  fi
done
for file in retrieved.dump reviewed.toc reconcile.sql baseline.jsonl; do
  test -f "$file" && test ! -L "$file" && test -s "$file" || exit 1
  read -r -p "Trusted SHA-256 for $file: " expected
  [[ "$expected" =~ ^[[:xdigit:]]{64}$ ]] || exit 1
  printf '%s  %s\n' "${expected,,}" "$file" | sha256sum --check --strict -
done
pgbin=/usr/lib/postgresql/17/bin
"$pgbin/pg_restore" --list retrieved.dump > verified-archive.toc
as_pg() { sudo -u postgres env -i PATH="$pgbin:/usr/bin:/bin" "$@"; }
socket=(-h /var/run/postgresql -p 5432 -w)
work="$(sudo mktemp -d /var/tmp/airlinerra-restore.XXXXXXXX)"
sudo chown postgres:postgres "$work"
sudo install -o postgres -g postgres -m 0600 retrieved.dump reviewed.toc reconcile.sql "$work/"
for file in retrieved.dump reviewed.toc reconcile.sql; do
  cmp -- "$file" <(sudo cat "$work/$file")
done
sudo pg_ctlcluster 17 main start
trap 'sudo pg_ctlcluster 17 main stop' EXIT
db=airlinerra_cutover_restore
as_pg createdb "${socket[@]}" "$db"
safety_sql="SELECT (current_database()='airlinerra_cutover_restore'
 AND current_user='postgres' AND inet_server_addr() IS NULL
 AND current_setting('server_version_num')::int/10000=17
 AND current_setting('listen_addresses') IN ('localhost','127.0.0.1','')
 AND current_setting('shared_preload_libraries')=''
 AND current_setting('max_logical_replication_workers')='0'
 AND NOT EXISTS (SELECT 1 FROM pg_subscription)
 AND NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE backend_type ~* 'cron|pg_net')
 AND to_regclass('cron.job') IS NULL)::int"
check_target() {
  test "$(as_pg psql "${socket[@]}" -X -qAt -v ON_ERROR_STOP=1 -d "$db" -c "$safety_sql")" = 1
}
check_target
# If the approved TOC requires inert prerequisites, apply the separately reviewed
# local-only setup here and rerun check_target before continuing.
as_pg pg_restore "${socket[@]}" -d "$db" --use-list "$work/reviewed.toc" \
  --single-transaction --exit-on-error --no-owner --no-privileges --no-tablespaces \
  "$work/retrieved.dump" > restore.log 2>&1
check_target
as_pg psql "${socket[@]}" -X -qAt -v ON_ERROR_STOP=1 -d "$db" \
  -c 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;' \
  -f "$work/reconcile.sql" -c 'ROLLBACK;' > restored.jsonl
diff -u baseline.jsonl restored.jsonl
printf 'PASS isolated restore and reconciliation\n'
)
```

The command sequence requires the scheduler table to be absent. A recovery profile that needs an inert cron schema must separately establish that it has zero active jobs and retain the other isolation checks. Record row and ledger comparisons, allowances, measured restore duration, and capacity in the private receipt. Secure the decrypted staged files and scratch directory under the retention procedure. Preserve the rejected archive and logs privately if a check fails, then investigate before retrying.

### Historical Windows scratch drill commands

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
