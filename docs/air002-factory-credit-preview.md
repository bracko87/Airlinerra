# AIR-002 — factory aircraft credit, stage 1 (private review)
- 20% initial down payment, 80% financed, fixed 5% nominal annual interest on outstanding principal.
- Available terms: 12, 24, 36, 60 and 120 months. Default preview 60 months.
- Monthly annuity uses exact integer cents with half-up rounding, adjusted final payment.
- First payment one month after verified delivery; ownership airline; early payoff planned.
- Stage 1 is quote only. No credit transaction is wired to any backend. The order button remains disabled and the click handler independently rejects credit. No schema, stock, balances, or hosted API changes.
- Cash and lease orders use the existing paths. Fixed missing quantity declaration in the cash display.
- Run `node --test tests/test_air002_factory_credit.mjs` from repository root.
- Next: atomic owner-authorized loan entry, delivery clock, periodic repayment ledger, early payoff, concurrency/idempotency and insufficient funds. Verify in isolated database before any hosted activation.
