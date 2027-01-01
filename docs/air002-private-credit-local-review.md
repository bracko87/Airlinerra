# AIR-002 private credit and early payoff review

Do not deploy these review SQL scripts to hosted Supabase or register the private worker with a production scheduler. The regular game on port 5188 and its hosted acquisition gateway are unchanged. Credit remains preview-only in the regular game. The dedicated review on port 5189 uses synthetic data only and has a test-only delivery simulation; it is not the normal game's verified delivery workflow.

## Loan behavior
- Existing credit terms: 20% initial payment, 5% annual nominal interest, monthly amortization, 12/24/36/60/120 months.
- Early full payoff is available after verified delivery activation. Pay remaining principal and unpaid interest for installments already due, with no future interest, partial-month interest, or early-payoff fee. This is the review policy, subject to owner approval before normal game activation.
- The backend verifies ownership, current credit state, exact quote and available funds; payoff is atomic and repeat-safe. The regular worker does not collect after payoff. Aircraft remains owned; the fixture flight hold is unchanged.

## Local review
Use this branch, install website dependencies with npm ci, and create a **new empty** database named airlinerra_air002_test on local PostgreSQL. Do not reuse the AIR-001 database. Do not connect this script to hosted Supabase. Set AIRLINERRA_AIR002_TEST_DATABASE_URL to its PostgreSQL URI (loopback 127.0.0.1 only; local credentials). From website run npm run dev:credit-review and open http://127.0.0.1:5189/. The server creates a synthetic test airline, offer and controlled clock. The regular game may remain running separately. The review fixture supports one credit contract and one lease per run; it preserves state on restart. A fresh empty dedicated database is necessary for repeating the full scenario. Never drop any database containing real data.

Select credit, choose term, order, simulate verified delivery, advance to next installment, calculate payoff, confirm full repayment. Then check ordinary cash purchase and lease. The controls only exercise the fixture. The review mode has no hosted session or credentials.

## Tests
Native PostgreSQL 17: 28 tests passed, including existing cash/lease acquisition, all supported schedules, repayment, owner authorization, early payoff, stale quote, insufficient funds, replay, and rollback. HTTP integration against dedicated localhost PostgreSQL passed end-to-end including cash and leasing. The automated browser script is provided but Chromium is unavailable in the execution environment, so actual browser click-through is not verified. For a fresh review fixture, run node tests/test_air002_http_review.mjs (from root) or node tests/test_air002_browser_review.cjs with Playwright and Chromium installed. The tests mutate the disposable fixture, so start each with a fresh dedicated database. Regular game integration and actual delivery/flight activation are still pending; no hosted changes are authorized by this review.
