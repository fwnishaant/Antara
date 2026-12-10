# Architecture

How Antara is built, flow by flow, and why. Read the [README](../README.md) first for what it does;
this document is for engineers and reviewers who want the how.

## Overview

Antara is one Next.js 14 app. The browser never holds state that matters: prices, orders,
payments, experiment arms and agent decisions are all decided on the server and stored in
Postgres. The same code runs with zero keys (an in-memory store, simulated payments, rules
instead of Gemini) or against real services when keys are present.

```mermaid
flowchart LR
  shopper([Shopper]) --> store[Storefront pages]
  merchant([Merchant]) --> dash[Dashboard pages]
  store --> api[API route handlers]
  dash --> api
  api --> agents[Agents + decision engine]
  agents -->|JSON schema, timeout, retry| gemini[(Gemini API)]
  agents -->|fallback| rules[Rules engine]
  api --> repo[Repo interface]
  repo --> pg[(Supabase Postgres)]
  repo -.zero keys.-> mem[(In-memory store)]
  api <-->|orders, payment links| rzp[(Razorpay test mode)]
  rzp -->|signed webhooks| api
  api -->|server-sent events| dash
  gha[GitHub Actions every 10 min] -->|bearer secret| api
```

### Where things live

| Path | What it holds |
|---|---|
| `src/app/` | Pages (storefront, dashboard, login) and API route handlers under `src/app/api/` |
| `src/server/` | Server-only logic: payments, experiment, abandoned sweep, stream, auth, rate limits, AI decision engine |
| `src/server/repo/` | The `Repo` interface with two implementations: `memory.ts` and `supabase.ts`, held to one shared contract (`contract.ts`) |
| `src/lib/agents/` | The five agents and the chat orchestrator |
| `src/lib/razorpay/` | Razorpay client, signature checks, the payment simulator |
| `supabase/migrations/` | Schema, row level security, and the SQL functions that make multi-step writes atomic |

Every API route goes through `route()` in `src/server/http.ts`: inputs are validated with zod,
errors become `{ error: { code, message } }`, and success is `{ data }`.

## Checkout and payments

The cart lives in the browser, but the server prices it again from the catalog before an order
exists, so a tampered cart cannot change what is charged.

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant R as Razorpay
  participant DB as Postgres
  B->>A: POST /api/payments/create-order (cart, session)
  A->>A: price cart on the server
  A->>R: create order
  A->>DB: create_order (pending)
  B->>R: Razorpay Checkout
  R-->>B: payment id + signature
  B->>A: POST /api/payments/verify
  A->>A: HMAC check (constant time)
  A->>DB: apply_payment_transition(pending → completed)
  R-->>A: webhook payment.captured / payment.failed (signed)
  A->>DB: same transition, deduplicated by webhook event id
```

- **One state machine** in `src/server/payments.ts`: `pending → completed`, `pending → failed → recovered`, `failed → completed` (a retry succeeded). Every transition is idempotent, so the checkout callback and the webhook can both arrive in any order.
- **Atomic writes:** `apply_payment_transition` is one SQL function that updates the order, records the payment, adjusts inventory and customer totals, and writes the events, or does none of it.
- **Webhooks** are verified against the raw body, and each event id is recorded so a replay is a no-op.
- **Failure → recovery:** `payment.failed` asks the Recovery Agent for a payment link (Razorpay Payment Links). Only one recovery runs per order at a time (`claim_recovery_at`).
- **Zero keys:** a built-in simulator signs payments with a per-order secret, so the same verification code path runs.

Where to look: `src/server/payments.ts`, `src/lib/razorpay/index.ts`, `src/app/api/webhooks/razorpay/route.ts`, `supabase/migrations/20261205000000_phase3_schema.sql`.

## AI agents

Five agents, each with one job: Intent (what the shopper wants), Recommendation (which products),
Growth (bundles and cart suggestions), Recovery (failed and abandoned payments) and Analyst
(insights for the merchant). A chat message goes through the orchestrator, which routes it to one
of them.

```mermaid
sequenceDiagram
  participant S as Shopper
  participant O as Orchestrator
  participant D as runDecision
  participant G as Gemini
  participant L as Rules
  S->>O: "headphones under 5k"
  O->>D: classify (schema, deadline 10 s)
  D->>G: generateContent (JSON schema, 8 s timeout)
  alt valid JSON in time
    G-->>D: category + details
  else off, over budget, timeout or invalid
    D->>L: rules answer
  end
  D-->>O: decision + source (llm or rules)
  O->>O: agent picks products from the real catalog
  O-->>S: answer with source badge
```

- **One entry point**, `runDecision` in `src/server/ai/decision.ts`: a timeout per call, one retry on transient errors, output validated with zod against the same schema Gemini is given, and a shared deadline so a chat message answers within about 10 s even if Gemini hangs.
- **Rules are the floor, not a demo trick.** When Gemini is off, over its free-tier budget, slow or returns invalid JSON, the rules answer is used and the decision says `source: 'rules'`. The UI shows a Gemini or Rules badge on every decision.
- **Prompt injection stays contained:** the model can only pick a category and two details. Prices, stock and orders always come from the server.
- **Audit trail:** every call is logged with prompt, output, latency and the reason for any fallback; the dashboard's explain drawer shows it.

Where to look: `src/server/ai/decision.ts`, `src/server/ai/gemini.ts`, `src/lib/agents/orchestrator.ts`, `src/lib/agents/*Agent.ts`.

## A/B holdout

The question the project exists to answer: do the agents actually make the store more money?

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant DB as Postgres
  B->>A: POST /api/experiment/exposure (session id)
  A->>A: arm = hash(experiment id, session id) < holdout %
  A->>DB: EXPERIMENT_EXPOSED event (arm)
  A-->>B: arm
  Note over B,A: holdout: every AI route answers { arm: "holdout" } and does nothing
  B->>A: checkout completes
  A->>DB: ORDER_COMPLETED event (arm, total)
  A->>DB: experiment_totals(): distinct sessions, conversions, revenue, revenue²
  A->>A: lift and 95% intervals
```

- **Assignment without storage:** a session's arm is a pure function of the experiment id and the session id, so every server instance agrees. Experiments started since the fix use an HMAC keyed by a server secret, so nobody can choose session ids to stuff one arm; an experiment that was already running keeps its plain hash so nobody is reshuffled mid-test. Restarting the experiment (a new id) reshuffles everyone.
- **The holdout is enforced on the server.** Holdout sessions get no bundles, intent summaries, cart suggestions, assistant answers or recovery links. The browser hides the assistant until it knows the arm.
- **The maths** (`src/server/experiment.ts`):
  - Conversion lift: difference of two proportions with an unpooled Wald 95% interval.
  - Order-value lift: Welch interval for a difference of means, with the Student t critical value at Welch–Satterthwaite degrees of freedom (z would be about 7% too narrow at 10 orders an arm).
  - Below 100 sessions or 10 conversions per arm the report says "not enough data" instead of calling a result.
  - Revenue per session: revenue over all exposed sessions, with a Welch-style 95% interval. It folds conversion and order value into the one number a merchant pays for.
  - **Always-valid intervals:** the verdict uses a 95% confidence sequence (the normal-mixture boundary of the mixture sequential probability ratio test, Johari et al. 2017), so the merchant can read the page every day and stop the first time it excludes zero. The mixing scale τ is 50% of the metric's pooled mean, which puts the sequence near its narrowest (about 3 standard errors) at a few thousand sessions an arm. A seeded A/A simulation in the tests (400 runs × 20 looks) measured 125 false positives for the fixed interval and 6 for the sequence; power at 10% vs 15% conversion is 192/200. The fixed-sample interval is still returned for reference.
- **Split check** (sample-ratio mismatch): a chi-square test of the observed holdout share against the configured one. Below p < 0.001 the Experiment page says the split is broken and the numbers shouldn't be trusted; under 100 sessions it isn't judged. The threshold is strict because the page is read often. Copy: `src/lib/splitCheck.ts`.
- **Simulated traffic** exists only so the demo has numbers. Every simulated event is marked, excluded by default, kept out of the activity feed and the live stream, and labelled wherever it is shown.

Where to look: `src/server/experiment.ts`, `src/app/api/experiment/`, `supabase/migrations/20261211000000_phase4_minors.sql` (`experiment_totals`).

## Evaluating the router

The chat router (`src/lib/agents/router.ts`) is the one AI decision with a clear right answer, so it
has an eval set: 30 labelled shopper messages in `src/server/ai/eval/router-cases.ts`.

- `npm run eval` scores the rules router and fails if it drops below its measured baseline, 22/30 (73.3%). It was 19/30 until Phase 7 made keywords match whole words only ("hi" used to match inside "something").
- With `GEMINI_LIVE_TEST=1` it also scores Gemini, 4 s between calls to stay inside the free tier, and counts rules fallbacks separately so a timeout is never scored as a Gemini answer.
- **Prompt versions:** every decision records `promptVersion`, a short hash of the task and system prompt (`promptVersion` in `src/server/ai/decision.ts`). Catalog and message are data, not instructions, so they are not in the hash. The explain drawer shows it.

## Payment reconciliation

A safety net for lost webhooks (`src/server/reconcile.ts`). It asks Razorpay about orders our records
say are unpaid, and repairs only those Razorpay says it already captured, through the same idempotent
path the webhook uses.

- **Never moves money and never creates recovery links.** A wrongly repaired order is worse than a missed one.
- **Bounded:** 20 orders a run, oldest first, aged 15 minutes to 7 days; simulated orders are skipped. A Razorpay error counts against one order and never aborts the batch.
- **Trigger:** `.github/workflows/reconcile.yml` calls `/api/cron/reconcile` hourly with the cron secret, and the Orders page has a button (`/api/reconcile`). Without Razorpay keys it does nothing and says so.

## Data retention

The nightly job (`src/app/api/cron/reset/route.ts`) resets the store only in demo mode. With
`DEMO_MODE=false` it calls `repo.purgeOldData` instead, which returns counts per kind:

| Data | Kept for |
|---|---|
| Simulated events | 7 days |
| Other events | 90 days |
| Order, payment, recovery and `EXPERIMENT_EXPOSED` events | Forever (the money and the experiment depend on them) |
| Processed webhook ids | 30 days (Razorpay retries for about a day) |
| Rate-limit windows | 1 day |

Orders, payments and customers are never deleted; AI call logs already keep the newest 500. Where to
look: `RETENTION` and `KEPT_EVENT_TYPES` in `src/server/repo/types.ts`, `purge_old_data` in
`supabase/migrations/20261213000000_phase6_minors.sql` (one pass over events; an event whose date
doesn't parse is skipped, never fatal).

## Abandoned-checkout sweep

A checkout that stays pending longer than `abandonAfterMinutes` (30 by default, 5–1440) is
abandoned. Treatment shoppers get the Recovery Agent's payment link; holdout shoppers get nothing.

- **Trigger:** a GitHub Action calls `/api/cron/abandoned` every 10 minutes with a bearer secret (Vercel Hobby cron only runs daily). The merchant can also run it from the Orders page.
- **Bounded work:** at most 20 orders a run, oldest first; at most 3 attempts per order before it is flagged and left alone; nothing older than 24 hours (no backfill); a shopper who paid a later order is not chased.
- **Safe under overlap:** the same claim as payment recovery, so two runs never create two links.
- Antara creates and shows the link; sending it by email or SMS is on the [roadmap](ROADMAP.md).

Where to look: `src/server/abandoned.ts`, `.github/workflows/abandoned-sweep.yml`.

## Live dashboard

Serverless functions cannot hold a connection open for long, so each stream lives about 50 s and
the browser reconnects.

```mermaid
sequenceDiagram
  participant D as Dashboard tab
  participant S as /api/stream
  participant DB as Postgres
  D->>S: EventSource (Last-Event-ID)
  loop every 2 s for ~50 s
    S->>DB: events with seq > cursor
    S-->>D: event: commerce (id = resume point)
  end
  S-->>D: stream ends
  D->>S: reconnect after 3 s with Last-Event-ID
```

- **Resume point:** the stream sends `id:` lines (including id-only messages when nothing is pushed), so a reconnect continues where it stopped.
- **Late commits:** `seq` is taken at insert but rows appear at commit, so a lower seq can show up after a higher one. The stream remembers a skipped seq for up to 10 s, pushes it if it arrives, and keeps the browser's resume point before it.
- **Cost control:** a hidden tab closes its stream; the "Live" dot only shows "Reconnecting…" if the stream stays down past the planned gap.
- Pushed events update the activity feed at once and revalidate the dashboard's other widgets.

Where to look: `src/server/stream.ts`, `src/lib/api/useLiveUpdates.tsx`, `src/lib/api/liveStatus.ts`.

## Auth and rate limits

- **Supabase Auth** protects `/dashboard` and every mutating API. Roles: `merchant` and a read-only `viewer` (the public "Try the demo" account). A signed-in user without a profile row is a viewer.
- **Fail closed:** if the real database is configured but a login key is missing, nobody gets in.
- **Role check first:** `withRole()` runs before the body is parsed.
- **Rate limits per IP** in a shared Postgres counter (one window across every Vercel instance): AI 10/min, checkout 20/min, demo scenarios 5/min, auth 10/min, experiment exposure 20/min, other public routes 60/min. The Gemini free-tier budget has its own counter.
- **Row level security** is on for every table; the browser keys can call no SQL function. Only the server's secret key touches data.

Where to look: `src/server/auth.ts`, `src/server/rate-limit.ts`, `src/middleware.ts`.

## Decisions and trade-offs

| Decision | Why | Cost |
|---|---|---|
| Server prices every cart | A browser cart is untrusted | One catalog read per quote |
| One idempotent payment state machine | Callback and webhook race; replays happen | More states to reason about |
| Multi-step writes as SQL functions | Atomic without a transaction API in PostgREST | Logic split between TypeScript and SQL |
| Repo interface with two stores and one contract test | Zero-keys demo and real Postgres behave the same | Every repo change is written twice |
| Rules fallback for every AI decision | The app works with no key, a dead key or a slow model | Rules answers are plainer |
| Arms by hash, not stored | Every instance agrees; no assignment table | Restarting an experiment reshuffles everyone |
| HMAC arms only for new experiments | Arms can't be computed from the public id | The experiment running at the change keeps the old hash until restarted |
| Welch t for order value | Small samples per arm | Slightly wider intervals |
| SSE with 50 s streams and reconnect | Fits serverless limits | One reconnect per visible tab every 50 s |
| Sweep from GitHub Actions | Vercel Hobby cron runs only daily | Depends on a second service |
| Recovery links shown, not sent | No email/SMS provider in the free tier | The merchant shares the link |
| Fail closed on half-configured auth | A missing key must not open the dashboard | A misconfigured deploy locks everyone out |
| Always-valid confidence sequence for the verdict (not group-sequential) | The page can be read any time; no planned number of looks to store | Needs about 3 standard errors of evidence instead of 2 |
| Split check at p < 0.001, not judged under 100 sessions | The page is read often; a looser threshold would cry wolf | A small mismatch takes longer to flag |
| Prompt version as a hash of task + system prompt | Can't be forgotten when a prompt is edited | The hash says a prompt changed, not what changed |
| Reconcile only payments Razorpay already captured | Repairing an unpaid order is worse than missing a paid one | A payment stuck in another state still needs a person |
| Retention: 7 / 90 / 30 / 1 days, money and experiment events kept | Free-tier storage without losing what the numbers depend on | Old browsing history is gone after 90 days |

## Testing

- **Unit and route tests** (Vitest, about 470): pricing, payments, the state machine, AI decision and fallback, experiment maths, sweep rules, the stream, rate limits, auth on every route.
- **One repo contract, two stores:** `src/server/repo/contract.ts` runs against the in-memory store on every test run, and against live Supabase Postgres with `SUPABASE_CONTRACT_TEST=1` (31 tests, including concurrency: two transitions for one order, one winner).
- **Docs guard:** `src/docs/presentation.test.ts` keeps the public docs honest (links resolve, no stale branding).
- **CI** (GitHub Actions) installs, type-checks, lints, tests and builds on every push.
