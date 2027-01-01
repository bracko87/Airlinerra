# Aircraft acquisition and delivery — production requirements (not released)

Cash, factory lease and credit have been exercised in Panonian's localhost session.
The private pilot authorization, aircraft/contract caps, model restrictions and
delivery inspection holds are not the finished game rules. Do not remove
authorization or transactional checks merely to make a button available. Replace
the pilot-only entry points with general authenticated, owner-scoped acquisition
before production activation. No production deployment is authorized by this document.

## Existing interface

Fleet inventory has 20 rows per page, search, ownership, status, location and
group filters. Groups currently persist in browser storage, per account and
airline; they are not synchronized across devices. A later owner-scoped
database implementation must persist, rename, delete and assign groups; deleting
a group must not affect aircraft, schedules or finance. The existing inventory
API's 250-row ceiling also needs server-side pagination before larger fleets are
supported. No change to fleet ownership is made by the UI.

Factory configuration labels preserve the original server identifiers:
PASSENGER-BASE = Factory default; GROUP2-15-CARGO for ATR 72-600 =
Cargo (freighter, 8,700 kg, no passengers). GROUP3-05-COMBI is a separate
44-seat/3,000 kg configuration, currently not a released factory offer.
Used-market condition badges: >=85% good, 65–<85% warning, <65% critical;
C-check estimate <=250 h critical, 251–1,000 h warning, >1,000 h good.
These are visual thresholds only, not maintenance or dispatch rules.

## Production delivery lifecycle

1. Store a verified current airport for generated used aircraft. Use an existing
   eligible airport in the game catalog; retain last verified physical location
   for player-owned listings and prohibit listing an aircraft in flight.
   Preserve provenance, aircraft id and seller/owner. Do not infer the origin
   from the purchasing airline's hub. The current used auction table has no
   location column; this is a migration and generator change.
2. Maintain a model/assembly-site-to-airport reference for new factory orders.
   Factory delivery occurs only after manufacture/stock release at that airport.
3. At purchase, lease or credit order (including auction award), atomically
   reserve stock/funds, assign registration, create applicable contract, and
   queue a unique delivery movement linked to the acquisition. Snapshot the
   buyer's verified main hub as the delivery destination. Actual movement
   scheduling starts after verified physical availability; never teleport an
   aircraft or activate a commercial flight.
4. Use existing Section 9 position, relocation and expense receipts as the
   integration point. Validate tail position, route/range, safe airports, fuel,
   time, crew and maintenance requirements. If required, plan multiple ferry
   legs. If origin equals destination, no ferry or ferry expense is needed.
   Charge actual game expenses (fuel, fees, applicable crew costs etc.) to
   the acquiring company once per completed leg using existing idempotent
   finance receipts. Show an estimate before the order and actual costs in
   the ledger. Preserve a blocked delivery until funding or readiness is met.
5. Update verified current position only after each completed arrival event.
   Display awaiting delivery, at origin, in transfer and arrived at main hub
   according to real evidence. Post-arrival inspection and dispatch gates still
   apply. Subsequent relocation is initiated by the owner through the normal
   relocation flow. Existing unknown legacy locations require evidence-based
   reconciliation, not blanket hub assignment.
6. Replace private single-airline limits with ordinary game restrictions
   (ownership, affordability, stock, server-confirmed contract terms, valid
   registrations, unique idempotency keys and operational readiness).
   All released eligible configurations and players use the same path.
   Keep the used market closed until purchase/auction, lease and delivery
   paths are integrated and verified. World 1 currently has disabled used-market
   release state and disabled used-market leasing.

## Local verification gate

Use the actual player pages on localhost:5188 from main, not a replacement UI.
Isolated database tests: cash, lease, credit, auction award, retries, concurrent
orders, insufficient funds, source/destination validation, multi-leg transfer,
same-airport transfer, interrupted movement/restart, financial reconciliation,
ownership isolation, and no commercial operation before delivery clearance.
Browser verification: existing fleet stays visible; group filtering and
pagination; factory/used offers; all three acquisition methods; correct
physical position and delivery progress after refresh. No Netlify or Supabase
Edge deployment without separate authorization.
