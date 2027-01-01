# AIR-007: local World 1 general acquisition and lifecycle integration

No hosted database change, deployment or hosted market opening. The existing
hosted pilot gateway remains the default. The new local path is opt-in and
accepts only a PostgreSQL connection to 127.0.0.1 with the dedicated database
name `airlinerra_world1_local`; it verifies database-side identity before use.
The current full populated game database is not available in the local test
environment. The local fixture in this review is not a playable copy.

## Changes and evidence

- `review-air-007-general-world1-acquisition.sql` patches known local
  definitions atomically, rejects definition drift, replaces pilot-airline and
  expiring-ticket checks with active World 1 membership and airline ownership,
  requires an open market, and removes only the two-lease and one-credit
  lifetime contract caps. It retains price, stock, funds, idempotency, and
  catalogue checks and the bounded cash bulk order quantity.
- Automatic factory registration uses an owner-resolved home-country mark,
  rather than a fixed airline. Serbia/YU- is the current approved and sole
  existing World 1 airline country; other countries still need approved
  prefix/format records. Used auction registration is not yet automated.
- Native PostgreSQL 17 fixture verified a second airline with no pilot entries:
  cash purchase, bulk purchase, three leases, two credit contracts, unique
  registrations, closed-market/lease-disabled behavior, ownership rejection,
  duplicate request protection, affordability, and exact ledger reconciliation.
  All test transactions rolled back, including temporary local market opening.
- Existing localhost acquisition endpoints now support the general local
  backend opt-in, not a separate demo UI. Local source cash/lease/credit
  handlers remain owner-verified; no hosted Edge fallback occurs in this mode.
  Ordinary hosted-pilot defaults are retained. The existing used market
  enables lease bidding only when the authoritative lease switch and listing
  eligibility permit it. The lease deposit is described as non-refundable
  initial payment.
- `review-air-007-local-world1-cycle.sql` wires a bounded tick in the order
  auction settlement, ferry, factory rent, used rent, credit, factory expiry,
  used expiry. It reads the verified game clock and preflights every worker.
  A database advisory lock prevents overlapping ticks; stage failures roll
  back individually. Local timer is opt-in; no hosted cron installed.
  Controlled native interfaces verify missing-worker refusal, order and
  independent failure rollback. This is not a full lifecycle run on the actual
  schema.
- The previous review worker local database guards also accept the new
  dedicated loopback database name. They still reject hosted DB access.
- 85 Node regression tests passed (including 4 new local gateway/timer tests),
  plus the two native PostgreSQL regression blocks. The actual signed-in
  browser and an entire static-site build have not been tested in this review.

## Local development and remaining release requirements

The new opt-in environment variable `AIRLINERRA_LOCAL_WORLD1_DATABASE_URL`
selects the dedicated local database. `AIRLINERRA_LOCAL_WORLD1_CYCLE=1` starts
the local bounded timer, using installed local workers; neither is set by
default. Other APIs in this mode use only supported canonical local routes;
unsupported schedule/cabin/draft routes fail closed, never forward to hosted
Edge. Hosted authentication remains the identity verifier.

Do **not** run the local fixture runner against the actual game database; it
requires an empty dedicated database and leaves test schemas installed. It
runs with a local PostgreSQL executable and a separately created disposable
database; it is a reproducible developer regression, not the player-site
startup command.

Remaining blockers: assemble and verify the actual populated local schema,
install all compatible review functions and verify the inspection/billing
anchor, remove delivery/fleet test holds only with verified ferry and
inspection gates, finish crew/permission and full transfer costs, add national
registration formats, exercise real return/settlement and expiry, complete
unsupported local player routes, verify browser acquisition and balances, and
open the intended World 1 market. Hosted market remains disabled. No need for
the owner to run another command until the playable local environment is
prepared.
