# AIR010 — ferry crew, configuration evidence and populated localhost

Local development only. No Netlify or Supabase deployment, no hosted game
writes, no new paid service. The user's existing website and login are used.

## Start the original site on Windows

Stop the old localhost server with Ctrl+C. From the existing checkout:

```cmd
cd /d "%USERPROFILE%\Desktop\Airlinerra\Game\website" && git pull --ff-only origin main && npm ci && npm run dev:world1
```

The first invocation asks for the existing local PostgreSQL postgres password
(default port 5432) and the existing Airlinerra Supabase database password.
Neither is displayed, committed, saved to a config file or sent to the browser.
Game schemas are exported read-only, one connection, with auth UUID-only
referential identities and world metadata exported separately. Hosted Vault,
Auth credentials, cron and premium email reservation data are not imported.
The game schemas occupy approximately 2 GB on hosted PostgreSQL including
indexes; the compressed export may take several minutes. Temporary data stays
outside the checkout and is deleted after restore. A foreign key mismatch or
schema drift aborts the install; an incomplete database created by that
invocation is cleaned up, never an existing game database.

The dedicated loopback database `airlinerra_world1_local` retains all successful
local gameplay across restarts. On later starts, only the local password is
needed. The launcher refuses an unrecognized existing database instead of
overwriting it. A different local PostgreSQL port can be passed explicitly
to the PowerShell launcher. Use `http://localhost:5188/player.html#fleet` and
the usual account; `http://localhost:5188/__airlinerra/dev` should report
`fleetBackend: isolated-world1`, `localWorld1Populated: true`, `branch: main`.
The original website still verifies sign-in with hosted Auth. The local
gateway never falls back to hosted Edge for game API mutations. Unsupported
non-acquisition API paths are not enabled merely by this installation.

World 1 market is opened locally with lease enabled and no former pilot
airline or contract-count cap. Game clock is real-time, using the existing
Berlin due-date gate and a fresh local key (nothing from hosted Vault).
The seven-stage local acquisition cycle is run once per minute while the
site runs. Already-owned aircraft are preserved; historic unknown positions
are not fabricated. New acquisitions use the pre-existing handover and transfer
engine. All 16 currently awaiting hosted factory orders have existing supplier
reservations and no previous movements or positions; read-only checks confirmed
a valid game handover hub for each. The clone backfills these reservations
without changing their delivery dates or debiting cash. Historical delivered
aircraft are not relocated. The local clone uses copied game reference and player state, not a
separate demo UI.

## Evidence and economics

EASA TCDSN A.084 Issue 22, 22 June 2026:
- B1403: ATR 42-500 (current game ATR 42-600 reference), PW127XT-M,
  568F-1, 18,600/18,300 kg, Chapter 14.
- B1404: ATR 72-212A (current game ATR 72-600 reference), PW127XT-M,
  568F-1, 23,000/22,350 kg, Chapter 14.
- B1214: separately catalogued ATR 72-600 PW127M reference 203,
  568F-1, 23,000/22,350 kg, Chapter 14, note 3.
Source: https://www.easa.europa.eu/da/downloads/8249/en .
Updates are conditional on the catalogue engine and mass match. This is
game-reference evidence, never individual airframe legal certification.
The actual catalogue contains configurations with unspecified engine choices,
mass or modification variants; they are not blanket-certified. The freighter
variant is not assumed to be the passenger reference.

Ferries use contracted flight-deck crew at existing game supplier rates:
captain $350/hour, first officer $250/hour; one of each for up to 360 minutes,
two of each above 360. Zero cabin crew for the empty ferry by game-design
decision. This prices the crew rather than claiming individual roster
availability, duty-time compliance or real-world authorization. The actual
native ledger debits crew plus fuel and airport fees once per leg at departure.
No new lease, credit or factory purchase upfront charge is added. No flights
with missing crew policy/rate or stale pre-crew leg pricing are dispatched.
The local installer refuses to overwrite an older pending ferry reservation.
The existing fleet page shows the crew component of the estimate.

## Rehearsal results

- Isolated native PostgreSQL 17 with actual schema and reference subset:
  snapshot export, identity/world copy, restore, install, local signing keys,
  open market, and all seven automatic cycle stages passed.
- Native actual-schema AIR008: cash purchase/replay, three factory leases,
  two credit purchases, used purchase and used lease bids/awards, cabin
  snapshots, registration uniqueness, automatic transfer intents, reconciliation.
- Native actual-schema AIR010: A350 TLS–BEG direct ferry $14,257.11
  including $1,460 crew; ATR TLS–FRA–BEG two legs $16,405.08 including
  $3,060 crew. Both completed departure, arrival, receipt, usage, position,
  inspection creation and exact cash/ledger checks. Existing supplier reservation
  backfill (exact date, no new debit or position, idempotent) also passed. Missing certification,
  missing crew policy/rate, release-off, early arrival and replay checks passed.
  Same-airport handover adds zero crew expense. Historical clock fixture was
  rolled back, not installed into the populated clone.
- 71 targeted Node tests passed: existing fleet, credit, lease, market and local
  gateway behavior plus crew cost display and populated-cycle selection.

The Windows PowerShell launcher itself cannot be executed on this Linux
rehearsal machine. Its underlying PostgreSQL export/restore/bootstrap/install
sequence was exercised with a native reference subset, not the complete
hosted player snapshot. Real signed-in browser verification on the user's
Windows localhost remains the acceptance test. The complete certification
catalogue and other unsupported non-acquisition routes are not claimed
finished. No deployment.

Follow-up populated snapshot rehearsal: exported a pre-review database containing
one cash purchase, one factory lease and one credit purchase, then restored it
and installed the exact local review chain. All three aircraft survived with
three transfer intents, original delivery availability dates, and unchanged
cash/ledger balance of $971,276,000.00. The initial local cycle planned all
three and correctly refused early departures. The pinned PostgreSQL CI retained
its actual locked-driver and TLS checks; its outdated source-directory assertion
was corrected to prohibit server adapter, SQL and local startup code in public
static output (the staged Netlify adapter remains outside dist). No deploy.

### Populated overview compatibility

The isolated gateway selects a local overview projection that does not read
`auth.users.email`, `auth.users.email_confirmed_at` or premium email reservations.
The UUID-only snapshot intentionally excludes those fields and the reservation
data. Hosted Auth still verifies each request; owner scoping and ledger queries
are unchanged. The complimentary premium display badge is not verified in the
local clone. No schema update or re-export is needed for an installed clone.
