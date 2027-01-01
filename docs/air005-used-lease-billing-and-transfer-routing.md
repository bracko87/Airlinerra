# AIR-005 — Used lease billing and multileg transfer quotes

Local review only; no release or deployment. Builds on AIR-003/AIR-004.

- Every new auction hold has a unique ledger reference. The first used lease
  instalment checks the winning bid, settled escrow, awarded aircraft,
  airline, contract values and ledger before posting anything.
- On verified delivery, first rent is reclassified using offsetting auction
  escrow credit and rent expense entries, with permanent links to both
  entries. No cash changes during reclassification. A monthly receipt uses
  the existing rent ledger representation; replay cannot debit twice.
- Subsequent rent uses the same monthly charge writer as factory rent.
  The bounded used-lease worker retries failed accounts without starving
  others. It is not scheduled. Factory billing is not redirected.
- The planner can quote up to eight progressive flight legs using verified
  airports, coordinates, runway, range, reserve fuel and tariffs. It checks
  each leg and sums the fuel, fees and flight time. Search is bounded (24
  candidates per hop), so a failure does not prove that no possible route
  exists. Crew and stop turnaround are excluded. There is no dispatch
  authorization, reservation, fuel purchase or cost posting.
- Native PostgreSQL fixtures verify both changes, including corrupt-escrow
  refusal, no charge before delivery, monthly replay, insufficient funds,
  unchanged factory rent, direct and intermediate-stop planning, and
  rejection of unsuitable airports. The delivery anchor in the billing test
  is fixture evidence, not an actual arrival.

## Release blockers

The hosted market remains closed. The existing maintenance relocation engine
requires an in-service aircraft, a maintenance trip, a verified operational
position, AOC/licence, the signed movement ingress and specific fuel receipts.
Its storage counterpart also requires storage-specific provenance. Acquisition
aircraft cannot be passed into either without extending the engine and its
evidence schema. Do not remove those gates or treat a transfer quote as a flight.

Still needed: verified factory origins, real acquisition ferry reservations and
signed movement/arrival/expense receipts, used lease expiry and return
integration, general registration and owner acquisition authorization instead
of pilot limits, and native browser integration. The verified billing module
is not itself authorized for hosted installation. Keep cash, lease and credit
pilot paths unchanged until full end-to-end verification.
