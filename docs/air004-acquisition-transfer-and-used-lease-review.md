# AIR-004 — Local database review, not a release

The World 1 market remains disabled in the shared hosted database. Do not turn
on either market-control switch as part of this package. This review does not
change any deployed code, factory purchase/lease/credit workflow, or hosting.

## Verified in isolated PostgreSQL
- Existing cash auction ownership, affordability, idempotency, exact outbid
  refund, settlement, registered inventory, generated stock location and
  replacement inventory.
- Used lease auction holds the initial payment plus first month's rent, refunds
  the losing bidder's entire hold, awards a stored leased aircraft, and records
  the first rent as already reserved. The order's upfront price is the initial
  payment only. The first rent must not be debited again at delivery.
- Used award creates a transfer intent from the verified generated stock location
  to the airline's home airport.
- The direct-transfer quote uses the existing shared phase/fuel and airport
  tariff interfaces (tested against controlled fixtures). It checks runway,
  range, reserve fuel, and airport admission. Costs include fuel and airport
  charges; crew is not included. No passengers, cargo or revenue.
- Bounded planning retries blocked candidates, and cannot post cash or claim
  dispatch. Timer-based delivery is blocked for transfer-linked orders.

## Still required before opening World 1
- Verified factory origin catalogue and automatic factory delivery intents.
- Intermediate-stop route search, crew/airport/airspace checks, real flight-engine
  dispatch, arrival evidence, exact-once transfer settlement and fleet-position
  synchronization; quote-only work does not execute a flight.
- Used lease billing adapter consumes reserved first rent once, runs recurring
  payments and expiry/return via verified delivery and movement evidence.
- General registration allocation and authorization instead of private pilot
  airline/contract limits; preserve funds, eligibility, ownership and safety.
- Actual hosted schema installation verification, authenticated browser flow on
  the existing application, and cash/factory lease/credit regressions before
  switching the market to live. Do not use the review SQL on hosted Supabase.

## Isolated test
The existing `tests/test_air003_used_market_native.mjs` requires a new disposable
PostgreSQL database named `airlinerra_air003_test` over loopback. The fixture
creates its own schemas; it cannot be used against the hosted project. It
opens the test market only inside that disposable database. No production
deployment or live database changes are part of this review.
