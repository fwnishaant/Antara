# Phase 4 — Differentiators (Design)

**Written:** 2026-12-09 · **Roadmap:** `docs/superpowers/plans/2026-12-03-antara-roadmap.md` (Phase 4)
**Decision owner:** the owner opted out of design questions ("you decide"). Every choice below is the builder's call, made against the roadmap rule: *honest and explainable beats impressive and fake.*

## Intent

Give a recruiter and an interviewer three things that a store with AI bolted on does not have:
1. **Measured** AI impact (a holdout experiment) instead of assumed attribution.
2. **Abandoned-checkout recovery** that runs on its own.
3. A dashboard that updates **live**.

Also close the cheap deferred minors from Phase 3.

## Goals

- **G1 — Holdout experiment.**
  - A configurable share of shopper sessions (default **20%**) never sees AI.
  - The dashboard reports conversion rate and AOV per arm, the lift, and a **95% confidence interval**.
  - It says plainly when there is not enough data yet.
- **G2 — Abandoned checkout.**
  - Pending orders idle longer than **N minutes** (default **30**) are flagged.
  - For treatment sessions, the Recovery Agent sends them a payment link.
  - It runs every 10 minutes without anyone clicking anything, and also on a merchant button.
- **G3 — Live dashboard.** New activity and KPIs appear within ~3 s without the 4 s polling everywhere.
- **G4 — Phase 3 minors** (report items 1, 3–9).

## Non-goals

- Server-side cart persistence. Carts stay in the browser, so "abandoned cart" means **abandoned checkout**: the shopper gave contact details and tapped Pay but never paid. This is stated in the UI copy and the README.
- Sending emails or SMS. The recovery link is shown in the dashboard, and Razorpay test mode does not deliver notifications.
- Multi-experiment management, Bayesian stats, sequential testing.
- Supabase Realtime. It would need RLS read policies and would not work in zero-key demo mode.

## Anti-goals (failure even if it "works")

- Showing a lift number with no interval, or a "significant" badge on a handful of sessions.
- Synthetic traffic mixed into the real numbers without a label. Synthetic data is **excluded by default** and always marked.
- The holdout enforced only in the browser. The server must refuse AI for holdout sessions.
- An abandoned-checkout link that could charge a shopper twice.

## Constraints (from the roadmap)

- Free tiers only: Vercel Hobby (cron **once per day max**; runtime logs 1 h), Supabase free, Razorpay test mode, Gemini free.
- Zero-key demo mode must keep working.
- Secrets only in env and GitHub secrets.
- Keep the visual design. New UI only where a flow needs it.

## Approaches considered

**Abandoned-checkout trigger.**
- (a) Vercel cron: daily only on Hobby, which is useless for "idle 30 min".
- (b) Supabase `pg_cron` + `pg_net` calling the app: works, but the schedule lives in the DB and is hard to see in review.
- **(c) GitHub Actions `schedule` every 10 min** calling a secret-protected route: free, visible in the repo, and the same route the merchant button uses.
- **Picked (c).** GitHub can delay scheduled runs by several minutes, which is fine for a 30-minute threshold.

**Live dashboard.**
- (a) Keep polling.
- (b) Supabase Realtime: needs RLS policies plus client keys, and has no demo-mode path.
- **(c) A Server-Sent Events route** that reads new events from the repo by cursor and pushes them, closing after ~50 s, with `EventSource` reconnecting by `Last-Event-ID`.
- **Picked (c):** it works in memory and Supabase modes and fits Hobby's function duration. Polling stays as a slow (60 s) fallback.

**Experiment data source.**
- (a) Count from orders.
- **(b) Count from events:** one `EXPERIMENT_EXPOSED` per session (with arm) plus conversions from `ORDER_COMPLETED` events that carry the session's arm.
- **Picked (b)** so real and synthetic traffic go through one code path and one SQL aggregate.

**Low traffic.**
- The live demo has very few shoppers.
- A merchant-only **"Simulate shoppers"** demo tool writes synthetic exposure/conversion events flagged `simulated: true`.
- The dashboard excludes them by default and has a visible "Include simulated traffic" toggle that labels the numbers.

## Design

**Assignment.**
- `arm = hash(experimentId + ':' + sessionId) mod 100 < holdoutPercent ? 'holdout' : 'treatment'`, using FNV-1a 32-bit.
- It is deterministic, so no table is needed and any server gives the same answer.
- Settings hold `experiment: { id, holdoutPercent, startedAt }`.
- Restarting the experiment issues a new id, which reshuffles the sessions and starts fresh numbers.

**What holdout turns off (server-enforced):**
- product-page intent summary (`/api/ai/analyze-intent`)
- bundle offer (`/api/bundles`)
- cart growth action (`/api/ai/growth-action`)
- shopping assistant chat (`/api/ai/chat`)
- the Recovery Agent link after a failed payment or an abandoned checkout

Each AI route answers `200 { data: { arm: 'holdout' } }` for a holdout session and the UI renders nothing. Requests without a `sessionId` are treated as treatment, for backward compatibility with dashboard tools.

**Orders and events.**
- Checkout sends the shopper's `sessionId`.
- The order stores `sessionId`, `experimentId` and `arm`.
- Server events for that order use the real `sessionId`, not a random one.
- `ORDER_COMPLETED.metadata` gains `experimentId`, `arm` and `total`.

**Stats** (per arm, for the current experiment):
- sessions = distinct exposed sessions
- converted = distinct sessions with a completed order
- revenue, plus sum of squares for AOV variance

From these:
- conversion lift (treatment − holdout) with a 95% CI using the unpooled Wald interval
- AOV lift with a Welch 95% CI
- relative lift

The state is **"Not enough data"** while either arm has < 100 sessions or < 10 conversions; counts are still shown. "Significant" means the CI excludes 0.

**Abandoned checkout.**
- `sweepAbandonedCheckouts()` picks orders with `status = 'pending'`, no `abandonedAt`, no recovery, created more than `abandonAfterMinutes` ago. It handles at most 20 per run, oldest first.
- Each gets `abandonedAt` and a `CART_ABANDONED` event.
- **Treatment:** the shared recovery-link code makes a payment link (the same claim/cancel safety as Phase 3, plus `AI_RECOVERY_TRIGGERED`).
- **Holdout:** `recoverySkipped: 'holdout'` and no link.
- If the shopper later pays the original Razorpay order, the existing capture path cancels the link.
- Triggers:
  - `GET /api/cron/abandoned` with the `CRON_SECRET` bearer
  - `.github/workflows/abandoned-sweep.yml` every 10 min, using repo secrets `APP_URL` and `CRON_SECRET`
  - a merchant button on the Orders page

**Live.**
- `GET /api/stream` (viewer+) sends `retry: 3000`, then polls `repo.getEventsAfter(cursor, 50)` every 2 s, emitting `id: <seq>` + `data: <event JSON>`.
- It sends a heartbeat comment every 15 s and ends after 50 s. `maxDuration = 60`.
- The dashboard layout opens one `EventSource`. Each event triggers SWR revalidation of every `/api/` key (debounced 500 ms) and is prepended to the activity feed.
- With the stream connected, `useApi`'s default refresh becomes 60 s. It falls back to 4 s while the stream is down.

## Owner steps this phase needs

1. Apply the new migration `supabase/migrations/20261210000000_phase4.sql` in the Supabase SQL editor.
2. Add GitHub repo secrets: `APP_URL` = `https://antara-nu-coral.vercel.app`, and `CRON_SECRET` = the same value as on Vercel.

No new API keys.

## Left to the builder

Visual layout of the Experiment page within the existing dashboard style, copy wording, and the exact synthetic conversion rates. Defaults: treatment 4.5% / holdout 3.5%, 200 sessions per click, AOV ~₹2,400 ± 800. Each must be labelled "simulated".
