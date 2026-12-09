# Phase 6 — Free hardening: design

Status: scope and order approved by the owner on 2026-12-09; this document awaits approval.
The details below are my calls, listed at the end.

## Intent

Make Antara stronger for AI engineer, forward-deployed and full-stack interviews by taking the
free, code-only items from `docs/ROADMAP.md`. Each item must give the owner a short story that
shows judgement an interviewer looks for:

| Item | The story |
|---|---|
| Experiment checks | "I don't trust my own A/B test blindly." |
| AI quality | "I measure model quality, not just the plumbing." |
| Payment reconciliation | "Webhooks get lost; here is the safety net." |
| Data retention | "Storage and privacy have a policy, and demo tooling can't wipe a real store." |

## Goals

1. **Sample-ratio check.** The experiment report says whether the split between groups matches
   the configured holdout share, and warns loudly when it doesn't.
2. **Revenue per session.** A third lift row on the Experiment page that combines conversion and
   order value, with a 95% interval.
3. **Prompt versioning.** Every AI decision records which version of its instructions produced it;
   the explain drawer shows it.
4. **Eval set.** A fixed set of shopper messages with expected routing answers, scored for the
   rules engine on every test run and for Gemini on request.
5. **Payment reconciliation.** A scheduled job asks Razorpay about orders our records say are
   unpaid and repairs the ones Razorpay says were paid.
6. **Data retention.** A nightly purge with a written policy, and the nightly demo reset only
   runs when demo mode is on.

## Non-goals

- Error tracking (needs a Sentry account) and sequential testing (larger statistics work): later.
- Anything needing a paid service, a new account, or live Razorpay keys.
- UI redesign. New UI is limited to what each item needs, in the existing style.

## Anti-goals

- **No invented quality numbers.** Eval scores come from running the eval; the README quotes only
  what a run printed.
- **Reconciliation never moves money and never creates recovery links.** It only records payments
  Razorpay already took. A wrongly "repaired" order is worse than a missed one.
- **Retention never deletes what the money or the experiment depends on**: orders, payments,
  order/payment events and experiment exposures stay.
- No behaviour change to routing while extracting it for the eval.

## Constraints

- Free tiers only: Vercel Hobby (daily cron), Supabase free, Gemini free tier, Razorpay test mode.
- Both stores (memory and Supabase) keep one shared contract; new repo methods get contract tests.
- New SQL goes in one migration, `supabase/migrations/20261212000000_phase6.sql`, which the owner
  pastes into the Supabase SQL editor (as in Phase 4).
- Tests first for every behaviour; `npm test`, type-check, lint and build stay green; CI on Node 26.

## Approaches considered

**Order of work.** (a) In the order shown to the owner, one item per task; (b) all statistics
first, then all ops. The owner approved (a): experiment, AI, reconciliation, retention.

**Sample-ratio test.** (a) Chi-square goodness of fit against the configured split, alarm at
p < 0.001 (the common industry threshold, strict because it is checked often); (b) a binomial
test; (c) a fixed tolerance like "±2 points". (a) chosen: standard, explainable, and identical
to (b) at these sizes. (c) ignores sample size.

**Prompt version.** (a) A hand-written version string per agent; (b) a short hash of the task
and its system prompt, computed automatically. (b) chosen: it can't be forgotten when a prompt is
edited. The catalog and the message are not part of the hash (they are data, not instructions).

**Eval runner.** (a) A Vitest file that always scores the rules and scores Gemini when
`GEMINI_LIVE_TEST=1` and a key are set; (b) a separate script. (a) chosen: it reuses the existing
live-test switch, runs in CI for free, and `npm run eval` is a thin alias.

**Reconciliation trigger.** (a) A new GitHub Action, hourly; (b) piggyback on the 10-minute
sweep; (c) Vercel cron (daily only). (a) chosen, plus a merchant button, mirroring the sweep.

**Retention mechanism.** (a) One SQL function called from the nightly cron route; (b) Supabase
`pg_cron`. (a) chosen: no extension, same code path in both stores, testable through the repo.

## Design

### 1. Experiment checks (`src/server/experiment.ts`, `src/types/index.ts`, Experiment page)

- **Sample ratio.** `sampleRatio(totals, holdoutPercent)` returns
  `{ expectedHoldoutShare, observedHoldoutShare, chiSquare, pValue, mismatch }`.
  Chi-square with 1 degree of freedom over exposed sessions; `pValue = erfc(sqrt(chi²/2))`;
  `mismatch = pValue < 0.001`. Not judged (mismatch false, p null) below 100 total sessions or
  when the holdout is 0%. Added to `ExperimentReport` as `sampleRatio`.
- **Revenue per session.** Per arm `revenue / sessions`; variance from the same sums with
  `n = sessions` (non-buying sessions are zeros and add nothing to the sums); Welch interval with
  Student t, like order value. Added as `rpsLift` and per-arm `revenuePerSession`. Documented
  approximation: `revenueSq` sums per order, so a session with two orders is treated as two
  sessions' worth of squares; exact when each session orders once.
- **UI.** A third row "Revenue per session" in the Lift card. When `mismatch` is true, a red
  notice above the arms: "Sample ratio mismatch: expected 20% holdout, got 25.1% (p < 0.001).
  The split is broken; don't trust these numbers." When fine, a quiet mono line
  "split check: ok (p = 0.42)".

### 2. AI quality

- **Router extraction** (`src/lib/agents/router.ts`): move the keyword rules and the Gemini router
  call out of `AgentOrchestrator.orchestrate` into `rulesRoute(query)` (pure) and
  `routeMessage(query, catalog, deadlineAt)`. The orchestrator calls `routeMessage`. Existing
  tests must pass unchanged.
- **Prompt version** (`src/server/ai/decision.ts`): `promptVersion(task, systemPrompt)` = first
  8 hex chars of SHA-256 of `task + "\n" + systemPrompt`. Stored on `AiCallLog` and
  `DecisionMeta` as `promptVersion`; shown in `ExplainabilityDrawer` next to the model. Stored in
  the existing JSON documents, so no migration.
- **Eval set** (`src/server/ai/eval/router-cases.ts`, `router.eval.test.ts`): 30 messages
  covering all 11 routable categories (at least 2 each), budgets ("under 5k", "₹2,000"),
  Hinglish, typos and two prompt-injection attempts, each with expected `category` and
  `budgetRupees`. The test always scores `rulesRoute` and fails if accuracy drops below the
  baseline measured when the set is written (stored in the file, never raised without a run).
  With `GEMINI_LIVE_TEST=1` and a key it also scores Gemini through `routeMessage` and prints a
  per-case table plus accuracy, prompt version and latency. `npm run eval` runs it.

### 3. Payment reconciliation (`src/server/reconcile.ts`)

- `RazorpayService.fetchOrderPayments(orderId)` (`GET /v1/orders/:id/payments`) and
  `fetchPaymentLink(id)` (`GET /v1/payment_links/:id`). Only with real (test) keys.
- `reconcilePayments(now)`: candidates, oldest first, at most 20 a run, never simulated orders:
  - `pending` orders older than 15 minutes and younger than 7 days → if Razorpay lists a
    `captured` payment, call `finalizeCapturedPayment` (the same path the webhook takes).
  - `failed` orders with a payment link, younger than 7 days → if the link is `paid`, call
    `handlePaymentLinkPaid`.
  - Everything else is left alone and counted (`authorized`, still pending, link unpaid).
- Returns `{ checked, repaired, untouched, errors, skippedReason? }`; `skippedReason:
  'no_razorpay_keys'` in zero-keys mode. Each repair writes the normal events plus metadata
  `reconciled: true`, so the activity feed can say "repaired by reconciliation".
- Triggers: `GET /api/cron/reconcile` (bearer `CRON_SECRET`), called hourly by
  `.github/workflows/reconcile.yml`; `POST /api/reconcile` for merchants (button on the Orders
  page beside the sweep button), merchant-only like the sweep.

### 4. Data retention

- **Reset guard (bug fix).** `/api/cron/reset` currently wipes all data every night even when
  demo mode is off. It will reset only when demo tools are enabled; otherwise it runs retention.
- **Policy** (SQL `purge_old_data(now)` and the memory equivalent, through `repo.purgeOldData`):
  - simulated events older than 7 days;
  - other events older than 90 days, **except** order/payment events (`CHECKOUT_STARTED`,
    `PAYMENT_*`, `ORDER_COMPLETED`, `AI_RECOVERY_*`) and `EXPERIMENT_EXPOSED` (the experiment's
    denominator);
  - processed webhook ids older than 30 days (Razorpay retries for about a day);
  - rate-limit windows older than 1 day.
  Returns counts per kind. AI call logs already keep the newest 500.
- The nightly route returns `{ reset: true }` in demo mode, `{ purged: {…} }` otherwise.

### Docs

README: the three figures and "Known limits" updated; ARCHITECTURE: sections for the split check,
eval, reconciliation and retention; ROADMAP: the done items marked done with the phase; private
interview guide and resume bullets: new bullets with numbers from real runs only. A Phase 6
report as before.

## Owner steps

1. Paste `20261212000000_phase6.sql` into the Supabase SQL editor.
2. Nothing new for GitHub: `reconcile.yml` uses the existing `APP_URL` and `CRON_SECRET` secrets.
3. Optional: run `npm run eval` with `GEMINI_LIVE_TEST=1` locally to get Gemini's score.

## Calls I made (owner can override)

- p < 0.001 as the mismatch threshold; no judgement under 100 sessions.
- Prompt version = hash of task + system prompt, not a hand-kept string.
- Eval on the chat router only (the one decision with a clear right answer); other agents later.
- Reconciliation repairs only payments Razorpay already captured; never triggers recovery.
- Retention windows: 7 days simulated, 90 days general, 30 days webhook ids, 1 day rate limits.

## Left to the builder

Exact copy and placement inside the existing cards; the 30 eval messages; test file layout.
