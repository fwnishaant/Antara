# Phase 4 — Differentiators: report

Branch `phase-4-differentiators` (from `main` bb2e388). Plan:
`docs/superpowers/plans/2026-12-09-phase-4-differentiators.md`. Spec:
`docs/superpowers/specs/2026-12-09-phase-4-differentiators-design.md`.

## What shipped

| # | Feature | Where |
|---|---|---|
| 1 | Holdout experiment: deterministic arm per session (FNV-1a, default 20% holdout), server-enforced on the 4 AI routes, recovery after payment failure, and the abandoned sweep | `src/server/experiment.ts`, AI routes, `src/server/payments.ts` |
| 2 | Experiment report: conversion lift (Wald 95% CI) and AOV lift (Welch), "not enough data" under 100 sessions / 10 conversions per arm, restart with a new holdout %, labelled simulated traffic excluded by default | `/dashboard/experiment`, `/api/experiment*`, `experiment_totals` SQL |
| 3 | Abandoned checkout sweep: pending > `abandonAfterMinutes` (30, settable 5–1440), ≤ 20 per run, ≤ 3 attempts per order, ≤ 24 h old, skips customers who paid a later order; GitHub Action every 10 min plus an Orders-page button | `src/server/abandoned.ts`, `/api/cron/abandoned`, `.github/workflows/abandoned-sweep.yml` |
| 4 | Live dashboard: SSE `/api/stream` (2 s poll, 15 s heartbeat, ~50 s life, Last-Event-ID resume), Live dot, activity feed push, 60 s fallback polling while live, closed in hidden tabs | `src/server/stream.ts`, `src/lib/api/useLiveUpdates.tsx` |
| 5 | Phase 3 minors #1, #3–#9 closed (claim time + compare-and-release, AI log failure tolerated, `- 'id'` guard, volatile `iso_now`, default-privilege revoke, health cache + rate limit, failed-payment method) | Task 6 commit |

Verification on the branch: `npm test` 401 passed / 1 skipped, `tsc`, `lint` and `build` clean.

## Owner steps before acceptance

1. Supabase SQL editor: run `supabase/migrations/20261210000000_phase4.sql` (safe to re-run).
2. GitHub repo → Actions secrets: `APP_URL` (deployed URL, no trailing slash) and `CRON_SECRET`
   (same as Vercel). Then *Actions → Abandoned checkout sweep → Run workflow* once.
3. Merge to `main` (Vercel deploys production from `main`).

## Live acceptance — passed 2026-12-09

Owner steps 1–3 done (migration applied, `APP_URL` + `CRON_SECRET` set, sweep workflow green,
merged to `main`). All 5 checks passed on https://antara-nu-coral.vercel.app:
1. ✅ Experiment page loads.
2. ✅ "Simulate 200 shoppers" changes the numbers only with the toggle on.
3. ✅ A pending test checkout older than 30 min gets a link after the next workflow run.
4. ✅ Dashboard activity updates within ~3 s of a shop action — after the fix below.
5. ✅ A holdout session (holdout 50%, fresh incognito sessions) sees no AI blocks.

Live Supabase contract tests
(`SUPABASE_CONTRACT_TEST=1 npx vitest run src/server/repo/supabase.contract.test.ts`): 29/29 pass,
so the Phase 4 SQL is now checked on Postgres.

**Fix found by check 4 (`c73d6e6`):** the activity page fetched and merged live customer events but
never rendered them, so live updates were invisible. It now has a Customer Events list, with
readable labels from `src/lib/eventLabels.ts`.

## Final review

A fresh reviewer read the whole branch: "merge after fixes". Fixed in one pass, each with a test
seen failing first, except where noted:
- **Critical:** a holdout shopper using "Simulate Payment Failure" crashed the checkout page. The
  page now shows "Payment failed. Your cart is saved — please try again." (client fix; a route test
  pins `recovery: null`).
- **Important:** stale duplicate pending order chased after the customer paid a later one; permanent
  link failures retried forever and blocking the batch; a quiet stream reconnecting at "now" and
  skipping events; SSE running in hidden tabs (client-only fix); a payment failure on an already-swept
  order not recorded; NaN conversion rate after a restart (re-graded from Minor); first sweep
  backfilling every old pending order (re-graded from Minor).

## Rulings made during the build

- Settings defaults merged in one place, `withSettingsDefaults()`. Cost: none.
- Memory repo event seq never resets, so a stream cursor survives a demo reset. Cost: none.
- Holdout guard is one shared `isHoldout()` / `HOLDOUT_ANSWER`. Cost: none.
- ~~A replayed failure on a holdout order is a no-op~~: superseded by the review fix. Every failure is now recorded.
- The demo scenario has no session, so it is always treatment. Cost: a holdout demo is impossible.
- The AI assistant shows until the arm is known (the server refuses AI meanwhile). Cost: a holdout shopper may see an empty bubble on a fresh tab. The reviewer disagreed; this is kept as a deferred minor.
- The simulated-traffic route needs demo mode and no `rzp_live_` keys. Cost: none.
- Exposure is re-sent at most every 10 minutes per tab, so open tabs pick up a restart. Cost: a few extra events.
- Exposure fires on `/shop`, `/cart` and `/checkout` only. Cost: a shopper who sees only `/` is not counted.
- Simulate and Restart buttons show for merchants even where the server will refuse them. Cost: a visible button that refuses.
- `abandonedAt` is set only after the link exists; failures retry, now capped at 3. Cost: none.
- The sweep skips orders already marked `recoverySkipped`. `CART_ABANDONED` without a session uses `sess_<orderId>`. Cost: none.
- `repo.latestEventSeq()` was added for "start at now". Cost: none.
- The stream skips exposure events but still sends the cursor (id-only message). Cost: none.
- Stream timings are 50 s life, 2 s poll, 15 s heartbeat. Cost: one reconnect per 50 s per visible tab.
- A failed stream poll is retried rather than closing the stream. Cost: a dead DB keeps a stream open for up to 50 s.
- Only `/dashboard/activity` merges pushed events; `/dashboard` refreshes through SWR. Cost: none.
- The session bar renders with login off (Live dot only). Cost: a thin bar on the local zero-keys demo.
- `claimRecovery` returns the claim time. The SQL is a new `claim_recovery_at` function, so the deployed Phase 3 code keeps working during rollout. Cost: the old `claim_recovery` stays in the schema unused.
- Health caches only the store figures for 10 s, and a failed read is not cached. Cost: none.
- `apply_payment_transition` is redefined in full in the Phase 4 migration. Cost: its body now exists in two migrations; the later one wins.
- The report is written after the review. Live acceptance ran after the owner steps and passed on 2026-12-09. Cost: none.

## Deferred minors

All 11 fixed after acceptance (2026-12-09), each with a test seen failing first except #7 (browser
`confirm`) and the assistant wiring in #9 (its lookup helper is tested).

1. ✅ Fixed. The Live dot flashed "Reconnecting…" for about 3 s every 50 s. It now stays "Live" through the planned stream recycle and shows "Reconnecting…" only after 6 s down (`src/lib/api/liveStatus.ts`), so polling no longer speeds up in the gap.
2. ✅ Fixed (needs migration `20261211000000_phase4_minors.sql`). `experiment_totals` no longer casts with `::boolean` / `::numeric`: only JSON `true` counts as simulated and a non-number `total` counts as 0, matching the memory store. A partial index on `metadata.experimentId` stops each report load scanning the events table.
3. ✅ Fixed. Arms of experiments started from now on (restart or demo reset) use an HMAC keyed by a server secret (`EXPERIMENT_SECRET`, else `CRON_SECRET`, else the Supabase service key), so they can't be computed from the public id. The running experiment keeps its plain hash (`keyed` unset) so nobody is reshuffled mid-test. Exposure and arm lookups have their own limit: 20/min per IP.
4. ✅ Fixed. Both sweep routes set `maxDuration = 60`.
5. ✅ Fixed. Simulated shoppers are left out of `getEvents` (both stores) and the live stream, so they never reach the Activity feed. They still count in the experiment report when "Include simulated traffic" is on.
6. ✅ Fixed. The AOV interval uses Student t with Welch–Satterthwaite df (`tCritical95`, `welchDf`). Conversion still uses z (large samples).
7. ✅ Fixed. "Restart experiment" asks for confirmation.
8. ✅ Fixed. The Orders page says links were "created" and the badge reads "Recovery link ready".
9. ✅ Fixed. The AI bubble stays hidden until the tab's arm is known: from the exposure call, or from the new `POST /api/experiment/arm`, which answers without recording an exposure. If the lookup fails it shows (the server still refuses AI to holdout).
10. ✅ Fixed. The stream remembers a seq it skipped, pushes the event when it commits late, and keeps the browser's resume point before it. It gives up after 10 s (a rolled-back insert) or on holes over 50.
11. ✅ Fixed (Phase 3 #2). Unlimited lists page with `.range()` in steps of 1000 until a short page, skipping a row already seen if an insert shifts the pages.

Owner steps for these: run `supabase/migrations/20261211000000_phase4_minors.sql` in the Supabase SQL
editor, then `SUPABASE_CONTRACT_TEST=1 npx vitest run src/server/repo/supabase.contract.test.ts`
(two new contract tests cover #2 and #5 on Postgres). Optional: set `EXPERIMENT_SECRET` on Vercel;
without it the keyed hash uses `CRON_SECRET`.
