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
separate future release. Localhost confirms the owner's current authorization
with that endpoint, then checks the exact first held lease using a fresh
owner-scoped fleet read. The hosted order endpoint executes the authoritative
two-contract database guard; this preview is not permission to bypass it.

Use the normal built website and existing HTTPS APIs for all transactions.
A direct PostgreSQL connection is not required for this pilot. In particular,
do not use dev:backend for the ordinary lease review.

Windows CMD (from website directory):

```cmd
set "AIRLINERRA_LOCAL_FLEET_BACKEND=0"
set "AIRLINERRA_LOCAL_LEASE_BACKEND=0"
set "AIRLINERRA_LOCAL_PRIVATE_FACTORY_PURCHASE=1"
set "AIRLINERRA_LOCAL_PRIVATE_FACTORY_LEASE=1"
set "AIRLINERRA_LOCAL_PRIVATE_FACTORY_CREDIT=1"
npm run dev
```

The existing test authorization still expires at its original time.
The private test airline may create a second lease and must be blocked after that.
