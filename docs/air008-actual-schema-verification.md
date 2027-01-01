# AIR008 — actual-schema acquisition review (local only)

The owner's 4,473,596-byte schema export was restored into a separate PostgreSQL 17
database named `airlinerra_world1_local`, loopback port 55440. It contained
771 tables/views in the two Airlinerra schemas. Supabase dependencies omitted
by the export were minimally recreated locally (auth identity table, empty
vault view, public world table, roles and pgcrypto). The export contains no
player data. Only a small read-only reference-data subset (ATR 72-600, admitted
TLS/FRA/BEG, airport/fee/configuration reference rows) was copied from hosted
Supabase. No real player, cash, inventory or order was copied or changed.

Installation order verified on this restore (not a hosted migration):
1. Local world and disposable identities, original AIR001 and AIR002 pilot
   installers, then AIR007 general-world1-acquisition.
2. AIR001 billing integration body, billing worker, expiration, route closure,
   return clearance, operational clearance, settlement preflight, return state,
   return transaction, closeout worker, returned-aircraft-assignment guard;
   AIR002 credit billing and payoff.
3. AIR003 used market; AIR004 transfer planning; AIR005 multi-leg planning and
   used rent; AIR006 ferry engine, delivery anchor, factory transfer intents,
   used lease expiry; AIR007 local World 1 cycle.

Fixes following the real-schema test:
- Generated used passenger lots have an automatically captured
  `model_default` cabin snapshot. List/detail eligibility, bid and award
  now consistently allow such snapshots. Player-owned listings, unverified
  configurations and different snapshot provenance remain excluded.
- Factory delivery reservation creates the maintenance identity needed for
  verified ferry tracking. No age, condition, location, hours or cycles are
  invented before handover. Existing maintenance rows are preserved.
- Returned assignment guard accepts the dedicated loopback test database.

`open-air-008-local-world1-market.sql` opens cash/lease market and enables
ferry intent creation only in the named local database after installing the
review chain. It does not activate or bypass any trusted flight, fuel or
movement gate. The original hosted release state is not changed.

`test-air-008-actual-market-transactions.sql` is a rollback-only database
regression for the same dedicated initialized clone with the specific reference
rows and no acquisition orders or used auction lots. It is not a stand-alone
schema bootstrap or a production migration. The test verifies non-pilot cash
purchase and replay, three leases, two credit orders, six unique registrations,
six installed cabins, six maintenance identities, six TLS-to-BEG delivery
intents, generated cabin snapshots, used cash and lease bids/escrow, timed
settlement, two FRA-to-BEG delivery intents, first rent and exact reconciliation.
All fixture transactions rolled back. Local market opening independently
returned world 1, live, lease_enabled=true. 51 existing Node API/credit/lease/
market/local-gateway regression tests passed.

Not yet verified: a complete populated local player database, frontend on
the actual signed-in site, movement/fuel/landing/inspection/return end-to-end
on real engine data, international registration formats, used auto-registration,
unsupported local API routes, and automatic billing/expiry on the full real
lifecycle. Do not equate transaction success or market opening in this
isolated clone with full player-site readiness. No deployment.
