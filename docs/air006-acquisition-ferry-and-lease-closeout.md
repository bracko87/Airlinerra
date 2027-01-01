# AIR-006 — acquisition ferry and used lease closeout (local review)

No hosted migration, cron installation, market activation, or Netlify deployment.
The current production-facing acquisition pilot paths remain unchanged.

## Implementation and evidence
- Dedicated acquisition-ferry leg identity extends the existing signed movement
  parent constraint without changing commercial, maintenance or storage parents.
- Uses the shared game clock, route restriction check, fuel quote, fuel supply,
  departure and arrival fuel functions, signed movement, position and airframe
  usage functions. The first fuel supply exception is scoped to the first
  verified acquisition leg, not any other aircraft.
- At each leg departure, a reconciled airline balance is charged the quoted
  fuel and airport fees once (EXPENSE); arrival cannot repeat the charge.
  A reserved route is not a full-route cash escrow. Subsequent legs can be
  delayed for insufficient funds. Airborne legs can arrive even if new ferry
  departures are switched off. Intermediate stops wait 45 minutes.
- Same-airport handover creates no fictional flight/expense. Final delivery
  creates a pending inspection, never activates the aircraft.
- A bounded, separately callable cycle plans, reserves and advances ferries.
  Cron is intentionally not installed yet.
- Factory orders from the ten eligible makers receive a future transfer intent
  from an admitted game supplier handover hub when the ferry release is
  enabled. The current 37 eligible configurations passed the runway screen
  in read-only hosted catalogue queries. These are game handover hubs, not
  verified individual real-world final assembly locations. Existing orders
  are not retroactively modified.
- Delivery-anchor predicate is extended for a ferry-completed acquisition;
  existing legacy eligibility is preserved. The exact hosted definitions
  were loaded for patch compilation, but the complete approval flow has not
  been exercised on an actual hosted-schema clone.
- Used-lease expiry reuses the factory settlement and operational clearance
  rules with used-contract provenance. It requires verified grounded
  movement, cleared schedules/maintenance/storage and all rent receipts.
  Terminal return is non-refundable and idempotent. Local review only;
  no actual lessor relocation or relisting has been released.

## Verification
`tests/test_air003_used_market_native.mjs`: disposable native PostgreSQL
fixture only, including real movement-decision/airframe-usage logic and
controlled shared fuel, restrictions, clock and position interfaces. Tests
cover two-leg departure/arrival/cost/usage/replay, disabled-release airborne
recovery, factory availability date and zero-cost handover, and expired
used lease terminal state with complete receipts and operational clearance.
The fixture is not a full hosted schema rehearsal.

## Remaining release blockers
- Full native schema and shared fuel/maintenance/route-clearance execution;
  supplier crew and game permission policy (the proposed supplier ferry
  is not a commercial airline schedule; crew costs are not yet included).
- Verified post-arrival inspection, billing/credit activation, and scheduler
  integration with the existing game clock.
- General ownership-driven registration allocation and removal of pilot
  purchase/lease/credit authorization/caps and delivery holds, while retaining
  legitimate model, funds, idempotency, ownership and safety constraints.
- Localhost real player-site/browser acceptance and market activation.

Do not install these review SQL scripts on the shared hosted database or open
the hosted market until those requirements have passed. No manual action is
required for the current review.
