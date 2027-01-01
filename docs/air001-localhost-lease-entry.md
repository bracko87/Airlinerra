# AIR-001 private localhost lease entry point

This change connects the client to a **separate, disabled-by-default** private lease Edge entry point. It does not modify the existing hosted fleet endpoint, purchase SQL, cash authorization, or market release settings. No live lease is created by installing or building these sources.

- Localhost opt-in: `AIRLINERRA_LOCAL_PRIVATE_FACTORY_LEASE=1`.
- Hosted private endpoint slug: `airlinerra-private-factory-lease`.
- Owner-approved acquisition pilot: the dedicated Edge entrypoint is enabled, but the expiring private DB authorization row is the kill switch. Only one order total may be created. The hosted acquisition rollback test passed; the pilot holds that lease's order delivery and fleet status until separately verified billing/dispatch integration. Global leasing stays disabled.
- The separate endpoint must use the existing protected server authentication and the private lease authorization function. The authorization is scoped to the designated test airline and expires. No public market flag should be changed.
- A single verified draft lease offer is permitted per request. The client preserves an idempotency key across ambiguous failures. Cash orders and reads are routed as before.
- Lease availability is checked independently of normal fleet reads; an unavailable endpoint must not hide owned aircraft or purchasing offers.

## Verification

Run `node --test tests/test_air001_private_lease_endpoint.mjs` from the repository root. Tests use mock endpoint/database dependencies, not actual hosted mutations. The broader lifecycle SQL remains under the existing review-only release gate; only the acquisition pilot has been installed on the hosted database. A real browser purchase, positive actual-schema acquisition/delivery/billing check, and explicit private hosted activation are not implied by these unit tests.
