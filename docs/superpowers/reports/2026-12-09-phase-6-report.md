# Phase 6 — Free hardening: report

Spec: `docs/superpowers/specs/2026-12-09-phase-6-hardening-design.md`
Plan: `docs/superpowers/plans/2026-12-09-phase-6-hardening.md`
Commits: `af23bc3..` on `main` (pushed).

**Status: accepted by the owner on 2026-12-10.** Both migrations are applied, the live contract run passed 36/36, and CI is green.

## What shipped

- **Sample-ratio check and revenue per session** (`fbd8a43`).
  - A chi-square test of the observed holdout share against the configured one. At p < 0.001 the Experiment page says the split is broken. Under 100 sessions, or with a 0% holdout, it is not judged.
  - Revenue per session per arm, with a 95% interval.
  - Copy in `src/lib/splitCheck.ts`.
- **Router extracted** (`bce7c21`) into `src/lib/agents/router.ts`, with no behaviour change.
- **Prompt versions** (`6b4f0cc`): every AI decision records a short hash of its task and system prompt. The explain drawer shows it.
- **Router eval** (`312300e`): 30 labelled messages in `src/server/ai/eval/router-cases.ts`. `npm run eval` scores the rules router and fails below the baseline.
  - **Rules baseline: 19/30 = 63.3%.** Most misses come from "hi" matching inside "something", "anything" and "this".
  - **Gemini: not run.** That is an owner step, because it spends the free-tier key.
- **Payment reconciliation** (`aff1d96`, `f96b776`).
  - Runs hourly from `.github/workflows/reconcile.yml`, and from a button on the Orders page.
  - Repairs only orders Razorpay already captured, through the webhook's idempotent path. It never moves money and never creates links.
  - Each run checks 20 orders, aged 15 minutes to 7 days. Each Razorpay read times out after 2.5 s, and a failure counts against one order only.
- **Retention and the reset guard** (`5b0fd5c`).
  - `repo.purgeOldData` and SQL `purge_old_data` delete:
    - simulated events after 7 days;
    - other events after 90 days;
    - webhook ids after 30 days;
    - rate-limit windows after 1 day.
  - Order, payment, recovery and `EXPERIMENT_EXPOSED` events are never deleted.
  - The nightly route resets only in demo mode. With `DEMO_MODE=false` it only purges, and returns `{ purged }`.
- **Docs** (`bf4f84f`, `f96b776`):
  - README: one line on the three new checks, and the known limits brought up to date.
  - ARCHITECTURE: split check and revenue per session, plus new sections on the router eval, reconciliation and retention, and four new rows in the decisions table.
  - ROADMAP: six items marked done.
  - DEPLOY: the fourth migration, `reconcile.yml`, and a warning that a real store must set `DEMO_MODE=false`.
  - Private interview guide and resume bullets, using measured numbers only.

## Checks

- `npm test`: 525 passed, 2 skipped. Type-check, lint and build are clean.
- CI is green on `5b0fd5c` and `bf4f84f`.
- Live contract test (`SUPABASE_CONTRACT_TEST=1`) after the migration: **34/34 against live Postgres**, including the 3 retention tests. The suite reseeds the store between tests, so the live demo was left on its seed data.

## Rulings made during the build

1. **Worked on `main` without a worktree**, as in Phases 1–5. *Cost if wrong:* commits land on main instead of a branch.
2. **Split-check copy lives in a tested helper**, `src/lib/splitCheck.ts`. *Cost if wrong:* one extra small file.
3. **The Phase 5 branding guard matched the verb "judge".** It now matches the removed phrases. *Cost if wrong:* none.
4. **The orchestrator imports only `extractAmount` and `routeMessage`.** *Cost if wrong:* none.
5. **`promptVersion` is optional.** Decisions stored before Phase 6 have none. *Cost if wrong:* none.
6. **The Gemini eval waits 4 s between calls and counts fallbacks separately.** *Cost if wrong:* a 2-minute run.
7. **I did not run the Gemini eval.** It spends the owner's key. *Cost if wrong:* no Gemini score until the owner runs it.
8. **Reconciliation returns counts, not id lists.** *Cost if wrong:* a merchant must open an order to see which one was repaired.
9. **A Razorpay error is a per-order 502.** It never aborts the batch. *Cost if wrong:* none.
10. **A contract test had the wrong sequence.** The rate-limit assertion moved to the day-29 purge. *Cost if wrong:* none.
11. **The purge skips events whose timestamp is not in ISO form.** *Cost if wrong:* those rows are never deleted. See deferred minor 1.
12. **Live mode only purges; demo mode only resets.** *Cost if wrong:* none.
13. **Each reconciliation read has a 2.5 s timeout, not the whole run.** *Cost if wrong:* during a full Razorpay outage one run can still time out, and the next hourly run retries.
14. **The `DEMO_MODE` risk is fixed in the docs only.** The default stays as it is, because changing it would turn demo tools off on the live demo. *Cost if wrong:* an owner who skips the docs loses data.
15. **The reviewer's "declined to judge" items stand.** They are: failed orders paid outside the link; processing or authorized orders; the broad revoke; the erfc approximation. All are scoped by the spec or were there before this phase. *Cost if wrong:* those cases need a person.

## Final review

A fresh reviewer read the whole branch (`af23bc3..bf4f84f`). The verdict was "with fixes", with no Critical findings. All five Review Focus scenarios are handled.

Two Important findings were fixed, each test-first:

- **A Razorpay call that hangs stalled the whole reconciliation run.** Fixed with a per-call timeout. Test: `razorpay.test.ts` › "gives up on a Razorpay call that never answers, as a 502".
- **A real store with `DEMO_MODE` unset would be wiped every night.** DEPLOY now lists `DEMO_MODE` and warns about it. Test: `presentation.test.ts` › "tells a real store to set DEMO_MODE=false".

## Deferred minors, all closed (`4bcebe6`)

The owner asked for all six to be fixed. Each fix has a test that failed first, except 4 (see below).

1. **An impossible date can no longer stop the purge.** `safe_ts()` returns null for a date that doesn't parse, and that event is left alone. New migration: `20261213000000_phase6_minors.sql`. Test: `supabase.contract.test.ts` › "purge_old_data survives an event with an impossible date". It failed on the live database with "date/time field value out of range".
2. **The purge scans events once.** There is one `delete … using` that counts both kinds. No index was added: an index on the cast would need a function marked immutable that isn't. Test: `migration.test.ts` › "deletes events in one pass".
3. **A paid link records its captured payment**, not an earlier failed attempt. Test: `razorpay.test.ts` › "takes the captured payment of a paid link".
4. **Session denominators: not a real bug.** A test pinning one shared denominator passed before any change, because the report and the split check both apply the same `max(sessions, converted)`. The test now stays, and both use one helper (`exposedSessions`).
5. **The activity feed says "repaired by reconciliation".** Test: `eventLabels.test.ts` › "reconciled payments".
6. **Reconciliation asks only for unpaid orders from the last 7 days**, through the new `repo.getOrdersByStatus` (memory and Supabase, under the shared contract). Tests: `contract.ts` › "getOrdersByStatus…", and `reconcile.test.ts` › "never the whole order list".

Checks: `npm test` 536 passed, 2 skipped. Type-check, lint and build are clean. CI is green on `4bcebe6`. After the minors migration, the live contract run passed **36/36**, and the impossible-date test that failed before it now passes.

## Owner steps

1. ~~Paste `supabase/migrations/20261212000000_phase6.sql` into the Supabase SQL editor and run it.~~ Done 2026-12-10.
2. ~~Paste `supabase/migrations/20261213000000_phase6_minors.sql` into the Supabase SQL editor and run it.~~ Done 2026-12-10.
3. Nothing new on GitHub: `reconcile.yml` uses the existing `APP_URL` and `CRON_SECRET`.
4. Optional: `GEMINI_LIVE_TEST=1 npm run eval` for Gemini's score.
