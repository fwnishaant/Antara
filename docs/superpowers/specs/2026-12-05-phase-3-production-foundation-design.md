# Phase 3 — Production Foundation (Design)

**Owner:** Nishant · **Written:** 2026-12-05 · **Spec it serves:** `docs/superpowers/plans/2026-12-03-antara-roadmap.md` (Phase 3)
**Starts from:** `main` at `7f1e9e6` (Phase 2 merged and pushed).

## Why

Antara is the owner's portfolio project for internships and placements. A recruiter clicks a deployed link for about 3 minutes, an engineer reads the repo, and the owner defends every decision in interviews. Today all data lives in one server process's memory: on Vercel, a restart or a second server instance loses or splits orders, and the dashboard (with customer names and AI prompts) is open to anyone. Phase 3 makes the deployed app trustworthy: data survives, the merchant area is protected, public routes can't be spammed, and the app is live on Vercel with CI.

## Goals

1. **Persistence:** Supabase Postgres stores everything the in-memory store holds today. A paid order survives restarts and is the same for every server instance.
2. **Zero-keys demo still works:** with no Supabase keys, the app runs on the in-memory store exactly as now. Tests run on the in-memory store, with no network.
3. **Merchant login:** `/dashboard` and the merchant APIs require a login (Supabase Auth).
4. **Recruiter demo:** the login page has a **"Try the demo (read-only)"** button that signs the visitor in as a shared demo viewer, with no password typed. A viewer sees every dashboard page and the explainability drawer but cannot change anything.
5. **Nightly reset:** once a day the database is reset to the clean seed data (Vercel cron), so every recruiter sees a tidy store.
6. **Rate limiting** on public POST routes, working across Vercel instances.
7. **Deployed on Vercel** (Hobby, free) with documented environment setup; **CI** runs type-check, tests, lint and build.

## Non-goals

- Shopper accounts or shopper login. The storefront stays public and anonymous.
- Multiple merchants / multi-tenancy. One store, one merchant (the owner).
- Realtime push (server-sent events) — Phase 4.
- Abandoned-cart cron — Phase 4 (this phase adds only the nightly reset cron).
- Redesigning the UI. Only the login page, a "Demo · read-only" badge, disabled controls for viewers, and a sign-out control are new.

## Anti-goals (would make this a failure even if it "works")

- A paid order that exists on one request and is missing on the next (write not stored before the response, or per-instance caches).
- Read-only enforced only in the UI. The **server** must refuse viewer writes (403).
- The demo viewer's password, the Supabase secret key, or any secret reaching the browser bundle or git.
- The zero-keys demo or the test suite needing network access.
- A webhook half-processed after a crash (event marked processed but order not updated, or the reverse).

## Constraints

- Free tiers only: Supabase Free, Vercel Hobby (one cron run per day), Gemini free tier, Razorpay test mode.
- Next.js 14.2 App Router, TypeScript, zod, vitest. New dependencies allowed this phase: `@supabase/supabase-js` and `@supabase/ssr` (cookie-based auth for Next.js). Nothing else without a recorded reason.
- Supabase project already exists (region Asia-Pacific). Keys are in `.env.local` and verified (HTTP 200, read-only checks on 2026-12-05):
  - `NEXT_PUBLIC_SUPABASE_URL`
  - `NEXT_PUBLIC_SUPABASE_ANON_KEY` (new `sb_publishable_…` format)
  - `SUPABASE_SERVICE_ROLE_KEY` (new `sb_secret_…` format; server only)
- Project settings chosen at creation: **RLS is enabled automatically on new tables**, and **new tables are NOT exposed to the Data API automatically** — migrations must `GRANT` explicitly.
- Money stays integer rupees. Existing `{ data } / { error: { code, message } }` route convention via `route()` / `parseJson()` in `src/server/http.ts`.
- The owner's workflow: plan → owner approves → TDD on a new branch → owner browser test → merge. Every step verified (tests, type-check, lint, build) before claiming done.
- Deadline: all five phases by ~2026-12-17. Phase 3 is planned with checkpoints: storage → login → rate limits → deploy.

## Approaches considered (owner picked 1)

1. **Async repository with two implementations — PICKED.** One async interface in `src/server/repo/`; a memory implementation (zero keys, tests) and a Supabase implementation (keys present). All ~300 `store.x()` calls in 36 files become `await repo.x()`. Multi-step writes become single Postgres functions so they are atomic. Largest change, but every read is current and every write is stored before the response; easy to defend.
2. **Keep the sync store, write through to Supabase in the background.** Fewer files touched, but each Vercel instance keeps stale data and background writes can be lost when the function freezes — the exact problem Phase 3 exists to fix. Rejected.
3. **Option 1 with an ORM (Prisma/Drizzle) over a direct Postgres connection.** Typed queries and mature migrations, but new dependencies and connection pooling on serverless. supabase-js over HTTP suits Vercel and is what reviewers expect with Supabase. Rejected.

## Design

### 1. Data layer

- `src/server/repo/types.ts` — the `Repo` interface: an async version of today's `AntaraStore` public methods (`getProducts`, `getProductById`, `createOrder`, `updateOrder`, `recordPayment`, `logAction`, `updateActionStatus`, `getAnalytics`, `logAiCall`, `getAiLog`, `getSettings`, `updateSettings`, `resetDemoData`, …). Method names and shapes stay as close to today's as possible so the migration is mechanical.
- `src/server/repo/memory.ts` — today's `AntaraStore` logic, made async. Used when Supabase keys are absent and in all unit tests.
- `src/server/repo/supabase.ts` — the same interface over supabase-js with the **secret key**, server-only (`import 'server-only'`).
- `src/server/repo/index.ts` — exports `repo`, choosing Supabase iff `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set. `/api/health` reports which one is in effect (`storage: 'supabase' | 'memory'`).
- **Analytics** (`getAnalytics`, today recalculated in memory) are computed from the database on read (SQL aggregate or a Postgres function), never cached across instances.
- `store.subscribe()` has no callers today; it is dropped.
- **Atomic multi-step writes** are Postgres functions called through `rpc()`:
  - processing a webhook event: insert into `processed_webhook_events` (unique id) + update order/payment, in one transaction; a duplicate event id is a no-op (see §1a for failed payments);
  - creating an order with its items;
  - crediting an agent action with attributed revenue — and this fixes Phase 1 deferred minor #1 (**add** to `attributed_revenue`, not overwrite);
  - the nightly reset (truncate + reseed).
- **Contract tests:** one shared test suite runs against the memory repo in CI. The same suite can run against Supabase when `SUPABASE_CONTRACT_TEST=1` (opt-in, like the Gemini live test), so both implementations are proven to behave the same.

### 1a. Failed-payment webhook: two steps (builder check Q2 — Claude's call, owner informed)

`handlePaymentFailed` (`src/server/payments.ts`) calls Gemini and creates a Razorpay payment link; external calls cannot sit inside a Postgres transaction. So:

1. **Atomic step (one Postgres function):** record the event id in `processed_webhook_events`, mark the order failed, record the failed payment. A duplicate event id changes nothing — this also fixes Phase 1 deferred #2 (duplicate failed-payment row on retry).
2. **Recovery step (retry-safe):** claim the order with a conditional update (e.g. `recovery_status = 'pending'` only where it is `NULL`). Only the claimer creates the payment link and runs the Recovery Agent, then stores `recovery` + `recoveryActionId` and sets the status to `'done'`. A claim older than a few minutes still `'pending'` (crashed mid-way) may be re-claimed by the next webhook retry or by the nightly job. This replaces the per-process `recoveriesInFlight` Map, which does nothing across Vercel instances.

Result: no failed order without a payment, never two payable links for one order, and a crash between steps is recovered by a retry. The webhook still answers within about 3.5 s (Phase 2 review focus 4).

### 2. Schema and migrations

- Plain SQL files in `supabase/migrations/` (timestamped), committed. Applied to the project by the owner with the Supabase CLI (`npx supabase db push`, needs the database password) or by pasting into the dashboard SQL editor; the plan documents both, step by step.
- Tables mirror today's types: `products`, `customers`, `orders` (+ items as JSONB or an `order_items` table — builder's call), `payments`, `agent_actions` (with the `decision` meta), `events`, `campaigns`, `opportunities`, `segments`, `settings` (single row), `ai_call_logs`, `processed_webhook_events`, `rate_limits`, `profiles` (user id → role).
- Money columns are `integer` rupees. Ids keep today's text formats so seeds and URLs don't change.
- **Security:** RLS on every table. The server uses the secret key (bypasses RLS) for all data access. The browser never queries tables directly; the publishable key is used only for Supabase Auth. Grants are explicit in migrations (only what the server role needs).
- **Seed:** `supabase/seed.sql` (or a script generated from today's `src/lib/db` seed constants, so there is one source of seed data) — used by the first setup and by the nightly reset.
- `ai_call_logs` keeps the newest ~500 rows (trimmed on insert or by the nightly reset), replacing the in-memory 200-entry ring buffer.

### 3. Login, roles and the demo button

- Supabase Auth, email + password. `@supabase/ssr` keeps the session in cookies.
- `profiles` table: `user_id`, `role` ∈ `merchant | viewer`.
- **Merchant:** the owner's account, created once by the owner in the Supabase dashboard (Authentication → Add user) and given `role = merchant` by a documented SQL line. The owner chooses the email and password.
- **Demo viewer:** a fixed account `demo-viewer@…` with `role = viewer`, created once by a documented setup step (the owner runs it; the builder chooses script vs dashboard + SQL). Its password lives only in server env (`DEMO_VIEWER_PASSWORD`). **"Try the demo"** posts to a server route that signs in as the viewer on the server and sets the session cookie. The password never reaches the browser.
- **Pages:** `middleware.ts` redirects unauthenticated visitors from `/dashboard/*` to `/login`. Storefront, cart, checkout, order-success and `/demo` stay public.
- **API authorization (server-side, the real gate):** one helper, e.g. `requireRole('viewer' | 'merchant')`, used inside routes:
  - **Viewer or merchant (read):** `GET /api/agents`, `/api/agents/activity`, `/api/analytics/overview`, `/api/analytics/insights`, `/api/campaigns`, `/api/customers`, `/api/opportunities`, `/api/orders` (list), `/api/payments` (list), `/api/ai/logs/[id]`, `GET /api/settings` (only dashboard pages read it). (This also closes the Phase 2 finding that AI logs with customer names were public.)
  - **Merchant only (write):** `POST/DELETE /api/products`, `PATCH /api/settings`, `PATCH /api/campaigns/[id]`, `POST /api/ai/recovery`, `POST /api/demo/reset`. A viewer gets **403** `{ error: { code: 'READ_ONLY_DEMO', … } }`.
  - **Public (unchanged, rate limited):** `GET /api/products`, `GET /api/products/[id]`, `POST /api/cart/quote`, `/api/events`, `/api/bundles`, `/api/ai/chat`, `/api/ai/recommend`, `/api/ai/analyze-intent`, `/api/ai/growth-action`, `/api/payments/create-order`, `/api/payments/verify`, `/api/payments/simulate` (demo tools, see below), `GET /api/orders/[id]` (order-success page; unchanged), `GET /api/health`.
  - **Demo scenarios stay public (owner decision, builder check Q1 → A):** `POST /api/demo/run` (used by the public `/demo` page and `DemoBanner` on store pages) stays open to anyone, in its own strict rate-limit group (e.g. 5 runs/min/IP). Its orders and actions pile up in the shared database until the nightly reset. Only the **reset** is merchant-only; the reset button in `DemoBanner` / `/demo` is shown only to a signed-in merchant.
- **Demo tools vs Razorpay keys (owner decision, builder check Q2 → A):** the deployed site runs with **Razorpay test keys** (`rzp_test_…`) so recruiters see the real Razorpay checkout. `assertSimulatorAvailable()` (`src/server/demo.ts`) changes from "blocked whenever real Razorpay keys exist" to **"blocked only for real-money keys (`rzp_live_…`)"** (and still requires `DEMO_MODE` not `false`). So with test keys, the simulator, demo scenarios and manual reset keep working. Every order the simulator creates is stored with `simulated: true`, and the dashboard shows a **"Simulated"** tag on such orders and payments, so they are never confused with real Razorpay test payments. `.env.example` and the README are updated to state the new rule.
  - **Webhook** `POST /api/webhooks/razorpay`: unchanged (signature-verified), **not** rate limited (Razorpay retries must not be dropped).
- **UI for viewers:** a "Demo · read-only" badge in the dashboard header; write controls (Settings AI switch, product add/delete, campaign status, demo reset/run) are disabled with a tooltip. A sign-out control for everyone.
- Login page sketch:

```
/login
┌───────────────────────────────┐
│  Merchant sign in             │
│  [email] [password] [Sign in] │
│  ───────── or ─────────       │
│  [ Try the demo (read-only) ] │
└───────────────────────────────┘
```

### 4. Rate limiting and the Gemini budget

- `rate_limits` table + a Postgres function `take_token(key, limit, window_seconds) → boolean` (fixed window, atomic). Works across instances; no new service or key.
- Key = route group + client IP (from `x-forwarded-for` on Vercel). Starting limits (builder may tune, must document): AI routes 10/min/IP, checkout routes 20/min/IP, other public POSTs 60/min/IP. Over the limit → **429** `{ error: { code: 'RATE_LIMITED' } }` with `Retry-After`.
- Memory repo implements the same function in memory (tests, zero keys).
- The Gemini per-minute budget (`takeBudget()`, today per process) uses the same mechanism with a global key, so the free quota is shared correctly across instances.

### 5. Nightly reset

- `vercel.json` cron, once a day (e.g. 03:00 IST = 21:30 UTC), calls `POST /api/cron/reset`.
- The route requires `Authorization: Bearer ${CRON_SECRET}` (Vercel sends it); anything else → 401.
- It runs the reset function: clears orders, payments, actions, events, AI logs, processed webhook events, rate limits; restores seed products, customers, campaigns, opportunities, segments and settings. **It never touches auth users or `profiles`.**
- Manual reset from the dashboard (`/api/demo/reset`) stays, merchant only.

### 6. Deploy and CI

- Vercel project linked to the GitHub repo (owner signs in to Vercel with GitHub). Env vars set in Vercel: Supabase URL + publishable + secret keys, `DEMO_VIEWER_PASSWORD`, `CRON_SECRET`, `GEMINI_API_KEY`, `AI_MODE`, `NEXT_PUBLIC_APP_URL`, Razorpay **test** keys + webhook secret (planned for the deployed site; the app still works without them, on the simulator). The Razorpay webhook URL is `<vercel url>/api/webhooks/razorpay`.
- `README` / `docs/DEPLOY.md`: step-by-step setup (Supabase migrations + seed, creating the merchant user, Vercel env, Razorpay webhook URL).
- CI (`.github/workflows/ci.yml`) already runs type-check, tests, lint and build; keep it, make sure the build works with no Supabase env (memory repo), and drop the stale `NEXT_PUBLIC_RAZORPAY_KEY_ID` env line if nothing reads it.
- `.env.example`: fix the "persistence arrives in Phase 2" comment, add the new variables with explanations.

### 7. Phase 1 / Phase 2 deferred items this phase touches

Fix test-first where the code is being rewritten anyway: Phase 1 #1 (attributed revenue overwrite), #2 (duplicate failed-payment row on webhook retry — the atomic webhook function), #4 (actions growing without cap — reset + trimming), #6 (`/api/health` `ai` field shows the env var, not the effective mode); Phase 2 deferred #4 (analyst in-flight de-dup) and #5 (budget counts per request, shared across instances) where the budget moves to the database. Others stay deferred.

## Checkpoints (each ends green: tests, type-check, lint, build)

1. **Storage:** repo interface + memory repo + all callers async (app behaves exactly as today, zero keys).
2. **Supabase:** migrations, seed, Supabase repo, contract tests, health reports storage.
3. **Login:** Supabase Auth, profiles, middleware, role checks on APIs, demo button, viewer UI.
4. **Limits and reset:** rate limits, shared Gemini budget, nightly reset cron.
5. **Deploy:** Vercel, docs, CI; owner browser test on the deployed URL.

## Owner acceptance (browser, on the deployed URL)

1. Buy something in the store with the real Razorpay test checkout (test card), open the dashboard: the order is there, without a "Simulated" tag; redeploy the app: it is still there.
2. `/dashboard` while signed out → redirected to `/login`.
3. "Try the demo" → full dashboard with the read-only badge; the AI switch and other write controls are disabled; a crafted request to a write API returns 403.
3b. Signed out, run a Growth or Recovery scenario from `/demo`: it works, and its orders appear on the dashboard tagged "Simulated"; the reset button is not shown.
4. Sign in as the merchant → everything works, including the AI switch.
5. Hammer the chat (e.g. 15 quick messages) → later ones get a friendly "slow down" answer, the app stays up.
6. Next morning (or manual cron trigger): data back to the clean seed, merchant and demo logins still work.

## Left to the builder

- Exact table/column layout (e.g. `order_items` table vs JSONB), indexes, and SQL function names.
- Whether seed SQL is hand-written or generated from the TypeScript seed constants (one source of truth preferred).
- Exact rate-limit numbers within the stated spirit, and the cron time.
- How the `Repo` interface is split into files, and the order of converting callers within checkpoint 1.
- Test layout, as long as the unit suite needs no network and the Supabase contract suite is opt-in.
