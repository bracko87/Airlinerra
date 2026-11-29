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
