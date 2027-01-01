# Panonian two-contract private lease review

Only the existing owner-authorized and expiring Panonian lease pilot is extended
from one to two total contracts. The existing acquisition advisory lock,
idempotency, registration, cash, delivery and operational holds are unchanged.
No third contract or other airline is authorized. The authorization expiry is
not extended by this change.

Existing database installations: apply only
`server/sql/extend-air-001-private-lease-pilot.sql` as a transaction.
It is idempotent and refuses unexpected order function definitions.
New installations use the updated original pilot installer.

No hosted Edge Function or Netlify deployment is needed for local review.
The hosted lease availability endpoint still checks the original limit until a
separate future release. Start the regular built website in lease-only backend
mode; all other APIs, including cash, credit and fleet reads, remain on the
existing hosted endpoints.

Windows CMD (from website directory):

```cmd
set "AIRLINERRA_LOCAL_LEASE_BACKEND=1"
set "AIRLINERRA_LOCAL_PRIVATE_FACTORY_PURCHASE=1"
set "AIRLINERRA_LOCAL_PRIVATE_FACTORY_LEASE=1"
set "AIRLINERRA_LOCAL_PRIVATE_FACTORY_CREDIT=1"
npm run dev:backend
```

The existing secure password prompt keeps credentials in the local server process.
Expected console: Fleet backend hosted-edge, Private lease gateway local-source.
The private test airline may create a second lease and must be blocked after that.
