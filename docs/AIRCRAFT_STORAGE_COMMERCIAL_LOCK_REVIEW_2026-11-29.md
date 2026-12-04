# Storage commercial lock-order review — 29 November 2026

Review only; no production writes or authorization.

## Verified dispatcher regression
Run 46293627220 at 1de93939a6305969fcf4c68dad8759729648f70a passed all eleven departure cases with the actual dispatcher and synthetic dependencies, storage-bound arrival continuity and the real disposable pg_cron billing test. In non-atomic mode early custody/handoff rejection now occurs before fuel; a late storage-specific rejection raises inside the event savepoint and is handled without retaining synthetic fuel writes. Historical installation digests are rejected for this changed SQL. Ordinary legacy arrival with disabled controls is an additional test, not yet verified at the time of this review.

## Live read-only lock-order inspection
Inspected current function definitions via pg_proc, not execution:
- section9_record_signed_operated_flight_movement_v1: world and release rows FOR SHARE, dispatcher advisory lock, schedule and capacity rows FOR SHARE, aircraft inventory row FOR UPDATE, aircraft-associated row FOR UPDATE, then INSERT into the movement table.
- section9_auto_supply_game_only_fuel_v1 and section9_verify_game_fuel_before_departure_v1 take row locks on fuel-related data. Neither inspection establishes an early airline row lock.
- section9_save_owned_crew_plan_preview_v1 and section9_save_owned_rolling_crew_plan_v1 explicitly acquire airline row FOR UPDATE at entry.
- New guard_commercial_departure_storage_handoff_v1 (final version in aircraft_storage_commercial_binding_review.sql) acquires airline FOR UPDATE after the legacy movement has already taken its aircraft lock, even when no storage custody or handoff exists.
- Storage crew-bound booking acquires airline FOR UPDATE before aircraft inventory FOR UPDATE. The existing commercial duty guard also acquires airline FOR UPDATE; the current legacy plan-save functions already take that lock.

## Release blocker
This establishes a potential aircraft->airline versus airline->aircraft lock inversion, not a measured production deadlock. The two transactions may wait in opposite order if they reach those locks concurrently. The disabled candidate has no storage records, but the new movement trigger would still add an airline lock to ordinary departures. The booking function can acquire locks before checking its release flag. Do not infer concurrency safety from empty storage tables or the dispatcher fixture.

## Required resolution
Test a two-session disposable reproduction using the real movement trigger and booking/legacy lock ordering; review a consistent order or a guarded dormant path. Any dormant path must serialize activation and preserve protection for existing storage custody and handoff records after disabling new bookings. A simple early return on disabled binding is insufficient. Avoid changing shared production policy controls. Repeat concurrency and normal arrival/departure tests before finalizing the new preview receipt. Do not deploy the currently blocked package.

Production backup/PITR availability and operational approvals remain unverified.

## Lock-order correction and local evidence

The review candidate takes the World 1 airline row lock inside the dispatcher event savepoint before fuel preflight and in the signed writer before schedule and aircraft locks. The signed writer keeps the existing dispatch and cancellation advisory lock ahead of the airline lock. Storage booking and crew plan writers take the airline lock before aircraft or crew state. The movement patch checks the existing source anchors and stops installation on drift.

Custody and handoff checks still run with new bookings disabled. Fresh crew-bound bookings lock and read the release row inside the transaction, after ownership and replay checks. Commercial handoff binding share-locks its release row when enabled. Use a dedicated transaction for release switch changes so these changes do not acquire airline or aircraft locks.

### PostgreSQL 17.12 on a disposable loopback cluster

- The pinned HMAC-signed movement writer, booking wrapper and final departure guard ran with synthetic dependency data. Two concurrent sessions completed in each order. With only the airline row held by the first session, PostgreSQL reported that the writer was waiting and a probe confirmed that the aircraft row was still free. The airline holder completed the booking check and released the waiter. Movement and position writes disappeared after rollback.
- A fresh booking waited for concurrent activation and observed the committed switch. Deactivation waited for a booking that had already observed the enabled switch. Existing crew custody and a promoted handoff each rejected a signed departure with the controls disabled.
- The pinned dispatcher passed eleven departure cases with synthetic dependency writers. These were ordinary, ordinary disabled, custody, custody non-atomic, late custody, delayed, downstream, non-atomic handoff, release disabled, binding failure and successful handoff. Ordinary disabled arrival and replay, storage-bound arrival with binding disabled, and storage-bound arrival failure rollback also passed.
- The patched HMAC-signed writer recorded an ordinary departure and arrival with storage controls disabled on the fixture. A stored aircraft was rejected before movement insertion. Rolling back returned both movement and position tables to their starting state. Reapplying the movement patch rejected source drift and retained the installed function.
- The leasing billing fixture passed verified delivery, owner isolation, installment ordering and month boundaries, replay, due dates, balance reconciliation, insufficient funds, term limits and private immutable receipts.
- The local storage SQL fixtures passed approved narrowbody monthly pricing, exactly-once expense, background billing and expiry, ended-session billing, reservation conflicts, atomic crew-bound booking and protected custody. The local cluster did not have `pg_cron`. Scheduler execution requires the review CI job with the extension installed.

### Installation gate

Assembly with existing registry data produced 63 pinned components and SHA-256 `02757e35a57788b2a22250701c6d2c8bf544f91646253cb3d6e6a7fb09876326`. Disposable probes rejected a missing registry, missing or changed identities, and missing source fingerprints. After the identity and source probes, all nine fixture rows still existed and the storage schema had not been installed. Both builders rejected the revised digest against the historical verified receipts.

The private schema clone was unavailable locally. Full rollback and persistent installation of this revision, including source parity and structural fingerprints after reconnect, remain release blockers. The revised digest records package assembly. The inventory check passed for all 65 review SQL files, including the two files reviewed outside the installation transaction, and matched the exact 271 configuration proposals.
