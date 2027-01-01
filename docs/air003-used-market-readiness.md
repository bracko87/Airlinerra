# AIR-003 — generated used-aircraft cash auction, first step

Status: code prepared; isolated PostgreSQL integration passed. Shared Supabase
World 1 market remains disabled. No Netlify or Supabase Edge deployment.

## Verified current hosted state
- World 1 active; 422 generated purchase listings, 211 generated lease listings.
- Settlement job already runs every minute. Disabled market means it awards none.
- Existing settlement omitted required seller_id on replacement listings.
- 170 cash lots have reviewed configurations; 252 still require configuration
  review. These are real readiness gates, not private pilot caps.
- No current player-owned used lots or active bids at the time of inspection.
- Lease billing and direct transfer from a previous player are not ready.

## Implementation
- Review SQL server/sql/review-air-003-used-market-cash.sql repairs the existing
  cash bid and award functions without modifying the live market-control row.
  Owner verification precedes replay; shared registration lock prevents races
  with automatic factory registration. It rejects unsupported leases, previous
  owner stock and unreviewed configurations before cash escrow.
- Generated stock receives an initial game-catalog origin based on its seller:
  FRA, CDG, DXB, LAX, MAD or SIN. These are game design locations, not claims
  about real aircraft or the historical position of player-owned inventory.
  The airports must be admitted, runway >= 3800m and remote stands available.
  Existing generated available listings are seeded; future replacement listings
  receive an origin in their insert transaction.
- Successful cash award creates a stored aircraft and a durable delivery intent
  from its origin to the verified airline home airport. The record is NOT a
  scheduled flight or an operational position anchor. No transfer costs are
  invented or charged. The ferry worker, flight engine and landing evidence
  still need integration before release.
- The existing localhost gateway can send exact authenticated bid-used
  requests; the server release flag remains authoritative. No Panonian-only
  bid cap; no new development switch. The checked-out fleet implementation
  returns origin and bid eligibility; hosted Edge must be updated separately
  or a checked-out backend used to see these fields.
- Existing factory cash, lease and credit routes are unchanged. Existing
  pilot caps remain in place until their general authorization is implemented;
  do not remove guards as a shortcut.

## Verification and release gate
- tests/test_air003_used_market_native.mjs requires an empty, dedicated loopback
  airlinerra_air003_test database; it applies the review SQL and opens only the
  disposable database. Validates closed market, access checks, insufficient
  funds, correct hold, retry, outbid refund, award, replay, seller and origin,
  and durable main-hub transfer intent. No hosted writes.
- tests/test_air003_used_market_gateway.mjs verifies existing localhost route
  and protected bid shape with an ordinary airline identity.
- Before enabling World 1 on shared Supabase: verify full-schema integration
  with actual triggers, ensure the C-check estimate survives award, resolve
  automatic national registration and cross-feature request collisions,
  integrate transfer planning/execution/expenses and inspection gate, then
  verify the normal localhost player page against the intended backend.
  Keep used lease billing disabled until separately implemented.
- Opening World 1 in the shared hosted DB affects all invited players even
  when the browser is localhost. Do not silently activate it or deploy.
