# Combined dispatcher and aircraft-storage release review

## Status

The ordered dispatcher integration has passed its isolated PostgreSQL 17 runtime and rollback checks. The full 64-component aircraft-storage package remains **blocked** because the temporary database did not have the existing synthetic `section9_planned_crew_duties_v1` baseline relation. Candidate generation therefore remains fail-closed. No production installation or application deployment is authorized.

Reference source commit: `ea7c434056cfcdf4f39001b3b7057ee4443cf770`.

## Release contents and order

The manifest pins 64 release components: the observability migration and 63 aircraft-storage SQL files. The first two components are enforced as:

1. `supabase/migrations/20261202170000_section9_dispatch_blocker_observability.sql`
2. `server/sql/aircraft_storage_commercial_dispatcher_integration_review.sql`

The runner checks the telemetry dispatcher fingerprint after step 1 and before step 2, then checks the combined dispatcher fingerprint after step 2. Component SHA-256 values are recorded in `docs/aircraft-storage-release-manifest.json` alongside the exact Git blob IDs.

The rollback-only assembly preview is 583,075 bytes with SHA-256 `cc55dcc109a634c2e65415b87f9243860b4a6a7e86c0ed0bd75d5b9e7bf7872c`. The preview contains one transaction and no commit. The candidate generator now requires a successful full-package PostgreSQL rollback receipt; with the current blocked evidence it refuses to emit a candidate SQL file or receipt.

## Verified isolated dispatcher results

PostgreSQL 17.12 was initialized in a fresh temporary cluster and bound to loopback. The pinned original dispatcher baseline was verified before the test: definition MD5 `7ef977a05bec5b899d52d1548afbf1d8`, body MD5 `4bb28ed7fe834e7cba4b1fae28677aae`.

Within one rollback-only transaction, the test applied the observability migration first, verified telemetry definition MD5 `8aa8247b5ec6cfdf37541b5dce060704`, applied the aircraft-storage dispatcher integration second, and verified combined definition MD5 `58febab75534d69d6d50a18178ac97c4`.

All 11 synthetic dispatcher modes passed: three successful commercial dispatch modes and eight blocked modes. Three arrival scenarios passed, including rollback of failed storage-bound arrival effects and exactly-once movement behavior. The successful-departure test compares blocker telemetry before and after each successful dispatch; no additional blocker telemetry was recorded and normal commercial effects remained intact. The transaction then rolled back and restored the pinned original dispatcher definition and body fingerprints.

## Full package attempt and remaining blocker

The 64-component preview was executed against a temporary PostgreSQL 17 database using the repository’s synthetic fixtures. The observability migration and dispatcher integration ran in the required order, and the rehearsal progressed through the storage schema groups. Existing compile-only source fixtures satisfied the fuel-adapter fingerprint checks without invoking those functions.

The full preview then stopped at `aircraft_storage_crew_reservation_guard_review.sql` because the available synthetic base schema lacks `airlinerra_game.section9_planned_crew_duties_v1`. PostgreSQL aborted the encompassing transaction. The post-package disabled-control assertion and full-package rollback fingerprint check were not reached. The missing legacy relation was not guessed or fabricated, so this is not recorded as a full-package pass.

The manifest records all 18 release-control assertions. The package source still sets the controls disabled, and no activation SQL or deployment ran. The full-package database assertion remains explicitly unverified until the exact disposable legacy schema baseline is available. The previously recorded aircraft-storage persistent rehearsal evidence remains unchanged.

## Safety and scope

- No production database or service was contacted. The migration and release SQL were run only against a fresh loopback-only PostgreSQL test cluster.
- No application deployment or release activation occurred.
- No credentials or operational data were added.
- The external USB drive was not accessed.
- This work does not resolve or make any claim about the historical PA101 departure failure.

## Next required verification

Provide or reconstruct an approved disposable PostgreSQL fixture containing the exact legacy crew-duty relation and its required constraints, then rerun the full 64-component rollback-only assembly. Candidate generation must remain blocked unless that complete install/rollback and all 18 disabled-control assertions pass.
