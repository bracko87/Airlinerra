# AIR009 — actual-schema ferry verification (local only)

AIR008's isolated PostgreSQL 17 restore was reused. The previously read-only
reference subset was expanded with actual A350-900 (25) catalogue, cabin,
factory, fuel and matched noise-certificate records, ATR 72-600 (28) fuel data,
the three airport game restriction records, actual tariff data, and a
reference row establishing the existing uniform game fuel-price assumption
($0.95/kg). No hosted player state, signing key, approval or cash was copied.

The guarded rollback-only `server/sql/test-air-009-actual-ferry-transactions.sql`
runs on the installed, empty dedicated `airlinerra_world1_local` schema with
those reference rows. It first verifies the actual native clock producer and
receipt flow, then uses a disposable key and a backwards-only historical
clock fixture inside the rolled-back transaction, so the test need not wait
several real hours. Flight restrictions, movement decision, signed movement
guard, fuel/model/custody and receipt functions, position writes, acquisition
functions, maintenance usage and ledger are all actual schema functions.
No game time is altered outside the transaction.

Results:
- A350-900 TLS–BEG direct route: $12,797.11 direct fuel/airport costs; reservation
  posts nothing, release-off blocks departure, departure pays exactly once,
  premature arrival blocked, actual fuel load/departure/arrival receipts,
  signed departure and arrival, tracked hours and cycle, grounded at BEG,
  delivery pending inspection, exact ledger reconciliation; repeat arrival
  does not post again.
- ATR 72-600 TLS–FRA–BEG two-leg route: $13,345.08 quoted. In the actual
  database configuration 28 lacks a matching official noise certificate.
  TLS and FRA have noise restrictions, so departure is correctly refused
  with no additional debit or fabricated location. This is a real existing
  game policy, not the former pilot airline cap. Do not waive it silently.
- Direct operating charges cover trip fuel and airport fees; crew cost is
  excluded by the current quote and remains deferred. No real-world dispatch
  or legal approval is represented.

Four failing non-deploying GitHub workflows had the same two outdated
assertions. The used-aircraft read-only test now actually attempts a bid
through its protected gateway and asserts that it returns a forbidden error
and makes no upstream write. Owner-dev's supported method is retained.
The staffing test still prohibits browser-local staffing/route/salary writes,
but permits precisely the owner-and-airline-scoped fleet group preference.
Both tests and fleet organization tests initially passed 24 cases. Combined
API, acquisition, market, fleet and navigation regressions: 77 passing locally.

The owner-scoped local fleet list now includes transfer origin/destination, estimated
and actually paid direct cost. The existing inventory and profile display the
assigned handover explicitly as an intent, not a verified physical position.
The read itself was executed against the actual A350/ATR fixture: paid
$12,797.11 for the arrived A350 and $0 for the blocked ATR. Hosted queries
are unchanged.

The schema-only dump cannot populate the complete signed-in game instance.
A full browser test against the user's Windows localhost and complete local
reference/player database, the remaining aircraft certificate data, crew-cost
settlement, and full multi-leg execution with a certified eligible airframe
are not claimed complete. Hosted database and Netlify unchanged.

## Broader non-deploying CI follow-up

The first main push triggered 20 workflows (14 passed, 6 unrelated suites failed
on older assertions not exercised by the preceding nine workflow runs). All
four previously failing acquisition/account-related workflows and the full
invitation-only static build passed. The follow-up changes only regression
assertions and documentation, not operational rules or a deployed service:

- Cabin forecasts now test the existing consumption-only 70% included model,
  paid demand and cost equality, and deterministic simulated receipt behavior.
  The old stock-based full-budget assumptions were intentionally superseded.
- Active commercial route creation/cancellation and live booking reads retain
  strict server confirmation; tests now distinguish those from inactive plans.
- Shared employee catalogue navigation and salary/statistics placeholders are
  checked in their existing layouts, rather than older grid markup.
- The current aircraft profile deliberately removed the legacy starter and
  six-button maintenance panels (the profile regression explicitly requires
  their absence). Retain that design; test the actual six-row maintenance
  cycle, provider quote, routine booking, payment-required display, and
  existing guarded starter API. New delivery inspection UI is not established
  by this test.
- Browser persistence guards allow only the pre-existing scoped fleet grouping
  preference and the precise pending crew confirmation idempotency request;
  all other game-state writes remain forbidden. Neither exception authorizes
  a game transaction or changes server data.

141 targeted Node tests passed with these updates, including acquisition,
lease, credit, used-market, owner gateway, route and maintenance checks.

Final native scheduler regression: A350 order reservation, departure and
arrival now execute through `run_local_world1_acquisition_cycle_v1`, not
only through direct leg calls. All seven stages completed without a stage
exception, including on arrival while new ferry departures were paused.
Exact direct cost, cash, ledger, fuel receipts, grounded arrival, usage and
replay assertions passed again. Other billing stages had no due payments in
this specific ferry fixture; this is not evidence that every lease/credit
lifecycle has run in the full signed-in game. The ATR restriction failure
also remains verified.
