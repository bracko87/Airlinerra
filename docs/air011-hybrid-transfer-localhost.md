# AIR011 — Hybrid aircraft transfer (localhost only)

Open the existing game on localhost:5188 with the populated World 1 launcher:
```cmd
cd /d "%USERPROFILE%\Desktop\Airlinerra\Game\website" && git pull --ff-only origin main && npm run dev:world1
```

The launcher installs AIR011 transactionally over AIR010, preserving existing
orders, cash, positions, contracts and deadlines. Fresh clones receive the same
upgrade. The first run may need the hosted password for **read-only** export;
subsequent runs use the local database. No hosted migrations or deployment.

- All factory and used acquisitions with delivery intents get a 24-real-hour
  planning period starting when ready for collection. Existing unreserved
  transfers get a full window from upgrade/availability; reserved/arrived
  transfers are not interrupted.
- Default destination is the acquisition's original hub. Fleet > View >
  Aircraft transfer: search by airport code/name/city, save a different
  approved airport, see the quote and eligibility, then confirm early if ready.
  Changing destination changes only that aircraft's delivery target.
- Once the deadline passes, the normal cycle may reserve the selected
  destination automatically. A blocked unreserved transfer remains editable
  after the deadline; it cannot bypass native checks.
- Every leg is checked using the current runway, fuel, noise, certification
  and airport operating rules. Time restrictions defer execution; hourly
  samples over the next 24 hours are an estimate, not guaranteed clearance.
  The actual departure still needs all native checks. Once reserved, the
  route is locked; changed conditions can delay a reserved flight.
- Transfer notices are persisted, owner-scoped and deduplicated. Fleet
  inventory's expandable Transfer notifications panel lists up to 50 recent
  events (ready, two-hour reminder, block/curfew, scheduled, departed, arrived).
  The fleet screens refresh while a pending transfer is visible. This is
  in-game fleet notification history, not email or a global notification bell.
- No new charge at planning, confirmation or reservation. Existing signed
  movement, fuel, crew, ledger and delivery verification remain authoritative.
  Unsupported catalogue evidence and missing funds still fail closed.

Verification: actual-schema rollback regression in
`server/sql/test-air-010-actual-ferry-crew.sql` exercises both AIR010 and AIR011,
including manual confirmation, two-hour reminder without duplication, actual
curfew deferral, expiry, blocked certification, late edit, owner protection,
single-leg and two-leg signed ferry costs and final position. A populated
local restore containing cash, lease and credit orders was upgraded twice:
orders, company cash and the original planning deadlines remained identical.
Native localhost UI acceptance requires the user's signed-in browser; no
hosted writes are performed.

### Windows installer compatibility

SQL files are checked out with LF and the launcher stages UTF-8/LF copies
before executing them, even if an existing Windows checkout uses CRLF.
AIR007 normalizes only CRLF before its exact function-anchor checks; real
definition drift still fails closed. A PostgreSQL 17 rehearsal using current
hosted acquisition definitions with injected CRLF passed the populated
AIR010/AIR011 installation, cash/lease/credit and used market rollback
transactions. The exact Windows launcher still needs the owner's localhost
acceptance run. A failed initial install removes only the newly created
incomplete local database, so the next attempt needs a fresh read-only export.
