# Phase 3 — Production Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Supabase Postgres replaces the in-memory store behind one async interface, the dashboard is protected by Supabase Auth with a read-only demo login, public routes are rate limited across instances, a nightly cron resets the demo data, and the app is deployed on Vercel with Razorpay test keys.

**Architecture:** `src/server/repo/` defines `Repo`, an async interface with two implementations: `MemoryRepo` (zero keys, all unit tests) and `SupabaseRepo` (supabase-js with the secret key, server-only). Every multi-step write that must not half-happen (order creation, payment transitions, action credit, recovery claim, rate-limit tokens, reset) is ONE method on `Repo`; in Postgres each is one SQL function called by `rpc()`. Tables store each entity as a `data jsonb` document (the TypeScript type, unchanged) with generated typed columns for lookups and sums, so there is one source of truth and no field-mapping layer. Auth uses `@supabase/ssr` cookies; the server decides roles from a `profiles` table.

**Tech Stack:** Next.js 14.2 App Router, TypeScript 5, zod 3, vitest 2, `@supabase/supabase-js` ^2.120.0, `@supabase/ssr` ^0.12.7, Postgres (Supabase Free), Vercel Hobby cron.

**Spec:** `docs/superpowers/specs/2026-12-05-phase-3-production-foundation-design.md` (owner-approved 2026-12-05). Roadmap: `docs/superpowers/plans/2026-12-03-antara-roadmap.md`.

## Global Constraints

- New dependencies: only `@supabase/supabase-js` and `@supabase/ssr`. Nothing else without a ledgered ruling.
- Zero keys must still work: without `NEXT_PUBLIC_SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` the app uses `MemoryRepo` and auth is disabled (everyone is treated as `merchant`, `/api/health` says `auth: 'disabled'`).
- Unit tests never touch the network and always use `MemoryRepo` (vitest sets `ANTARA_STORAGE=memory`). The Supabase contract suite runs only with `SUPABASE_CONTRACT_TEST=1` and **wipes and reseeds the project's data** (it is the demo database).
- The secret key, `DEMO_VIEWER_PASSWORD` and `CRON_SECRET` never reach the browser bundle or git. The browser uses the publishable key for nothing except what `@supabase/ssr` needs for the session cookie; it never queries tables.
- Read-only is enforced on the server: a `viewer` calling a merchant route gets `403 { error: { code: 'READ_ONLY_DEMO' } }`. Signed out (auth enabled) → `401 { error: { code: 'UNAUTHENTICATED' } }`.
- Webhook `POST /api/webhooks/razorpay` is never rate limited.
- Rate-limit groups (per IP, 60 s fixed window): `ai` 10, `checkout` 20, `scenario` 5, `auth` 10, `public` 60. Over → `429 { error: { code: 'RATE_LIMITED' } }` + `Retry-After` header (seconds).
- Demo tools (`assertSimulatorAvailable`) are blocked only when `DEMO_MODE=false` or the Razorpay key id starts with `rzp_live_`. Orders created by the simulator carry `simulated: true`; their payments too.
- Money stays integer rupees. Route convention `{ data } / { error: { code, message } }` via `route()` / `parseJson()` in `src/server/http.ts`.
- Nightly reset: Vercel cron `30 21 * * *` (03:00 IST) → `GET /api/cron/reset` with `Authorization: Bearer ${CRON_SECRET}`. It never touches auth users or `profiles`.
- Commit after every task (Conventional Commits, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`). Before each commit: `npm test`, `npx tsc --noEmit`, `npm run lint` (only the known `<img>` warning allowed). `npm run build` at Tasks 2, 5, 8 and 12 (stop any dev server first: `next build` overwrites `.next`).
- **OWNER STEP** lines are actions only the owner can do (Supabase dashboard, Vercel, Razorpay). The executor stops there, tells the owner exactly what to do, and waits.

## Review Focus

1. **Two server instances process the same Razorpay event at once** (webhook retry racing the checkout callback): exactly one payment row, inventory decremented once, customer and action credited once. Test in Task 1 (contract: concurrent `applyPaymentTransition`) and Task 3.
2. **A server crashes after the order is marked failed but before the recovery link is stored:** the next webhook retry (or a stale claim) creates the link; never two payable links. Test in Task 3.
3. **A viewer crafts requests to every merchant route** (not via the UI): all 403, nothing changes. Test in Task 7 (route matrix).
4. **A simulated-payment request for a real Razorpay test order** (someone tries to mark a real order paid with the simulator): refused. Test in Task 10.
5. **The Supabase repo and the memory repo disagree** (generated columns, ordering, jsonb merge, nulls): the shared contract suite passes on both. Task 5 runs it against the real project.

---

## File Map

| File | Responsibility |
|---|---|
| `src/server/repo/types.ts` (new) | `Repo` interface + `PaymentTransition`, `TransitionResult`, `RateLimitGroup` types |
| `src/server/repo/memory.ts` (new) | `MemoryRepo` — today's `AntaraStore` logic, async, plus the new atomic methods |
| `src/server/repo/supabase.ts` (new) | `SupabaseRepo` — same contract over supabase-js + RPC |
| `src/server/repo/index.ts` (new) | `repo` singleton, `repoKind()`, `createRepo()` |
| `src/server/repo/analytics.ts` (new) | `summarizeAnalytics(totals)` — shared fallback rules (moved from `recalculateAnalytics`) |
| `src/server/repo/ids.ts` (new) | `uniqueId(prefix)` (moved from store.ts) |
| `src/server/repo/contract.ts` (new) | `runRepoContract(name, makeRepo)` shared test suite |
| `src/server/repo/memory.test.ts`, `supabase.contract.test.ts` (new) | run the contract |
| `supabase/migrations/20261205000000_phase3_schema.sql` (new) | tables, generated columns, RLS, grants, SQL functions |
| `src/lib/db/store.ts`, `client.ts`, `products.ts`, `analytics.ts` | **deleted** (callers use `repo`) |
| `src/server/payments.ts` | lifecycle on `applyPaymentTransition` + `claimRecovery` |
| `src/server/auth.ts` (new) | `auth.currentRole()`, `requireRole()`, `isAuthEnabled()` |
| `src/server/supabase-clients.ts` (new) | `adminClient()`, `sessionClient()` (cookies) |
| `src/middleware.ts` (new) | redirect signed-out `/dashboard/*` to `/login` |
| `src/app/login/page.tsx`, `src/app/api/auth/{login,demo,signout,me}/route.ts` (new) | login + demo button |
| `src/lib/api/useRole.ts` (new) | client hook for role-aware UI |
| `src/server/rate-limit.ts` (new) | `enforceRateLimit(req, group)` |
| `src/app/api/cron/reset/route.ts`, `vercel.json` (new) | nightly reset |
| `scripts/setup-auth.mjs`, `scripts/seed.mjs` (new) | owner setup scripts |
| `docs/DEPLOY.md` (new), `.env.example`, `README.md`, `.github/workflows/ci.yml` | setup docs and CI |

---

### Task 1: `Repo` interface and `MemoryRepo` with the shared contract suite

**Files:**
- Create: `src/server/repo/types.ts`, `memory.ts`, `index.ts`, `analytics.ts`, `ids.ts`, `contract.ts`, `memory.test.ts`
- Modify: `src/types/index.ts` (Order + PaymentTransaction fields), `vitest.config.ts` (`test.env`)

**Interfaces:**
- Produces (used by every later task):

```ts
// src/server/repo/types.ts
export type NewOrder = Omit<Order, 'id' | 'orderNumber' | 'createdAt'>;
export type NewEvent = Omit<CommerceEvent, 'id' | 'timestamp'>;
export type NewAction = Omit<AgentAction, 'id' | 'timestamp'>;
export type NewPayment = Omit<PaymentTransaction, 'id' | 'createdAt'>;

export interface PaymentTransition {
  orderId: string;
  /** Applied only if the order's current status is one of these (compare-and-set). */
  fromStatuses: Order['status'][];
  orderPatch: Partial<Order>;
  payment: NewPayment;
  /** Subtracted from product inventory, never below 0. */
  inventory: { productId: string; quantity: number }[];
  events: NewEvent[];
  /** ordersCount +1, lifetimeValue +amount, aiAttributedRevenue +aiAmount, averageOrderValue = round(lifetimeValue/ordersCount), hasFailedPayment=false, failedPaymentAmount removed, lastActive=now. */
  customerCredit?: { customerId: string; amount: number; aiAmount: number };
  /** customer.hasFailedPayment = true, failedPaymentAmount = amount. */
  customerFailure?: { customerId: string; amount: number };
  /** ADDS amount to the action's and its agent's attributedRevenue and sets status 'accepted'. */
  actionCredit?: { actionId: string; amount: number };
  /** If given, recorded in the same unit of work; an already-recorded id makes the whole call a no-op. */
  webhookEventId?: string;
}
export interface TransitionResult { applied: boolean; duplicate: boolean; order: Order }

export interface Repo {
  readonly kind: 'memory' | 'supabase';
  getProducts(): Promise<Product[]>;
  getProductById(id: string): Promise<Product | undefined>;
  addProduct(p: Product): Promise<void>;
  updateProduct(id: string, updates: Partial<Product>): Promise<void>;
  deleteProduct(id: string): Promise<void>;
  getCustomers(): Promise<Customer[]>;
  getCustomerById(id: string): Promise<Customer | undefined>;
  findCustomerByEmail(email: string): Promise<Customer | undefined>;
  addCustomer(c: Omit<Customer, 'id'>): Promise<Customer>;
  updateCustomer(id: string, updates: Partial<Customer>): Promise<void>;
  getEvents(): Promise<CommerceEvent[]>;               // newest first, max 200
  recordEvent(e: NewEvent): Promise<CommerceEvent>;
  getAgents(): Promise<AgentInfo[]>;
  getActions(): Promise<AgentAction[]>;                // newest first, max 200
  getActionById(id: string): Promise<AgentAction | undefined>;
  logAction(a: NewAction): Promise<AgentAction>;       // also agent.totalDecisions +1, agent.attributedRevenue += a.attributedRevenue
  setActionStatus(id: string, status: AgentAction['status']): Promise<void>;
  creditAction(id: string, amount: number): Promise<void>; // see actionCredit
  getOrders(): Promise<Order[]>;                       // newest first
  getOrderById(id: string): Promise<Order | undefined>;
  getOrderByRazorpayOrderId(id: string): Promise<Order | undefined>;
  getOrderByPaymentLinkId(id: string): Promise<Order | undefined>;
  createOrder(o: NewOrder): Promise<Order>;            // orderNumber `ANT-2026-<n>`, n strictly increasing
  updateOrder(id: string, updates: Partial<Order>): Promise<Order>; // throws HttpError(404,'ORDER_NOT_FOUND')
  getPayments(): Promise<PaymentTransaction[]>;        // newest first
  applyPaymentTransition(t: PaymentTransition): Promise<TransitionResult>;
  /** true for the caller that may create the recovery link: order.recoveryStatus was unset, or 'pending' with recoveryClaimedAt older than staleAfterMs. Sets recoveryStatus='pending', recoveryClaimedAt=now. */
  claimRecovery(orderId: string, staleAfterMs: number): Promise<boolean>;
  hasProcessedWebhookEvent(eventId: string): Promise<boolean>;
  markWebhookEventProcessed(eventId: string): Promise<boolean>; // true if newly recorded
  getCampaigns(): Promise<Campaign[]>;
  updateCampaignStatus(id: string, status: Campaign['status']): Promise<void>;
  getOpportunities(): Promise<GrowthOpportunity[]>;
  getSegments(): Promise<CustomerSegment[]>;
  getSettings(): Promise<SystemSettings>;
  updateSettings(updates: Partial<SystemSettings>): Promise<void>;
  getAnalytics(): Promise<AnalyticsSummary>;
  logAiCall(entry: AiCallLog): Promise<void>;          // keeps newest 500
  getAiLog(id: string): Promise<AiCallLog | undefined>;
  /** Fixed window: true while fewer than `limit` tokens were taken for `key` in the current `windowSeconds` window. */
  takeToken(key: string, limit: number, windowSeconds: number): Promise<{ ok: boolean; retryAfterSeconds: number }>;
  resetDemoData(): Promise<void>;                      // seeds back; clears webhook events, rate limits, AI logs
}
```

```ts
// src/server/repo/index.ts
export const repo: Repo;                 // created once per process, cached on globalThis.__antaraRepo
export function createRepo(env?: NodeJS.ProcessEnv): Repo; // memory if ANTARA_STORAGE==='memory' or keys missing
export function supabaseConfigured(env?: NodeJS.ProcessEnv): boolean;
// src/server/repo/analytics.ts
export function summarizeAnalytics(t: { totalRevenue: number; aiAttributedRevenue: number; recoveredRevenue: number; totalOrders: number; totalCustomers: number }): AnalyticsSummary;
// src/server/repo/contract.ts
export function runRepoContract(name: string, makeRepo: () => Promise<Repo>): void;
```

- Type additions in `src/types/index.ts`: `Order.simulated?: boolean`, `Order.recoveryStatus?: 'pending' | 'done'`, `Order.recoveryClaimedAt?: string`, `PaymentTransaction.simulated?: boolean`.

- [ ] **Step 1: Write the contract suite** `src/server/repo/contract.ts` exporting `runRepoContract`, each test starting from `await r.resetDemoData()`. Tests and their assertions:
  - `createOrder numbers increase and lists are newest first` — two orders: second `orderNumber` > first (numeric part), `getOrders()[0].id === second.id`, both have `createdAt`.
  - `updateOrder merges and 404s on unknown id` — patch keeps other fields; unknown id rejects with `HttpError` code `ORDER_NOT_FOUND`.
  - `logAction bumps the agent's decisions` — `totalDecisions` +1 for that agent.
  - `creditAction adds, never overwrites` — credit 100 then 50 → action `attributedRevenue` = before+150, agent `attributedRevenue` = before+150, status `accepted`.
  - `applyPaymentTransition applies once per webhook event` — same `webhookEventId` twice → first `{applied:true,duplicate:false}`, second `{applied:false,duplicate:true}`; exactly one new payment row; inventory decremented once.
  - `applyPaymentTransition refuses a wrong from-status and writes nothing` — order `completed`, `fromStatuses:['pending']` → `applied:false`, payments/events/inventory unchanged.
  - `two concurrent transitions for one order: one wins` — `Promise.all` of two transitions (different event ids) → exactly one `applied:true`, one new payment row.
  - `inventory never goes below zero` — quantity > stock → inventory 0.
  - `customerCredit updates lifetime metrics` — ordersCount +1, lifetimeValue +amount, averageOrderValue = round(lifetimeValue/ordersCount), `hasFailedPayment` false.
  - `claimRecovery: one winner, stale claim can be re-taken` — first `true`, second `false`; with `staleAfterMs: 0` after a 5 ms wait → `true` again.
  - `markWebhookEventProcessed is true only the first time` and `hasProcessedWebhookEvent` reflects it.
  - `takeToken allows limit per window` — limit 2: ok, ok, then `{ok:false, retryAfterSeconds: >0}`; a different key is independent.
  - `getAnalytics sums completed and recovered orders` — after a completed order of ₹1000 the `totalRevenue` increases by 1000; `totalOrders` = `getOrders().length`.
  - `logAiCall keeps the newest 500` — 501 inserts → oldest `getAiLog` undefined, newest found.
  - `resetDemoData restores seeds` — after deleting a product and taking a token: product back, token window fresh, webhook events cleared, `getSettings()` equals `initialSettings()` (respecting `AI_MODE`).
  - `getActions and getEvents return at most 200`.
- [ ] **Step 2:** `memory.test.ts`: `runRepoContract('memory', async () => new MemoryRepo())`. Run `npx vitest run src/server/repo` → Expected: FAIL (module not found).
- [ ] **Step 3:** Implement `ids.ts`, `analytics.ts` (`summarizeAnalytics` = today's `recalculateAnalytics` fallback rules: each of totalRevenue / aiAttributedRevenue / aiRevenueContributionPercentage / recoveredRevenue falls back to `INITIAL_ANALYTICS` when 0; other fields from `INITIAL_ANALYTICS`), `types.ts`, `memory.ts` (port `AntaraStore`, everything `async`; each atomic method runs without an `await` inside so it cannot interleave), `index.ts`. Add `test: { env: { ANTARA_STORAGE: 'memory' } }` to `vitest.config.ts`.
- [ ] **Step 4:** `npx vitest run src/server/repo` → Expected: all contract tests PASS. Full `npm test` still green (nothing uses `repo` yet).
- [ ] **Step 5: Commit** `feat(repo): async Repo interface, memory implementation and shared contract tests`

### Task 2: Every caller uses `await repo`; the old store is removed

**Files:**
- Modify: every file listed by `grep -rl "from '@/lib/db/store'" src` (36 source + test files), `src/server/ai/budget.ts` untouched here, `src/server/ai/test-helpers.ts`
- Delete: `src/lib/db/store.ts`, `src/lib/db/store.test.ts` (its cases are covered by the contract), `src/lib/db/client.ts`, `src/lib/db/products.ts`, `src/lib/db/analytics.ts` (callers read `repo` directly)

**Interfaces:**
- Consumes: `repo` from Task 1.
- Produces: `enableLiveAi(): Promise<void>` in test-helpers (now async); every agent/tool/server function that touched the store is `async` (signatures otherwise unchanged). `finalizeCapturedPayment` and `handlePaymentLinkPaid` become `async` (Task 3 rewrites their bodies).

- [ ] **Step 1:** Convert mechanically: `store.x(...)` → `await repo.x(...)`; `updateActionStatus(id, status, amount)` call sites → `creditAction(id, amount)` (Phase 1 deferred #1 fixed: it now adds); `updateActionStatus(id, status)` without amount → `setActionStatus`. Functions that gain an `await` become `async`, and their callers `await` them. Tests: `beforeEach(async () => { await repo.resetDemoData(); })`; `store.resetDemoData()` in helpers → `await repo.resetDemoData()`.
- [ ] **Step 2:** `npx tsc --noEmit` → Expected: no errors (tsc finds every missed `await` on a Promise used as a value; also grep `grep -rn "repo\.\w*(" src | grep -v await | grep -v "return repo"` → Expected: only intentional non-awaited returns).
- [ ] **Step 3:** `npm test` → Expected: same count as before minus deleted store tests plus contract tests, all PASS (behaviour unchanged).
- [ ] **Step 4:** `npm run lint`, `npm run build` → Expected: OK.
- [ ] **Step 5: Commit** `refactor: all data access goes through the async repo; remove the in-memory store module`

### Task 3: Payment lifecycle on atomic transitions and a database recovery claim

**Files:**
- Modify: `src/server/payments.ts`, `src/app/api/webhooks/razorpay/route.ts`, `src/lib/demo/scenario.ts` (awaits)
- Test: `src/server/payments.test.ts`, `src/app/api/payment-routes.test.ts`

**Interfaces:**
- Consumes: `repo.applyPaymentTransition`, `repo.claimRecovery`, `repo.markWebhookEventProcessed`, `repo.hasProcessedWebhookEvent`.
- Produces: `finalizeCapturedPayment(input & { webhookEventId?: string }): Promise<{ order: Order; alreadyProcessed: boolean }>`, `handlePaymentFailed(input & { webhookEventId?: string }): Promise<{ order: Order; recovery: RecoveryInfo }>`, `handlePaymentLinkPaid(input & { webhookEventId?: string }): Promise<{ order: Order; alreadyProcessed: boolean }>`. Constant `RECOVERY_STALE_MS = 120_000`.

- [ ] **Step 1: Write the failing tests** in `payments.test.ts`:
  - `a duplicate captured webhook credits once` — `finalizeCapturedPayment` twice with the same `webhookEventId` → second `alreadyProcessed: true`; one captured payment row; customer `ordersCount` +1 once.
  - `a captured payment adds to the bundle action's revenue across two orders` — two orders with the same `aiActionId` → action `attributedRevenue` = sum of both `aiInfluencedAmount` (Phase 1 deferred #1).
  - `a retried failure webhook records one failed payment` — `handlePaymentFailed` twice with the same `webhookEventId` → one `failed` payment row (Phase 1 deferred #2), same recovery link both times.
  - `two simultaneous failure notifications create one link` — `Promise.all` of two `handlePaymentFailed` with different event ids, `RazorpayService.createPaymentLink` spied → called once; both results carry the same `paymentLinkId`.
  - `a crash after marking the order failed is healed by the next retry` — set order `status:'failed'`, `recoveryStatus:'pending'`, `recoveryClaimedAt` 3 min ago, no `recovery` → `handlePaymentFailed` creates the link and sets `recoveryStatus:'done'`.
  - `a fresh pending claim held by another instance is not duplicated` — `recoveryStatus:'pending'`, claimed now → `handlePaymentFailed` throws `HttpError` 409 `RECOVERY_IN_PROGRESS`; webhook route answers 503 for it (so Razorpay retries later) and does **not** mark the event processed.
- [ ] **Step 2:** `npx vitest run src/server/payments.test.ts src/app/api/payment-routes.test.ts` → Expected: the new tests FAIL.
- [ ] **Step 3:** Rewrite the three lifecycle functions:
  - captured / link-paid: read the order, compute attribution in TS (`RevenueAttributionEngine`), build one `PaymentTransition` (`fromStatuses`: captured `['pending','processing','failed']`, link-paid `['failed','pending']`; order patch, payment row with `simulated: order.simulated`, inventory lines, events, `customerCredit`, `actionCredit`) → `applyPaymentTransition`. `applied:false` → `{ alreadyProcessed: true }`. Captured-after-failure still cancels the recovery link.
  - failed: step 1 `applyPaymentTransition` (`fromStatuses: ['pending','processing','failed']`, patch `status:'failed'`, failed payment row, `PAYMENT_FAILED` event, `customerFailure`). Step 2 if `order.recovery` exists → return it; else `claimRecovery(order.id, RECOVERY_STALE_MS)`; lost claim → `HttpError(409,'RECOVERY_IN_PROGRESS')`; won → Recovery Agent (3000 ms, 1 attempt, as today) → paid-meanwhile check → `updateOrder({ paymentLinkId, recovery, recoveryActionId, recoveryStatus: 'done' })`. Delete `recoveriesInFlight`.
  - webhook route: pass `webhookEventId` into the handlers; for ignored outcomes (`ORDER_NOT_FOUND`, `ALREADY_PAID`, `ignored` events) call `markWebhookEventProcessed`; `RECOVERY_IN_PROGRESS` → 503 `RETRY_LATER`, not marked.
- [ ] **Step 4:** Run the two test files, then `npm test` → Expected: PASS. Review Focus 1 and 2 covered.
- [ ] **Step 5: Commit** `fix(payments): atomic payment transitions, database recovery claim, additive revenue credit`

### Task 4: Database schema migration (Supabase)

**Files:**
- Create: `supabase/migrations/20261205000000_phase3_schema.sql`, `src/server/repo/migration.test.ts`
- Modify: `package.json` (add `@supabase/supabase-js@^2.120.0`, `@supabase/ssr@^0.12.7`)

**Interfaces:**
- Produces (Task 5 calls these by name; all `security definer` is NOT used — they run as the caller, `service_role`):
  - Document tables `(seq bigserial, id text primary key, data jsonb not null)`: `products`, `customers`, `events`, `agents`, `agent_actions`, `orders`, `payments`, `campaigns`, `opportunities`, `segments`, `ai_call_logs`. Lists order by `seq desc` (newest first).
  - Generated stored columns: `orders.status`, `orders.razorpay_order_id`, `orders.payment_link_id`, `orders.customer_id`, `orders.total_amount int`, `orders.ai_influenced_amount int`, `orders.is_ai_attributed boolean`; `customers.email_lower = lower(data->>'email')`; `agent_actions.agent_id`; unique index on `orders.razorpay_order_id` where not null.
  - `settings (id int primary key check (id = 1), data jsonb)`, `processed_webhook_events (id text primary key, at timestamptz default now())`, `rate_limits (key text, window_start bigint, count int, primary key (key, window_start))`, `profiles (user_id uuid primary key references auth.users on delete cascade, role text check (role in ('merchant','viewer')))`, sequence `order_number_seq`.
  - Functions (each one transaction): `patch_doc(tbl text, doc_id text, patch jsonb) returns jsonb` (whitelisted tables, `data = data || patch`, null-valued keys removed), `create_order(doc jsonb) returns jsonb` (sets `orderNumber = 'ANT-2026-' || nextval`, inserts), `log_action(doc jsonb) returns jsonb`, `credit_action(action_id text, amount int)`, `apply_payment_transition(t jsonb) returns jsonb` (`{applied, duplicate, order}`; `select … for update` on the order; semantics exactly as `PaymentTransition`), `claim_recovery(order_id text, stale_after_ms bigint) returns boolean`, `take_token(k text, lim int, window_seconds int) returns jsonb` (`{ok, retryAfterSeconds}`), `analytics_totals() returns jsonb`, `log_ai_call(doc jsonb)` (insert + keep newest 500), `reset_demo(seed jsonb)` (truncate the document tables, `processed_webhook_events`, `rate_limits`; insert each seed array **reversed** so element 0 gets the highest `seq`; set `order_number_seq` to `904 + seed orders count`; never touches `profiles`/`auth`).
  - Security: `alter table … enable row level security` on every table (no policies → anon/authenticated see nothing); `grant usage on schema public to service_role`; `grant select, insert, update, delete on all tables in schema public to service_role`; `grant usage, select on all sequences in schema public to service_role`; `revoke execute on all functions in schema public from public, anon, authenticated`; `grant execute on all functions in schema public to service_role`.

- [ ] **Step 1: Write the failing test** `migration.test.ts` (reads the SQL file as text): every `create table` name has a matching `enable row level security`; the file contains `revoke execute on all functions in schema public from public, anon, authenticated`; every function name listed above is defined. Run → FAIL (file missing).
- [ ] **Step 2:** Write the migration. `npm install @supabase/supabase-js@^2.120.0 @supabase/ssr@^0.12.7`.
- [ ] **Step 3:** `npx vitest run src/server/repo/migration.test.ts` → PASS; `npm test` green.
- [ ] **Step 4: OWNER STEP — apply the migration.** Owner opens Supabase → SQL Editor → New query, pastes the whole file, clicks Run. Expected: "Success. No rows returned". Executor then verifies with a read-only call: `GET <url>/rest/v1/products?select=id&limit=1` with the secret key → 200 `[]`.
- [ ] **Step 5: Commit** `feat(db): Supabase schema, RLS, grants and transactional SQL functions`

### Task 5: `SupabaseRepo`, contract run against the real project, health reports storage

**Files:**
- Create: `src/server/repo/supabase.ts`, `src/server/repo/supabase.contract.test.ts`, `scripts/seed.mjs`
- Modify: `src/server/repo/index.ts`, `src/app/api/health/route.ts`, `src/app/api/read-routes.test.ts`, `package.json` (`"db:seed": "node --env-file=.env.local scripts/seed.mjs"`)

**Interfaces:**
- Consumes: Task 4 tables/functions; `runRepoContract`.
- Produces: `class SupabaseRepo implements Repo` (constructor `(url: string, secretKey: string)`; `kind: 'supabase'`); `/api/health` `data` gains `storage: 'supabase' | 'memory'`, `auth: 'enabled' | 'disabled'`, and `ai` now reports `getAiStatus()` (effective mode; Phase 1 deferred #6).

- [ ] **Step 1: Write the failing tests:** `supabase.contract.test.ts` — `describe.skipIf(process.env.SUPABASE_CONTRACT_TEST !== '1')`, `runRepoContract('supabase', …)` reading env from `.env.local` via `process.loadEnvFile('.env.local')`. In `read-routes.test.ts`: `health reports memory storage and disabled auth without keys`, `health ai field is the effective mode` (AI_MODE=live, no key → `'demo'`). Run → health tests FAIL.
- [ ] **Step 2:** Implement `SupabaseRepo`: reads `select('data')` ordered by `seq desc` (+ `.limit(200)` where the interface says); writes via `insert({id, data})`, `rpc('patch_doc')`, and the RPCs above; `getAnalytics` = `summarizeAnalytics(await rpc('analytics_totals'))`; `resetDemoData` sends the seed arrays from `src/lib/db/data.ts` + `initialSettings()` to `reset_demo`. Any Supabase error → throw `Error('[repo] <operation> failed: <message>')` (route() turns it into a 500). Wire `createRepo`. Health fields.
- [ ] **Step 2b:** `scripts/seed.mjs`: POSTs nothing itself — calls `GET ${NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'}/api/cron/reset` with `Authorization: Bearer ${CRON_SECRET}` and prints the status (works once Task 11 lands; until then document that the contract run seeds the database).
- [ ] **Step 3:** `npm test` → PASS (contract skipped). Then `SUPABASE_CONTRACT_TEST=1 npx vitest run src/server/repo/supabase.contract.test.ts` → Expected: every contract test PASS against the real project (Review Focus 5). Any difference from memory is fixed in SQL or the repo, never by weakening the contract.
- [ ] **Step 4:** `npm run lint`, `npm run build` → OK. Start `npm run dev`, `GET /api/health` → `storage: 'supabase'`; buy a product with the simulator, restart the dev server, the order is still listed by `GET /api/orders`.
- [ ] **Step 5: Commit** `feat(repo): Supabase implementation passing the shared contract; health reports storage and effective AI mode`

### Task 6: Auth core — sessions, roles, `requireRole`

**Files:**
- Create: `src/server/supabase-clients.ts`, `src/server/auth.ts`, `src/server/auth.test.ts`, `scripts/setup-auth.mjs`
- Modify: `package.json` (`"auth:setup": "node --env-file=.env.local scripts/setup-auth.mjs"`), `.env.example`

**Interfaces:**
- Produces:

```ts
// src/server/auth.ts
export type Role = 'merchant' | 'viewer';
export function isAuthEnabled(env?: NodeJS.ProcessEnv): boolean; // URL + publishable + secret key all set
export const auth: {
  /** null = signed out. Auth disabled → 'merchant'. Signed in without a profile row → 'viewer' (least privilege). */
  currentRole(): Promise<Role | null>;
};
export async function requireRole(min: Role): Promise<Role>; // 401 UNAUTHENTICATED / 403 READ_ONLY_DEMO
export const DEMO_VIEWER_EMAIL = 'demo-viewer@antara.demo';
// src/server/supabase-clients.ts
export function adminClient(): SupabaseClient;   // secret key, no session persistence
export function sessionClient(): SupabaseClient; // @supabase/ssr createServerClient with next/headers cookies()
```

- [ ] **Step 1: Write the failing tests** (`auth.test.ts`, spying `auth.currentRole`): `requireRole('viewer') allows viewer and merchant`, `requireRole('merchant') rejects a viewer with 403 READ_ONLY_DEMO`, `signed out is 401 UNAUTHENTICATED`, `isAuthEnabled is false without keys`, `auth disabled means merchant`. Run → FAIL.
- [ ] **Step 2:** Implement. `currentRole`: `sessionClient().auth.getUser()` (not `getSession` — it re-validates the token with Supabase) → `adminClient().from('profiles').select('role').eq('user_id', user.id).maybeSingle()`.
- [ ] **Step 3:** `scripts/setup-auth.mjs`: with no args — ensure the user `DEMO_VIEWER_EMAIL` exists (`auth.admin.createUser({ email, password: DEMO_VIEWER_PASSWORD, email_confirm: true })`, or update its password if it exists) and upsert `profiles(role='viewer')`; with `--merchant <email>` — find that user and upsert `role='merchant'`. Exits non-zero with a clear message if env is missing.
- [ ] **Step 4:** `npm test`, `npx tsc --noEmit`, `npm run lint` → OK.
- [ ] **Step 5: OWNER STEP — create accounts.** (a) Add `DEMO_VIEWER_PASSWORD=<long random>` to `.env.local` (executor generates one with `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"` and writes it, without printing it). (b) Owner: Supabase → Authentication → Users → Add user → their own email + a strong password, "Auto confirm" on. (c) Run `npm run auth:setup` and `npm run auth:setup -- --merchant <owner email>` → Expected: two "ok" lines.
- [ ] **Step 6: Commit** `feat(auth): Supabase sessions, merchant/viewer roles and requireRole`

### Task 7: Protect pages and APIs (the role matrix)

**Files:**
- Create: `src/middleware.ts`, `src/app/api/auth-matrix.test.ts`
- Modify: the route files named below

**Interfaces:**
- Consumes: `requireRole`, `auth.currentRole`, `isAuthEnabled`.

- [ ] **Step 1: Write the failing test** `auth-matrix.test.ts`: a table of `[method, route module, role, expected status]` driven by `vi.spyOn(auth, 'currentRole')`:
  - viewer+merchant GET 200, signed-out 401: `agents`, `agents/activity`, `analytics/overview`, `analytics/insights`, `campaigns`, `customers`, `opportunities`, `orders` (list), `payments` (list), `ai/logs/[id]`, `settings` (GET).
  - merchant 2xx, viewer 403 `READ_ONLY_DEMO`, signed-out 401, and **store unchanged after the 403**: `products` POST, `products/[id]` DELETE, `settings` PATCH, `campaigns/[id]` PATCH, `ai/recovery` POST, `demo/reset` POST.
  - public (signed-out OK): `products` GET, `products/[id]` GET, `orders/[id]` GET, `health` GET, `demo/run` POST, `ai/chat` POST.
  Run → FAIL.
- [ ] **Step 2:** Add `await requireRole('viewer' | 'merchant')` as the first line inside each listed handler. `middleware.ts`: matcher `['/dashboard/:path*']`; when `isAuthEnabled()`, `createServerClient` on the request/response cookies, `getUser()`; no user → redirect to `/login?next=<path>`.
- [ ] **Step 3:** `npx vitest run src/app/api/auth-matrix.test.ts`, then `npm test` → PASS (Review Focus 3). Existing route tests still pass because auth is disabled without keys.
- [ ] **Step 4: Commit** `feat(auth): role checks on every merchant API and login redirect for the dashboard`

### Task 8: Login page, demo button and viewer UI

**Files:**
- Create: `src/app/login/page.tsx`, `src/app/api/auth/login/route.ts`, `src/app/api/auth/demo/route.ts`, `src/app/api/auth/signout/route.ts`, `src/app/api/auth/me/route.ts`, `src/lib/api/useRole.ts`, `src/app/api/auth-routes.test.ts`
- Modify: `src/components/layout/Navbar.tsx` (dashboard mode: "Demo · read-only" badge for viewers, Sign out), `src/app/dashboard/settings/page.tsx`, `src/app/dashboard/products/page.tsx`, `src/app/dashboard/campaigns/page.tsx`, `src/components/common/DemoBanner.tsx`, `src/app/demo/page.tsx`

**Interfaces:**
- Produces: `POST /api/auth/login {email,password}` → `{ data: { role } }` or 401 `INVALID_CREDENTIALS`; `POST /api/auth/demo` → signs in as `DEMO_VIEWER_EMAIL` with `DEMO_VIEWER_PASSWORD` on the server → `{ data: { role: 'viewer' } }`; `POST /api/auth/signout`; `GET /api/auth/me` → `{ data: { role: Role | null, authEnabled: boolean } }`. `useRole(): { role: Role | null; authEnabled: boolean; loading: boolean }`. Login and demo routes are in rate-limit group `auth` (wired in Task 9). With auth disabled, login/demo answer 404 `AUTH_DISABLED`.

- [ ] **Step 1: Write the failing tests** (`auth-routes.test.ts`, Supabase calls stubbed via `vi.spyOn` on the client factory): `demo login never returns or logs the viewer password` (response body and `console` spies contain no `DEMO_VIEWER_PASSWORD` value), `me reports authEnabled false without keys`, `login rejects a missing password with 400`. Run → FAIL.
- [ ] **Step 2:** Implement routes; `login/page.tsx` per the spec sketch (email, password, Sign in, divider, "Try the demo (read-only)"); after success `router.replace(next ?? '/dashboard')`.
- [ ] **Step 3:** Viewer UI: write controls `disabled` with `title="Read-only demo"` when `role === 'viewer'`; Reset buttons in `DemoBanner` and `/demo` render only when `role === 'merchant'` or `!authEnabled`.
- [ ] **Step 4:** `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build` → OK. Manual: signed out `/dashboard` → `/login`; demo button → dashboard with badge; AI switch disabled; owner login → enabled.
- [ ] **Step 5: Commit** `feat(auth): login page, read-only demo login and viewer-aware dashboard`

### Task 9: Rate limiting and the shared Gemini budget

**Files:**
- Create: `src/server/rate-limit.ts`, `src/server/rate-limit.test.ts`
- Modify: public POST routes (list below), `src/server/ai/budget.ts`, `src/server/ai/decision.ts`, `src/lib/agents/analystAgent.ts`, `src/components/storefront/AiAssistant.tsx`, budget/decision tests

**Interfaces:**
- Produces:

```ts
export type RateLimitGroup = 'ai' | 'checkout' | 'scenario' | 'auth' | 'public';
export const RATE_LIMITS: Record<RateLimitGroup, number>; // ai 10, checkout 20, scenario 5, auth 10, public 60 (per 60 s)
export function clientIp(req: Request): string;            // first x-forwarded-for entry, else 'unknown'
export async function enforceRateLimit(req: Request, group: RateLimitGroup): Promise<void>; // throws HttpError(429,'RATE_LIMITED') with retryAfterSeconds
// budget.ts (now async, shared across instances)
export async function takeBudget(): Promise<boolean>;      // repo.takeToken('gemini:global', limit(), 60)
```

- `HttpError` gains optional `headers?: Record<string,string>`; `fail()`/`route()` send them (`Retry-After`).

- [ ] **Step 1: Write the failing tests:** `rate-limit.test.ts` — `the 11th AI call in a minute is 429 with Retry-After`, `different IPs have separate limits`, `groups are separate`; route-level: `chat answers 429 RATE_LIMITED after 10 quick messages`, `webhook is never rate limited` (100 posts → none 429); `decision.test.ts` — `a retry takes a second budget token` (limit 1, first attempt 503 → second attempt not made, `fallbackReason 'budget_exceeded'`) (Phase 2 deferred #5); `analyst.test.ts` — `concurrent insight requests share one Gemini call` (Phase 2 deferred #4). Run → FAIL.
- [ ] **Step 2:** Implement and apply: `ai` → `ai/chat`, `ai/recommend`, `ai/analyze-intent`, `ai/growth-action`; `checkout` → `payments/create-order`, `payments/verify`, `payments/simulate`, `cart/quote`; `scenario` → `demo/run`; `auth` → `auth/login`, `auth/demo`; `public` → `events`, `bundles`. `runDecision` takes a budget token before every attempt. Analyst keeps the pending promise for the current cache key and returns it to concurrent callers. `AiAssistant` shows "You're sending messages quickly — please wait a few seconds." on `RATE_LIMITED`.
- [ ] **Step 3:** `npm test` → PASS.
- [ ] **Step 4: Commit** `feat(security): cross-instance rate limits on public routes; Gemini budget shared and counted per attempt`

### Task 10: Simulated orders under Razorpay test keys

**Files:**
- Modify: `src/lib/razorpay/index.ts`, `src/server/demo.ts`, `src/server/payments.ts` (`createCheckout`), `src/lib/demo/scenario.ts`, `src/app/api/payments/simulate/route.ts`, `src/app/api/payments/verify/route.ts`, `src/lib/tools/index.ts` + `src/lib/agents/recoveryAgent.ts` (pass `simulated` to link creation), `src/app/dashboard/orders/page.tsx`, `src/app/dashboard/payments/page.tsx`, `.env.example`
- Test: `src/lib/razorpay/razorpay.test.ts`, `src/app/api/payment-routes.test.ts`, `src/lib/demo/scenario.test.ts`

**Interfaces:**
- Produces: `RazorpayService.isRealMoney(): boolean` (`RAZORPAY_KEY_ID` starts with `rzp_live_`); `RazorpayService.createOrder(amount, receipt, notes, opts?: { simulated?: boolean })`, `createPaymentLink(input & { simulated?: boolean })`, `verifySignature(orderId, paymentId, signature, opts?: { simulated?: boolean })`, `signForSimulation(orderId, paymentId)` — simulated calls always use the demo path/secret regardless of keys. `createCheckout(input & { simulated?: boolean })` stores `order.simulated = simulated || RazorpayService.getMode() === 'demo'`.

- [ ] **Step 1: Write the failing tests:** `with rzp_test_ keys the growth and recovery scenarios still run` (env stubbed to test keys, fetch spy → no call to `api.razorpay.com`, scenario orders `simulated: true`); `assertSimulatorAvailable blocks only rzp_live_ keys`; `the simulator refuses a real (non-simulated) order` → `/api/payments/simulate` 403 `NOT_SIMULATED` (Review Focus 4); `verify accepts a simulated order signed by the simulator under test keys`. Run → FAIL.
- [ ] **Step 2:** Implement; payments for simulated orders carry `simulated: true` (Task 3 transitions already copy it). Dashboard orders and payments rows show a grey "Simulated" pill when `simulated`.
- [ ] **Step 3:** `npm test` → PASS.
- [ ] **Step 4: Commit** `feat(payments): simulated demo orders coexist with Razorpay test keys`

### Task 11: Nightly reset cron

**Files:**
- Create: `src/app/api/cron/reset/route.ts`, `src/app/api/cron/reset.test.ts`, `vercel.json`
- Modify: `.env.example` (`CRON_SECRET`)

**Interfaces:**
- Produces: `GET /api/cron/reset` (Vercel cron sends GET; the spec's "POST" is corrected here — ruling) → `{ data: { reset: true } }`; requires `Authorization: Bearer ${CRON_SECRET}`; missing `CRON_SECRET` env or wrong header → 401 `UNAUTHORIZED`. `vercel.json`: `{ "crons": [{ "path": "/api/cron/reset", "schedule": "30 21 * * *" }] }`.

- [ ] **Step 1: Write the failing tests:** `rejects a missing or wrong secret` (401, data unchanged), `rejects every request when CRON_SECRET is unset`, `resets orders to the seed and keeps settings defaults`. Run → FAIL.
- [ ] **Step 2:** Implement (calls `repo.resetDemoData()`); generate `CRON_SECRET` into `.env.local` (not printed). `npm run db:seed` now works locally against the dev server.
- [ ] **Step 3:** `npm test` → PASS.
- [ ] **Step 4: Commit** `feat(ops): nightly demo reset via Vercel cron`

### Task 12: Deploy docs, env, CI and the Vercel deployment

**Files:**
- Create: `docs/DEPLOY.md`
- Modify: `.env.example` (Supabase section no longer says "Phase 2"; add `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `DEMO_VIEWER_PASSWORD`, `CRON_SECRET`; new demo-tools rule), `README.md` (setup + architecture paragraph on repo/auth/limits), `.github/workflows/ci.yml` (drop `NEXT_PUBLIC_RAZORPAY_KEY_ID` if unused — `grep -rn NEXT_PUBLIC_RAZORPAY_KEY_ID src` empty; build with no Supabase env)

- [ ] **Step 1:** Write `docs/DEPLOY.md`: Supabase (create project, run migration in SQL editor, keys) → accounts (`npm run auth:setup`, merchant) → Vercel (import GitHub repo, env vars list, deploy) → seed (`npm run db:seed` against the Vercel URL) → Razorpay test webhook (`<url>/api/webhooks/razorpay`, events `payment.captured`, `payment.failed`, `payment_link.paid`, secret) → troubleshooting.
- [ ] **Step 2:** `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build` → OK. Commit `docs: deployment guide, environment and CI for Phase 3`.
- [ ] **Step 3: OWNER STEP — Vercel.** Owner signs in at vercel.com with GitHub, imports `fwnishaant/Antara`, adds the env vars from `docs/DEPLOY.md` (executor lists the names; owner pastes values from `.env.local`), deploys. Then owner gets Razorpay **test** keys (dashboard.razorpay.com → Settings → API Keys, Test mode) and adds them + a webhook secret in Vercel, creates the webhook in Razorpay, redeploys.
- [ ] **Step 4:** Executor: `npm run db:seed` against the Vercel URL → 200; `GET <url>/api/health` → `storage: 'supabase'`, `auth: 'enabled'`, payments mode `live` (test keys).
- [ ] **Step 5: Owner acceptance** — the spec's 7 steps on the deployed URL.

---

## Owner Acceptance (deployed URL, after Task 12)

As in the spec: 1 real Razorpay test checkout survives a redeploy (no "Simulated" tag) · 2 signed-out `/dashboard` → `/login` · 3 "Try the demo" → read-only badge, write controls disabled, crafted write → 403 · 3b signed-out scenario run works, orders tagged "Simulated", no reset button · 4 merchant login → everything works · 5 15 quick chat messages → friendly slow-down message · 6 after the nightly run (or a manual `npm run db:seed`) → clean seed, both logins still work.
