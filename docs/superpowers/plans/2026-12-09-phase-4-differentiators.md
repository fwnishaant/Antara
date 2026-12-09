# Phase 4 — Differentiators Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a server-enforced A/B holdout with measured lift and 95% CIs, an automatic abandoned-checkout sweep, and a live (SSE) dashboard, and close the Phase 3 deferred minors.

**Architecture:**
- Arm assignment is a deterministic hash of `experimentId:sessionId`. AI routes and the recovery path consult it server-side.
- Experiment stats aggregate `EXPERIMENT_EXPOSED` and `ORDER_COMPLETED` events (a SQL function in Supabase, JS in memory).
- A shared `createRecoveryLink` is used by both failed payments and the new abandoned-checkout sweep. The sweep is triggered by a secret-protected cron route that a GitHub Action calls every 10 minutes.
- `/api/stream` is an SSE route reading events by `seq` cursor. The dashboard layout revalidates SWR keys on each pushed event.

**Tech Stack:** Next.js 14 App Router, TypeScript, SWR, zod, Vitest, Supabase Postgres (jsonb doc tables + SQL functions), Razorpay test mode, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-09-phase-4-differentiators-design.md`

## Global Constraints

- Free tiers only. Vercel Hobby cron runs at most once per day, so the sweep's schedule lives in GitHub Actions.
- Zero-key demo mode (MemoryRepo, simulator) must keep working. Every new repo method goes into `Repo`, `MemoryRepo`, `SupabaseRepo` and `src/server/repo/contract.ts`.
- Defaults: `holdoutPercent = 20`, `abandonAfterMinutes = 30`, experiment id `exp_1`, sweep batch 20, stream poll 2000 ms, stream life 50 s, heartbeat 15 s, `retry: 3000`, `maxDuration = 60`.
- "Not enough data" while either arm has < 100 sessions or < 10 conversions. Significance = 95% CI excludes 0.
- Synthetic traffic is `metadata.simulated === true`, excluded from stats unless `includeSimulated=true`, and labelled "simulated" wherever shown.
- Holdout is enforced on the server. AI routes answer `200 { data: { arm: 'holdout' } }`. A missing `sessionId` means treatment.
- Response convention stays `{ data } / { error }`. Role guards use `withRole(min, handler)` inside `route()`.
- No new npm dependencies. Keep the existing visual style (Tailwind + lucide icons, dashboard cards as in `src/app/dashboard/payments/page.tsx`).
- Run `npm test`, `npx tsc --noEmit`, `npm run lint` and `npm run build` before each commit that touches app code.

## Review Focus

1. **A holdout shopper whose payment fails:** the checkout page must stop waiting and show a plain "try again" message, not spin forever waiting for a recovery link. Test in Task 2 ("holdout failure marks recoverySkipped and creates no link") and Task 2 Step 9 (UI).
2. **An abandoned order the shopper pays while the sweep is creating its link:** the link must be cancelled, never left payable. Test in Task 4 ("a capture landing during the sweep leaves no payable link").
3. **The stream reconnects with `Last-Event-ID`:** it must resume after that seq, with no duplicates or gaps. Test in Task 5 ("resumes after Last-Event-ID").
4. **The experiment restarts mid-traffic:** old-experiment exposures and conversions must not count toward the new experiment. Test in Task 1 ("totals only count the given experiment").
5. **Settings documents saved before Phase 4 lack the new fields:** `getSettings()` must fill defaults, not return `undefined`. Test in Task 1 contract ("getSettings fills defaults for missing new fields").

---

### Task 1: Experiment core — types, assignment, stats, repo support, migration

**Files:**
- Modify: `src/types/index.ts` (EventType, CommerceEvent, Order, SystemSettings, new types)
- Modify: `src/lib/db/data.ts` (`initialSettings()`)
- Create: `src/server/experiment.ts`, `src/server/experiment.test.ts`
- Modify: `src/server/repo/types.ts`, `memory.ts`, `supabase.ts`, `contract.ts`
- Create: `supabase/migrations/20261210000000_phase4.sql`
- Modify: `src/server/repo/migration.test.ts` (if it lists migration files/functions)

**Interfaces — Produces:**
```ts
// src/types/index.ts
export type Arm = 'treatment' | 'holdout';
export interface ExperimentConfig { id: string; holdoutPercent: number; startedAt: string }
// SystemSettings gains: experiment: ExperimentConfig; abandonAfterMinutes: number
// EventType gains: 'EXPERIMENT_EXPOSED'
// CommerceEvent gains: seq?: number
// Order gains: sessionId?: string; experimentId?: string; arm?: Arm;
//              abandonedAt?: string; recoverySkipped?: 'holdout'
export interface ArmTotals { sessions: number; converted: number; orders: number; revenue: number; revenueSq: number }
export interface ExperimentTotals { treatment: ArmTotals; holdout: ArmTotals }
export interface LiftEstimate { diff: number; relative: number | null; ciLow: number; ciHigh: number; significant: boolean }
export interface ExperimentReport {
  experiment: ExperimentConfig; includeSimulated: boolean; enoughData: boolean;
  arms: Record<Arm, ArmTotals & { conversionRate: number; aov: number }>;
  conversionLift: LiftEstimate; aovLift: LiftEstimate;
}

// src/server/experiment.ts
export function fnv1a(input: string): number;                               // 32-bit unsigned
export function armFor(sessionId: string | undefined, exp: ExperimentConfig): Arm;
export async function currentArm(sessionId: string | undefined): Promise<{ arm: Arm; experimentId: string }>;
export function buildReport(totals: ExperimentTotals, exp: ExperimentConfig, includeSimulated: boolean): ExperimentReport;
export const MIN_SESSIONS = 100; export const MIN_CONVERSIONS = 10;

// Repo additions (src/server/repo/types.ts)
recordEvents(events: NewEvent[]): Promise<void>;                             // one insert
experimentTotals(experimentId: string, includeSimulated: boolean): Promise<ExperimentTotals>;
getEventsAfter(cursor: number, limit: number): Promise<CommerceEvent[]>;     // seq ascending, each with seq
```

- [ ] **Step 1: Write failing unit tests** in `src/server/experiment.test.ts`:
  - `fnv1a('a') === 0xe40c292c` and `fnv1a('') === 0x811c9dc5`.
  - `armFor` is stable: the same inputs give the same arm 100 times.
  - `armFor(undefined, exp) === 'treatment'`.
  - `holdoutPercent: 0` gives all 1000 generated sessions treatment; `100` gives all holdout.
  - With `holdoutPercent: 20`, 10,000 sessions `sess_${i}` give a holdout share between 0.18 and 0.22.
  - Changing `exp.id` changes the arm of at least 10% of 1000 sessions.
  - `buildReport`:
    - treatment {sessions 1000, converted 50, revenue 120000} vs holdout {1000, 30, 66000} → `conversionLift.diff ≈ 0.02` (±1e-9), `relative ≈ 0.6667`, `ciLow > 0`, `significant === true`, `enoughData === true`.
    - With treatment sessions 99 → `enoughData === false` and `significant` is still computed.
    - Zero holdout conversions → `conversionLift.relative === null`.
    - Both arms with 0 sessions → rates 0, no `NaN` anywhere (assert `JSON.stringify` has no `null` except `relative`).
    - `aovLift` uses Welch: with revenueSq consistent with per-arm sd 800 and n 50/30, `ciHigh - ciLow` ≈ 2·1.96·sqrt(800²/50 + 800²/30) (±1).

- [ ] **Step 2: Run** `npx vitest run src/server/experiment.test.ts`. Expected: FAIL (module not found).

- [ ] **Step 3: Implement** `src/server/experiment.ts`.
  - **Arm:** `armFor` returns holdout when `fnv1a(exp.id + ':' + sessionId) % 100 < exp.holdoutPercent`.
  - **Conversion CI:** unpooled Wald, `se = sqrt(pT(1-pT)/nT + pH(1-pH)/nH)`, CI = diff ± 1.96·se.
  - **AOV CI:** Welch; variance per arm = `(revenueSq - revenue²/orders)/(orders-1)` (0 when orders < 2); se = `sqrt(vT/oT + vH/oH)`.
  - **Edge cases:** guard every division (n = 0 → rate 0, se 0).
  - **currentArm:** reads `repo.getSettings()`.

- [ ] **Step 4: Run** the test file. Expected: PASS.

- [ ] **Step 5: Add contract tests** to `src/server/repo/contract.ts`:
  - "recordEvents inserts all events in one call" (3 events → `getEvents()` contains all 3).
  - "getEvents leaves out EXPERIMENT_EXPOSED".
  - "getEventsAfter returns events after the cursor in seq order": record 3, take `seq` of the first via `getEventsAfter(0, 50)`, then `getEventsAfter(firstSeq, 50)` returns the other two, ascending, each with a numeric `seq`.
  - "experimentTotals counts distinct exposed sessions and completed-order conversions":
    - exposures `s1, s1, s2` treatment and `s3` holdout, all `experimentId: 'exp_t'`;
    - an `ORDER_COMPLETED` with metadata `{experimentId:'exp_t', arm:'treatment', sessionId:'s1', total: 1000}`;
    - expected: treatment `{sessions 2, converted 1, orders 1, revenue 1000, revenueSq 1000000}`, holdout `{sessions 1, converted 0, …0}`.
  - "totals only count the given experiment": events tagged `exp_old` are ignored.
  - "simulated events are excluded unless asked": the same data with `metadata.simulated: true` counts only when `includeSimulated = true`.
  - "getSettings fills defaults for missing new fields": `updateSettings({ merchantName: 'X' })` on a store whose settings lack `experiment` → `experiment.holdoutPercent === 20` and `abandonAfterMinutes === 30`. For Supabase, first write a doc without the fields via `patch_doc`.

- [ ] **Step 6: Run** `npx vitest run src/server/repo`. Expected: the new contract tests FAIL.

- [ ] **Step 7: Implement in MemoryRepo.**
  - A `nextEventSeq` counter is assigned in `recordEvent`/`recordEvents`.
  - `getEvents` filters `EXPERIMENT_EXPOSED`.
  - `experimentTotals` is computed in JS over all stored events. MemoryRepo must keep all events, not just the newest 200, so the cap applies only in `getEvents`.
  - `getSettings` returns `{ ...initialSettings(), ...stored, experiment: { ...initialSettings().experiment, ...stored.experiment } }`.
  - `initialSettings()` gains `experiment: { id: 'exp_1', holdoutPercent: 20, startedAt: <fixed seed ISO> }` and `abandonAfterMinutes: 30`.

- [ ] **Step 8: Write the migration** `supabase/migrations/20261210000000_phase4.sql`:
  - `create index if not exists events_seq_idx on public.events (seq);`
  - `create or replace function public.experiment_totals(exp_id text, include_simulated boolean) returns jsonb`: one `jsonb_build_object('treatment', …, 'holdout', …)`, aggregating exposures (`count(distinct data->>'sessionId')` where `type = 'EXPERIMENT_EXPOSED'` and `metadata->>'experimentId' = exp_id`) and conversions (`ORDER_COMPLETED` with the same experimentId: `count(distinct metadata->>'sessionId')`, `count(*)`, `sum(total)`, `sum(total^2)`), filtering `coalesce((data->'metadata'->>'simulated')::boolean,false) = false` unless `include_simulated`. Use `security definer`, `set search_path = public`, and revoke execute from `public, anon, authenticated`.
  - The Phase 3 minors belonging to the DB are included here (see Task 6).

- [ ] **Step 9: Implement in SupabaseRepo.**
  - `recordEvents`: one bulk insert.
  - `getEventsAfter`: `select seq,data … where seq > cursor order by seq asc limit n`, mapping `{ ...data, seq }`.
  - `getEvents`: add `data->>type != 'EXPERIMENT_EXPOSED'`.
  - `experimentTotals`: `rpc('experiment_totals')`.
  - `getSettings`: the same default-merge as memory.
  - Add `experiment_totals` to any migration test list of expected functions.

- [ ] **Step 10: Run** `npm test`. Expected: all pass. Run `npx tsc --noEmit`. Expected: clean.

- [ ] **Step 11: Commit** `feat(experiment): deterministic holdout assignment, lift stats with 95% CI, repo support`.

---

### Task 2: Holdout enforcement — sessions on orders, AI routes, recovery

**Files:**
- Modify: `src/server/payments.ts`, `src/app/api/payments/create-order/route.ts`
- Modify: `src/app/api/bundles/route.ts`, `src/app/api/ai/analyze-intent/route.ts`, `src/app/api/ai/growth-action/route.ts`, `src/app/api/ai/chat/route.ts`
- Create: `src/lib/api/arm.ts` (client helper)
- Modify: `src/app/shop/product/[id]/page.tsx`, `src/app/cart/page.tsx`, `src/components/storefront/AiAssistant.tsx`, `src/app/checkout/page.tsx`
- Test: `src/server/payments.test.ts`, `src/app/api/ai-routes.test.ts`, `src/app/api/payment-routes.test.ts`

**Interfaces:**
- Consumes: `currentArm`, `Arm`, Order fields (Task 1).
- Produces:
  - `createCheckout(input: { lines; customer; simulated?; sessionId?: string })` stores `sessionId`, `experimentId` and `arm` on the order.
  - All server events about an order use `order.sessionId ?? newSessionId()`.
  - `ORDER_COMPLETED.metadata` = `{ orderId, orderNumber, total, sessionId, experimentId, arm }` (experiment fields only when the order has them).
  - `handlePaymentFailed` returns `{ order: Order; recovery: RecoveryInfo | null }`. A holdout order gets `recoverySkipped: 'holdout'` and `recovery: null`.
  - `createRecoveryLink(order: Order, reason: string): Promise<{ order: Order; recovery: RecoveryInfo }>` is extracted from `handlePaymentFailed`, steps 2+ (claim, agent, paid-recheck/cancel, save, release on error). Task 4 relies on it.
  - Client: `holdoutResponse(data): data is { arm: 'holdout' }` in `src/lib/api/arm.ts`.

- [ ] **Step 1: Write failing tests.**
  - payments: "checkout stores the shopper's session, experiment and arm on the order" (stub settings `holdoutPercent: 100` → `arm === 'holdout'`, `experimentId === 'exp_1'`, `sessionId === 'sess_abcdefgh'`).
  - payments: "events about an order carry the shopper's session id" (PAYMENT_CREATED and ORDER_COMPLETED `sessionId === 'sess_abcdefgh'`).
  - payments: "ORDER_COMPLETED carries experimentId, arm and total".
  - payments: "holdout failure marks recoverySkipped and creates no link": RazorpayService.createPaymentLink is not called, `order.status === 'failed'`, `recoverySkipped === 'holdout'`, `recovery === null`.
  - payments: "treatment failure still creates a recovery link" (existing behaviour, `holdoutPercent: 0`).
  - ai-routes, for each of `/api/bundles`, `/api/ai/analyze-intent`, `/api/ai/growth-action`, `/api/ai/chat`: "answers { arm: 'holdout' } for a holdout session and calls no agent". Assert status 200, `body.data` deep-equals `{ arm: 'holdout' }`, the Gemini stub is not called, and no action is logged.
  - ai-routes: "a request without sessionId is treated as treatment" (existing responses unchanged).

- [ ] **Step 2: Run** `npx vitest run src/server/payments.test.ts src/app/api/ai-routes.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement the server side.**
  - Add optional `sessionId: z.string().min(8).max(64)` to the create-order schema and the three AI schemas that lack it.
  - In each AI route, right after rate limiting and parsing: `if ((await currentArm(input.sessionId)).arm === 'holdout') return ok({ arm: 'holdout' })`.
  - In `payments.ts`: thread `sessionId`, extract `createRecoveryLink`, and short-circuit holdout in `handlePaymentFailed` after step 1 (the failure transition still records the failed payment and `PAYMENT_FAILED`).
  - Update the webhook route and `/api/payments/verify` callers for the nullable `recovery`.

- [ ] **Step 4: Run** the tests. Expected: PASS. Then run `npm test`. Expected: all pass.

- [ ] **Step 5: Client.**
  - `src/lib/api/arm.ts` exports `holdoutResponse`.
  - The product page, cart and assistant send `sessionId: getSessionId()` and render nothing for that AI block when `holdoutResponse(data)`.
  - The AiAssistant widget hides itself once a chat reply is holdout. It also hides from the start if the exposure call (Task 3) returned holdout: read `sessionStorage['antara_arm:'+experimentId]`.
  - Checkout sends `sessionId`.

- [ ] **Step 6: Checkout failure UI.**
  - `waitForRecoveryLink` stops when the polled order has `recoverySkipped`.
  - It then shows exactly: "Payment failed. Your cart is saved — please try again."

- [ ] **Step 7: Verify.** `npx tsc --noEmit && npm run lint && npm run build` all pass.

- [ ] **Step 8: Commit** `feat(experiment): server-enforced holdout on AI routes and recovery; real session ids on orders and events`.

---

### Task 3: Experiment API, exposure, simulated traffic, Experiment dashboard page

**Files:**
- Create: `src/app/api/experiment/route.ts` (GET report, viewer+)
- Create: `src/app/api/experiment/exposure/route.ts` (POST, public, rate-limited `public`)
- Create: `src/app/api/experiment/restart/route.ts` (POST, merchant)
- Create: `src/app/api/demo/experiment-traffic/route.ts` (POST, merchant + `assertDemoEnabled()`)
- Create: `src/server/experiment-traffic.ts`
- Create: `src/app/dashboard/experiment/page.tsx`
- Modify: `src/components/layout/Sidebar.tsx` (add "Experiment", icon `FlaskConical`, after Analytics)
- Modify: `src/lib/api/track.ts` or the storefront layout: call exposure once per session per experiment
- Test: `src/app/api/experiment-routes.test.ts`, `src/server/experiment.test.ts`

**Interfaces:**
- Consumes: Task 1 (`buildReport`, `experimentTotals`, `recordEvents`, `armFor`).
- Produces:
  - `POST /api/experiment/exposure {sessionId}` → `{ arm, experimentId }`. It records one `EXPERIMENT_EXPOSED` event `{ sessionId, customerId:'guest', metadata:{ experimentId, arm } }`.
  - `GET /api/experiment?includeSimulated=true|false` → `ExperimentReport`.
  - `POST /api/experiment/restart { holdoutPercent: 0..50 integer }` sets `experiment = { id: 'exp_' + base36 time, holdoutPercent, startedAt: now }` → `ExperimentReport`.
  - `generateSyntheticTraffic(exp: ExperimentConfig, sessions: number, rand: () => number): NewEvent[]`: exposures + `ORDER_COMPLETED` conversions, every event `metadata.simulated = true`. The rates come from the spec defaults.
  - `POST /api/demo/experiment-traffic` → `{ inserted: number }` (one `recordEvents` call).

- [ ] **Step 1: Write failing tests.**
  - "exposure returns the same arm as armFor and records one EXPERIMENT_EXPOSED".
  - "exposure rejects a short sessionId with 400".
  - "report excludes simulated traffic by default and includes it on request" (insert via the traffic route, then GET both ways: sessions 0 vs > 0).
  - "restart needs merchant" (viewer → 403).
  - "restart rejects holdoutPercent 51" (400).
  - "restart starts fresh numbers" (after restart, report sessions are 0 for both arms).
  - "experiment-traffic is refused when demo tools are disabled" (`rzp_live_` keys → existing demo-disabled error code).
  - Unit test: "generateSyntheticTraffic with a seeded rand marks every event simulated and splits arms by armFor".

- [ ] **Step 2: Run** `npx vitest run src/app/api/experiment-routes.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** the routes and `experiment-traffic.ts`. Synthetic session ids are `sess_sim_<random>` so they never collide with real ones.

- [ ] **Step 4: Run** the tests. Expected: PASS.

- [ ] **Step 5: Exposure call from the storefront.**
  - On the first storefront render, if `sessionStorage['antara_arm:'+experimentId]` is unset, POST exposure and store the arm.
  - Only the current `experimentId` from the response counts: store under the returned id.

- [ ] **Step 6: Dashboard page** `/dashboard/experiment`:
  - Two arm cards: sessions, conversion rate, AOV, revenue.
  - A lift panel with conversion and AOV lift and their 95% CIs.
  - A badge: "Significant" (CI excludes 0) / "Not significant" / "Not enough data yet (needs ≥100 sessions and ≥10 conversions per arm)".
  - An "Include simulated traffic" toggle; when on, every number gets a "simulated" chip.
  - Merchant-only: a "Restart experiment" control (holdout % input, 0–50) and a "Simulate 200 shoppers" button (only when demo tools are enabled).
  - One plain-language line explaining the method: "Holdout shoppers never see AI. Lift = treatment − holdout, 95% CI (Wald / Welch)."

- [ ] **Step 7: Verify.** tsc, lint and build pass. Manually: `npm run dev`, then `/dashboard/experiment` → simulate → toggle shows the numbers.

- [ ] **Step 8: Commit** `feat(experiment): exposure, report, restart, labelled simulated traffic, Experiment dashboard`.

---

### Task 4: Abandoned-checkout sweep

**Files:**
- Create: `src/server/abandoned.ts`, `src/server/abandoned.test.ts`
- Create: `src/app/api/cron/abandoned/route.ts`, `src/app/api/abandoned/sweep/route.ts`
- Modify: `src/app/api/cron/reset/route.ts` (move `authorized()` to `src/server/cron-auth.ts` and reuse it)
- Create: `.github/workflows/abandoned-sweep.yml`
- Modify: `src/app/api/settings/route.ts` (accept `abandonAfterMinutes: 5..1440`)
- Modify: `src/app/dashboard/orders/page.tsx` (merchant "Run abandoned-checkout sweep" button, "Abandoned" / "Recovery link sent" / "Holdout — no recovery" badges)

**Interfaces:**
- Consumes: `createRecoveryLink(order, reason)` (Task 2), `Order.abandonedAt`/`recoverySkipped`/`arm` and `settings.abandonAfterMinutes` (Task 1).
- Produces:
  - `sweepAbandonedCheckouts(now?: Date): Promise<{ checked: number; recovered: string[]; skipped: string[]; errors: { orderId: string; code: string }[] }>`
  - `export const SWEEP_BATCH = 20`
  - `isCronAuthorized(req: Request): boolean`

- [ ] **Step 1: Write failing tests** in `abandoned.test.ts`, with the clock fixed via the `now` argument:
  - "flags a pending order older than abandonAfterMinutes and sends a recovery link (treatment)". Expect `abandonedAt` set, `recovery.paymentUrl` present, events CART_ABANDONED and AI_RECOVERY_TRIGGERED, and the result `recovered` containing the id.
  - "leaves a pending order younger than the threshold alone".
  - "holdout order is flagged with recoverySkipped and gets no link".
  - "never touches completed, failed or already-abandoned orders".
  - "handles at most 20 orders per run, oldest first" (25 stale orders → 20 handled, the 5 newest untouched).
  - "one order failing does not stop the sweep". `createPaymentLink` throws for one → it goes to `errors` with its code, the others are recovered, and its `abandonedAt` stays unset so the next run retries it.
  - "a capture landing during the sweep leaves no payable link". Stub the agent so that the order is captured while the link is being made → `cancelPaymentLink` is called and the order has no `recovery`.
  - "running twice does not create a second link".
  - Routes: "cron/abandoned rejects a missing or wrong secret with 401", "cron/abandoned runs the sweep with the right secret", "abandoned/sweep needs merchant".

- [ ] **Step 2: Run** `npx vitest run src/server/abandoned.test.ts src/app/api/cron`. Expected: FAIL.

- [ ] **Step 3: Implement** `sweepAbandonedCheckouts`.
  - It reads `repo.getOrders()` and filters `status === 'pending' && !abandonedAt && !recovery && !recoveryStatus && createdAt <= now - abandonAfterMinutes`. It sorts ascending by `createdAt` and takes `SWEEP_BATCH`.
  - Per order:
    - **Treatment:** `createRecoveryLink(order, 'Checkout abandoned')`, then set `abandonedAt` and record CART_ABANDONED with the order's session id.
    - **Holdout:** set `abandonedAt` and `recoverySkipped: 'holdout'`, and record CART_ABANDONED with `metadata.recoverySkipped = 'holdout'`.
  - Catch per order: `HttpError` code (or `'INTERNAL'`) goes to `errors`, and `abandonedAt` is not set.

- [ ] **Step 4: Run** the tests. Expected: PASS. Then run `npm test`. Expected: all pass.

- [ ] **Step 5: Add the workflow** `.github/workflows/abandoned-sweep.yml`:
  - `on: schedule: - cron: '*/10 * * * *'` plus `workflow_dispatch`.
  - One step: `curl -fsS -H "Authorization: Bearer $CRON_SECRET" "$APP_URL/api/cron/abandoned"`, with `env` from `secrets.APP_URL` and `secrets.CRON_SECRET`.
  - First step: if either secret is empty, print "APP_URL/CRON_SECRET not set — skipping" and exit 0.

- [ ] **Step 6: Orders page.** Add the button (merchant only, it shows the result counts) and the three badges.

- [ ] **Step 7: Verify.** tsc, lint and build pass.

- [ ] **Step 8: Commit** `feat(recovery): abandoned-checkout sweep (cron route, GitHub Action every 10 min, merchant button)`.

---

### Task 5: Live dashboard over SSE

**Files:**
- Create: `src/app/api/stream/route.ts`, `src/server/stream.ts`, `src/server/stream.test.ts`
- Create: `src/lib/api/useLiveUpdates.tsx` (provider + hook)
- Modify: `src/app/dashboard/layout.tsx` (mount the provider), `src/lib/api/hooks.ts` (default refresh depends on the live status)
- Modify: `src/components/layout/DashboardSessionBar.tsx` ("Live" / "Reconnecting…" dot)
- Modify: the activity feed component used on `/dashboard` and `/dashboard/activity` (prepend pushed events, dedupe by id)

**Interfaces:**
- Consumes: `repo.getEventsAfter(cursor, limit)` (Task 1).
- Produces:
  - `streamEvents(opts: { cursor: number; signal: AbortSignal; pollMs?: number; lifeMs?: number; heartbeatMs?: number }): ReadableStream<Uint8Array>`, which emits `retry: 3000\n\n`, then per event `id: <seq>\nevent: commerce\ndata: <json>\n\n`, and `: ping\n\n` heartbeats.
  - `GET /api/stream` (viewer+, `runtime = 'nodejs'`, `maxDuration = 60`, `dynamic = 'force-dynamic'`).
    - The cursor comes from the `Last-Event-ID` header, else the `?cursor=` query.
    - With neither, it starts at the current max seq, so a page load does not replay history.
    - Headers: `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`.
  - `useLiveStatus(): 'live' | 'reconnecting' | 'off'` and `useLiveEvents(): CommerceEvent[]` (newest first, max 50).

- [ ] **Step 1: Write failing tests** in `stream.test.ts`, using fake timers and MemoryRepo:
  - "starts with a retry line".
  - "emits events recorded after the cursor with their seq as id".
  - "resumes after Last-Event-ID": record e1..e3, cursor = seq(e1) → it emits e2 and e3 only, once each, across two polls.
  - "sends a heartbeat every 15 s".
  - "closes after lifeMs".
  - "stops when the request is aborted" (no further `getEventsAfter` calls).
  - Route: "stream needs a viewer" (401/redirect behaviour as for other viewer routes when auth is enabled) and "starts at the latest seq when no cursor is given".

- [ ] **Step 2: Run** `npx vitest run src/server/stream.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** `streamEvents` and the route.

- [ ] **Step 4: Run** the tests. Expected: PASS.

- [ ] **Step 5: Client.**
  - The provider opens `new EventSource('/api/stream')`. On `commerce` events it prepends to state and calls SWR `mutate((key) => typeof key === 'string' && key.startsWith('/api/'))`, debounced 500 ms.
  - `onerror` → status `'reconnecting'`; `onopen` → `'live'`.
  - `useApi`'s default `refreshInterval` is 60000 while live and 4000 otherwise. An explicit `refreshMs` still wins.

- [ ] **Step 6: Verify.**
  - tsc, lint and build pass.
  - Manually: `npm run dev`, open `/dashboard` in one tab and the shop in another. Add to cart and the activity row appears within ~3 s.
  - In the network tab, `/api/stream` reconnects about every 50 s with `Last-Event-ID`.

- [ ] **Step 7: Commit** `feat(dashboard): live updates over server-sent events`.

---

### Task 6: Phase 3 deferred minors

**Files:** `src/server/repo/memory.ts`, `supabase.ts`, `contract.ts`; `src/server/ai/*` (log write); `src/server/payments.ts`; `src/app/api/health/route.ts`; `supabase/migrations/20261210000000_phase4.sql`; tests alongside.

Each bullet: a failing test first, then the fix. Report numbers refer to `docs/superpowers/reports/2026-12-09-phase-3-report.md`.

- [ ] **Step 1 (#1):** contract test "claimRecovery on an unknown order returns false". Change MemoryRepo to return `false` instead of throwing.
- [ ] **Step 2 (#3):** test "an AI answer still succeeds when writing its log fails" (stub `repo.logAiCall` to reject → the route returns 200 with the decision). Wrap the log write in `catch` and `console.error`.
- [ ] **Step 3 (#4):** test "releasing a recovery claim leaves a claim another server took over" (claim at t0, a second claim after the stale window at t1, the first caller fails → `recoveryClaimedAt === t1` and `recoveryStatus === 'pending'`).
  - Release only when `recoveryClaimedAt` still equals our claim time. Add the repo method `releaseRecovery(orderId: string, claimedAt: string): Promise<void>` to Repo/Memory/Supabase and contract; it is a SQL compare-and-clear in the migration (`release_recovery`).
  - `claimRecovery` must return the claim time. Change its signature to `Promise<string | null>` (the claimedAt ISO, or null) and update callers.
- [ ] **Step 4 (#5):** migration `apply_payment_transition` strips `id` from `orderPatch` (`(t->'orderPatch') - 'id'`). Migration test asserts the text contains `- 'id'`.
- [ ] **Step 5 (#6):** migration redefines `iso_now()` as `volatile`. Migration test asserts `volatile`.
- [ ] **Step 6 (#7):** the migration starts with `alter default privileges in schema public revoke execute on functions from public, anon, authenticated;`. Migration test asserts it.
- [ ] **Step 7 (#8):** test "health is cached for 10 s" (two calls within 10 s → repo queried once). Add a module-level 10 s cache in the health route plus `enforceRateLimit(req, 'public')`.
- [ ] **Step 8 (#9):** test "a failed payment records the method Razorpay reported". The webhook's `payment.entity.method` = `'netbanking'` → the failed payment row's `method === 'netbanking'`. Thread `method` from the webhook route into `handlePaymentFailed`.
- [ ] **Step 9:** `npm test`, tsc, lint and build all pass.
- [ ] **Step 10: Commit** `fix: close Phase 3 deferred minors (#1, #3–#9)`.

(#2, PostgREST's 1000-row cap, stays deferred. The experiment stats avoid it by aggregating in SQL.)

---

### Task 7: Docs, owner steps, acceptance

**Files:** `README.md` (Phase 4 section), `.env.example` (comments only), `docs/DEPLOY.md` (migration + GitHub secrets), `docs/superpowers/reports/2026-12-XX-phase-4-report.md`.

- [ ] **Step 1: Write docs.**
  - DEPLOY.md: apply `20261210000000_phase4.sql`; add the GitHub secrets `APP_URL` and `CRON_SECRET`; run the "Abandoned checkout sweep" workflow once via *Run workflow*.
  - README: how the holdout works (with its honest limitation: demo traffic is tiny, simulated data is labelled), "abandoned cart = abandoned checkout", the live updates design.
- [ ] **Step 2: Full verification.** `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build` all pass. `SUPABASE_CONTRACT_TEST=1 npx vitest run src/server/repo/supabase.contract.test.ts` passes after the owner applies the migration.
- [ ] **Step 3: Live acceptance** (owner + Claude, after deploy):
  1. The Experiment page loads.
  2. "Simulate 200 shoppers" changes the numbers only with the toggle on.
  3. A pending test checkout older than 30 min gets a link after the next workflow run.
  4. The dashboard activity updates within ~3 s of a shop action.
  5. A holdout session (set holdout to 50% and use a fresh incognito session until one lands in holdout) sees no AI blocks.
- [ ] **Step 4: Commit** `docs: Phase 4 setup, behaviour and report`.
