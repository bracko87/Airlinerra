# AIR-001 private verification handoff

Status: **private implementation checkpoint; production activation not approved or release-ready.**
Branch: `work/aircraft-auto-registration-private-test`. Keep main and production unchanged.

## Recorded verification

- Local operational clearance and combined scheduler suites: 13 PASS notice groups in the user's run of revision 6c64ed97; independent backend lock test: 1 additional PASS. These cover acquisition, billing, expiration, safe route cancellation, terminal state, cash and ledger reconciliation, non-refundable upfront payment, retries, fairness and scheduler contention.
- Fresh production schema-only export restored into a rolled-back local test transaction: billing and dispatcher guard definitions installed, operational clearance column compatibility, negative closeout entry points and rollback passed.
- Revision 745f526d: all 13 actual-schema assignment triggers installed; isolated normal assignment accepted, returned insert/reassignment rejected, rollback passed.
- Returned-fleet client change: both Node regression tests passed; all five changed JavaScript modules parsed successfully. Tests cover current fleet counts, retained history, and route/cabin selection wiring. This is not a browser end-to-end run.

## Behavior and release boundary

A returned lease remains an immutable historical inventory record. It no longer contributes to the current leased fleet count and cannot be selected for new route or cabin work. The profile remains available as history. Upfront payment is non-refundable; terminal completion adds no refund or additional ledger debit.

No public lease purchase or production scheduler activation has been performed. The private SQL functions and scripts intentionally retain local-only guards. Do not copy the review scripts directly into production, merge this branch for release, remove the guards, or mark the production roadmap item complete on the basis of these tests alone.

## Separate production release gate

Before production activation, obtain explicit release approval, then:
1. Reconcile the candidate against the current main/schema and verify the player-facing lease acquisition entry point and authorization.
2. Run populated actual-schema positive acquisition, delivery, billing, closure and return plus a browser read-only/history smoke test; the current full-schema runs establish installation and negative-entrypoint compatibility, not this positive end-to-end case.
3. Resolve real custody and outstanding liabilities explicitly, and verify no operational writer bypasses the returned-aircraft guard (including concurrent return/assignment).
4. Prepare an ordered, versioned install with production-safe authorization and bounded scheduler configuration; capture exact existing function/trigger definitions and job configuration before installing. Stage installation with jobs disabled; enable only after smoke verification.
5. Rollback: disable new scheduler admission first and wait for active transactions; restore captured functions and job configuration; preserve completed leases, receipts, financial ledger and flight history. Do not remove terminal-state protection or narrow status constraints while terminal records exist. Any data repair must be independently reviewed, reconciled, and approved.
6. Verify real scheduled execution and monitoring after authorized deployment.

No further manual regression runs are required merely to retain the completed private checkpoint. Production release remains a separate blocked gate, not a 100% verified launch.
