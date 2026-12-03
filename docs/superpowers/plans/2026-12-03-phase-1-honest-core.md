# Phase 1 — Honest Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every flow in Antara real: one server-side store, server-computed prices, always-verified Razorpay signatures, idempotent payment lifecycle, and pages that read data through APIs.

**Architecture:** The in-memory `AntaraStore` becomes a server-only `globalThis` singleton. Business logic moves into `src/server/*` (pricing, customers, payments, http helpers). API routes are thin: validate with zod → call a server function → return `{ data }` or `{ error }`. Client pages fetch through `src/lib/api/*` (SWR, 4 s polling). Demo mode runs the *same* code paths as live mode; only the Razorpay network call is replaced by a server-signed simulator.

**Tech Stack:** Next.js 14.2 App Router, TypeScript 5, zod 3, vitest 2 (new), swr 2 (new), server-only (new), Razorpay Orders / Payment Links API + checkout.js.

**Spec:** `docs/superpowers/plans/2026-12-03-antara-roadmap.md` (Phase 1 section)

## Global Constraints

- Node 20; Next 14.2; no new runtime deps beyond `swr`, `server-only`; dev deps beyond `vitest` need justification in the commit message.
- Money is **integer rupees** inside the app; convert to paise (`× 100`) only at the Razorpay boundary.
- Demo mode must work with **zero** env vars set.
- Signature verification is **never** skipped; demo mode signs with the demo secret on the server.
- No secret (`RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, AI keys) may be imported by a `'use client'` module.
- New/touched API routes respond `{ data: T }` on success and `{ error: { code: string; message: string } }` on failure; unknown errors return 500 with message `"Internal error"` (never `err.message`).
- AI routes under `src/app/api/ai/*` keep their current response shape (Phase 2 owns them) except where a task says otherwise.
- Commit after every task; messages in Conventional Commits style ending with the Co-Authored-By line.

## Review Focus

1. **Same payment confirmed twice** (client `/verify` and webhook `payment.captured` both arrive, in either order) → exactly one completed order, one payment record, attribution counted once. Test owned by Task 7.
2. **Tampered cart** (unknown product, quantity 0 / 11 / 2.5, client-sent price, partial bundle claiming discount) → 400 or no discount; the charged amount always equals the server's price. Tests owned by Task 4.
3. **Simulator called while live Razorpay keys are configured** → 403, nothing created. Test owned by Task 8.
4. **Webhook with missing/wrong signature or malformed JSON, or a replayed event id** → 400 / ignored, no state change. Tests owned by Task 8.
5. **Browser holding the old cart format** (`[{ product: {...}, quantity }]` in `localStorage.antara_cart`) or garbage JSON → cart is migrated or cleared, never crashes. Test owned by Task 9.

---

## File Map

| File | Responsibility |
|---|---|
| `vitest.config.ts` | Test runner config, `@/` alias, `server-only` stub |
| `src/test/server-only-stub.ts` | Empty module so tests can import server files |
| `src/lib/db/store.ts` | (modify) globalThis singleton, new lookup/update methods |
| `src/server/http.ts` | `ok`, `fail`, `HttpError`, `parseJson`, `route` wrapper |
| `src/server/pricing.ts` | `priceCart`, `buildBundle`, `PricingError` |
| `src/server/customers.ts` | `upsertCustomer` |
| `src/server/payments.ts` | checkout + payment lifecycle state machine |
| `src/lib/razorpay/index.ts` | (modify) always-HMAC verification, simulator signing, no fake fallback in live mode |
| `src/lib/api/client.ts` | `apiGet`, `apiSend`, `ApiError` |
| `src/lib/api/hooks.ts` | `useApi` SWR hook |
| `src/lib/cart.ts` | `readCart`, `writeCart`, `CartLine` (browser cart persistence) |
| `src/lib/session.ts` | `getSessionId()` anonymous browser session |
| `src/app/api/**` | thin routes (listed per task) |
| `src/app/**/page.tsx` | migrated off `store` |

---

### Task 1: Test harness + server-side store singleton

**Files:**
- Create: `vitest.config.ts`, `src/test/server-only-stub.ts`, `src/lib/db/store.test.ts`
- Modify: `package.json` (scripts `test`, `test:watch`; devDep `vitest@^2`; deps `server-only`, `swr@^2`), `src/lib/db/store.ts`, `src/types/index.ts`, `.github/workflows/ci.yml` (add `npm test` step after type-check)

**Interfaces:**
- Produces (on `store`):
  - `getActionById(id: string): AgentAction | undefined`
  - `getOrderById(id: string): Order | undefined`
  - `getOrderByRazorpayOrderId(rzpOrderId: string): Order | undefined`
  - `getOrderByPaymentLinkId(linkId: string): Order | undefined`
  - `updateOrder(id: string, updates: Partial<Order>): Order` (throws `Error('Order not found')`)
  - `findCustomerByEmail(email: string): Customer | undefined` (case-insensitive)
  - `addCustomer(c: Omit<Customer, 'id'>): Customer` (id `cust_<timestamp36><rand>`)
  - `hasProcessedWebhookEvent(eventId: string): boolean` / `markWebhookEventProcessed(eventId: string): void`
- Produces (types): `Order.paymentLinkId?: string`; `Order.status` gains no new values (`'pending'` already exists).
- Behaviour change: `createOrder` emits `ORDER_COMPLETED` only when the new order's status is `'completed'` or `'recovered'`.

- [ ] **Step 1: Install and configure vitest**

`npm i -D vitest@^2 && npm i server-only swr@^2`. `vitest.config.ts`: `environment: 'node'`, `resolve.alias` `{ '@': <abs>/src, 'server-only': <abs>/src/test/server-only-stub.ts }`, `include: ['src/**/*.test.ts']`.

- [ ] **Step 2: Write failing store tests** (`src/lib/db/store.test.ts`)

```ts
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('store singleton', () => {
  it('returns the same instance after module reload', async () => {
    const a = (await import('@/lib/db/store')).store;
    vi.resetModules();
    const b = (await import('@/lib/db/store')).store;
    expect(b).toBe(a);
  });
});

describe('store orders', () => {
  let store: typeof import('@/lib/db/store').store;
  beforeEach(async () => { store = (await import('@/lib/db/store')).store; store.resetDemoData(); });

  it('pending orders do not emit ORDER_COMPLETED', () => {
    const before = store.getEvents().length;
    store.createOrder({ customerId: 'c', customerName: 'C', items: [], totalAmount: 100, baseAmount: 100,
      aiInfluencedAmount: 0, status: 'pending', paymentMethod: 'Razorpay UPI', isAiAttributed: false,
      razorpayOrderId: 'order_x' });
    expect(store.getEvents().length).toBe(before);
    expect(store.getOrderByRazorpayOrderId('order_x')?.status).toBe('pending');
  });

  it('updateOrder throws for unknown id', () => {
    expect(() => store.updateOrder('nope', { status: 'completed' })).toThrow('Order not found');
  });

  it('webhook event ids are remembered', () => {
    expect(store.hasProcessedWebhookEvent('evt_1')).toBe(false);
    store.markWebhookEventProcessed('evt_1');
    expect(store.hasProcessedWebhookEvent('evt_1')).toBe(true);
  });

  it('findCustomerByEmail is case-insensitive', () => {
    const c = store.addCustomer({ ...store.getCustomers()[0], email: 'A@B.com' } as any);
    expect(store.findCustomerByEmail('a@b.COM')?.id).toBe(c.id);
  });
});
```

- [ ] **Step 3: Run** `npx vitest run src/lib/db/store.test.ts` → FAIL (methods missing / instances differ).

- [ ] **Step 4: Implement in `store.ts`**

Export via `const g = globalThis as unknown as { __antaraStore?: AntaraStore }; export const store = g.__antaraStore ??= new AntaraStore();`. Add the methods above; processed webhook ids in a `Set<string>` cleared by `resetDemoData`. Do **not** add `import 'server-only'` yet (pages still import the store until Task 11).

- [ ] **Step 5: Run** `npm test` → PASS; `npm run type-check` → no errors.

- [ ] **Step 6: Commit** — `chore: add vitest harness and server-side store singleton` (include the pending `.gitignore` change).

---

### Task 2: HTTP helpers + read APIs + client data layer

**Files:**
- Create: `src/server/http.ts`, `src/server/http.test.ts`, `src/lib/api/client.ts`, `src/lib/api/hooks.ts`
- Create routes (GET): `src/app/api/products/route.ts`, `src/app/api/products/[id]/route.ts`, `src/app/api/customers/route.ts` (returns `{ customers, segments }`), `src/app/api/orders/route.ts`, `src/app/api/payments/route.ts`, `src/app/api/campaigns/route.ts`, `src/app/api/opportunities/route.ts`, `src/app/api/settings/route.ts`
- Modify: `src/app/api/agents/route.ts`, `src/app/api/agents/activity/route.ts`, `src/app/api/analytics/overview/route.ts` (adopt `{ data }`)
- Test: `src/app/api/read-routes.test.ts`

**Interfaces:**
- Produces (`src/server/http.ts`):
  - `class HttpError extends Error { constructor(status: number, code: string, message: string) }`
  - `ok<T>(data: T, status = 200): NextResponse`
  - `fail(status: number, code: string, message: string): NextResponse`
  - `parseJson<T>(req: Request, schema: z.ZodType<T>): Promise<T>` — throws `HttpError(400,'INVALID_JSON',…)` or `HttpError(400,'VALIDATION_FAILED', <first zod issue path: message>)`
  - `route<A extends unknown[]>(handler: (...args: A) => Promise<NextResponse>)` — maps `HttpError` → its status/code, `PricingError` (Task 4) → 400 with its code, anything else → `console.error` + 500 `INTERNAL`/`"Internal error"`.
- Produces (`src/lib/api/client.ts`): `class ApiError extends Error { status: number; code: string }`, `apiGet<T>(path: string): Promise<T>`, `apiSend<T>(path: string, method: 'POST'|'PATCH'|'DELETE', body?: unknown): Promise<T>` — both unwrap `{ data }` and throw `ApiError` on `{ error }`.
- Produces (`src/lib/api/hooks.ts`): `useApi<T>(path: string | null, opts?: { refreshMs?: number }): { data: T | undefined; error: ApiError | undefined; isLoading: boolean; mutate: () => Promise<unknown> }` — default `refreshMs` 4000.
- Response payloads: products → `Product[]`; product by id → `Product` or 404 `NOT_FOUND`; customers → `{ customers: Customer[]; segments: CustomerSegment[] }`; orders → `Order[]`; payments → `PaymentTransaction[]`; campaigns → `Campaign[]`; opportunities → `GrowthOpportunity[]`; settings → `SystemSettings`; agents → `AgentInfo[]`; activity → `{ actions: AgentAction[]; events: CommerceEvent[] }`; analytics overview → `{ analytics: AnalyticsSummary; insights: <AnalystAgent result> }`.

- [ ] **Step 1: Write failing tests** — `http.test.ts`: `route` turns `new HttpError(404,'NOT_FOUND','x')` into status 404 body `{ error: { code: 'NOT_FOUND', message: 'x' } }`; a thrown `Error('secret detail')` becomes 500 whose body does **not** contain `secret detail`; `parseJson` with body `"{"` → 400 `INVALID_JSON`; with `{}` against `z.object({ a: z.string() })` → 400 `VALIDATION_FAILED`. `read-routes.test.ts`: `GET` of products returns 200 and `data.length === store.getProducts().length`; product `[id]` with `prod_1` returns that product, with `nope` returns 404.
- [ ] **Step 2: Run** `npm test` → FAIL (modules missing).
- [ ] **Step 3: Implement** helpers, client, hook, and routes. Every route file exports `export const dynamic = 'force-dynamic'`.
- [ ] **Step 4: Run** `npm test` → PASS; `npm run type-check` → clean.
- [ ] **Step 5: Commit** — `feat(api): add read endpoints, response envelope and client data layer`

---

### Task 3: Mutation APIs (validated)

**Files:**
- Modify: `src/app/api/products/route.ts` (+POST), `src/app/api/products/[id]/route.ts` (+DELETE), `src/app/api/settings/route.ts` (+PATCH)
- Create: `src/app/api/campaigns/[id]/route.ts` (PATCH), `src/app/api/events/route.ts` (POST), `src/app/api/demo/reset/route.ts` (POST)
- Test: `src/app/api/mutation-routes.test.ts`

**Interfaces:**
- POST `/api/products` body `{ name: string(2..120); description: string(..1000); price: int 1..10_000_000; category: Product['category']; image: url; inventory: int 0..100000; tags?: string[] }` → 201 `Product` (id `prod_<timestamp36>`, defaults: rating 0, reviewsCount 0, related/complementary `[]`).
- DELETE `/api/products/[id]` → 200 `{ id }` or 404.
- PATCH `/api/settings` body `Partial<Pick<SystemSettings,'aiMode'|'autonomyLevel'|'merchantName'|'storeName'>>` (strict) → `SystemSettings`.
- PATCH `/api/campaigns/[id]` body `{ status: Campaign['status'] }` → `Campaign` or 404.
- POST `/api/events` body `{ type: ClientEventType; sessionId: string(8..64); customerId?: string; metadata?: Record<string, string|number|boolean|string[]> }` where `ClientEventType = 'PRODUCT_VIEWED'|'SEARCH_PERFORMED'|'PRODUCT_ADDED_TO_CART'|'CHECKOUT_STARTED'|'AI_RECOMMENDATION_SHOWN'|'AI_BUNDLE_ACCEPTED'` → 201 `{ id }`. `customerId` defaults to `'guest'`.
- POST `/api/demo/reset` → `{ reset: true }`; 403 `DEMO_DISABLED` when `DEMO_MODE === 'false'`.

- [ ] **Step 1: Write failing tests** — settings PATCH `{ aiMode: 'x' }` → 400; `{ autonomyLevel: 3 }` → 200 and `store.getSettings().autonomyLevel === 3`; events POST `{ type: 'ORDER_COMPLETED', sessionId: 'sess_12345678' }` → 400 (client cannot forge server events); valid `PRODUCT_VIEWED` → 201 and event appears first in `store.getEvents()`; product POST with `price: -1` → 400; DELETE unknown → 404; demo reset with `DEMO_MODE='false'` (`vi.stubEnv`) → 403.
- [ ] **Step 2: Run** `npm test` → FAIL.
- [ ] **Step 3: Implement** routes using `route` + `parseJson`.
- [ ] **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit** — `feat(api): add validated mutation endpoints`

---

### Task 4: Server pricing + AI bundle endpoint

**Files:**
- Create: `src/server/pricing.ts`, `src/server/pricing.test.ts`, `src/app/api/bundles/route.ts`

**Interfaces:**
- Produces (`src/server/pricing.ts`):
  - `export const BUNDLE_DISCOUNT_PCT = 15;` `export const MAX_LINE_QTY = 10;`
  - `CartLineInput { productId: string; quantity: number; bundleActionId?: string }` — declared in `src/types/index.ts` (shared with browser code), imported by `pricing.ts`
  - `interface PricedLine { product: Product; quantity: number; unitPrice: number; lineTotal: number; bundleActionId?: string; aiInfluenced: boolean }`
  - `interface PricedCart { lines: PricedLine[]; subtotal: number; discount: number; total: number; baseAmount: number; aiInfluencedAmount: number; aiActionId?: string }`
  - `interface PricingDeps { getProduct(id: string): Product | undefined; getAction(id: string): AgentAction | undefined }`
  - `class PricingError extends Error { code: 'EMPTY_CART' | 'UNKNOWN_PRODUCT' | 'INVALID_QUANTITY' | 'OUT_OF_STOCK' }`
  - `priceCart(lines: CartLineInput[], deps: PricingDeps): PricedCart`
  - `buildBundle(primaryId: string, deps: { getProduct; getProducts(): Product[] }): { primary: Product; companions: Product[] }` — companions = `primary.complementaryProductIds` that exist and have `inventory > 0`, max 2; if none, the 2 highest-rated in-stock products of a different category.
- Pricing rules (the algorithm the tests pin):
  1. Empty → `EMPTY_CART`. Duplicate `productId`s are merged (quantities summed, keep first `bundleActionId`). Quantity must be an integer 1..`MAX_LINE_QTY` after merge → else `INVALID_QUANTITY`. Unknown id → `UNKNOWN_PRODUCT`. Quantity > `inventory` → `OUT_OF_STOCK`.
  2. A bundle action is **valid** iff `getAction(id)` exists, `actionType === 'bundle_recommendation'`, and **every** id in `action.metadata.productIds` is present in the cart tagged with that `bundleActionId`.
  3. Lines of a valid bundle get `unitPrice = Math.round(price × (100 − 15) / 100)`; all others `unitPrice = price`. Tags of an invalid bundle are ignored (no discount, not AI-influenced).
  4. `aiInfluenced` = line belongs to a valid bundle **and** `productId !== action.metadata.primaryProductId`.
  5. `subtotal = Σ price × qty`; `total = Σ lineTotal`; `discount = subtotal − total`; `aiInfluencedAmount = Σ lineTotal where aiInfluenced`; `baseAmount = total − aiInfluencedAmount`; `aiActionId` = the first valid bundle's id.
- POST `/api/bundles` body `{ productId: string; sessionId: string }` → logs an `AgentAction` (`agentId 'growth-agent'`, `actionType 'bundle_recommendation'`, `status 'executed'`, `metadata: { productIds: [primary, ...companions], primaryProductId, discountPct: 15 }`, `expectedRevenue` = Σ companion prices) and returns `{ actionId: string; primary: Product; companions: Product[]; totalBefore: number; bundlePrice: number }` where `bundlePrice` equals `priceCart` of the full bundle.

- [ ] **Step 1: Write failing tests** with in-memory deps (products `p1` ₹1000 primary, `p2` ₹500, `p3` ₹333, inventory 5; action `a1` bundle `[p1,p2,p3]` primary `p1`):
  - no bundle: `[{p1,1}]` → total 1000, discount 0, aiInfluencedAmount 0, aiActionId undefined.
  - full bundle tagged `a1` → unit prices 850, 425, 283; total 1558; discount 275; aiInfluencedAmount 708; baseAmount 850; aiActionId `'a1'`.
  - partial bundle (`p1`,`p2` tagged `a1`, `p3` missing) → total 1500, aiInfluencedAmount 0.
  - tag with unknown action `zzz` → no discount.
  - `quantity: 0`, `11`, `2.5` → `INVALID_QUANTITY`; `[{p1,6},{p1,5}]` → `INVALID_QUANTITY` (merged 11).
  - quantity 6 with inventory 5 → `OUT_OF_STOCK`; unknown id → `UNKNOWN_PRODUCT`; `[]` → `EMPTY_CART`.
  - `buildBundle('p1')` uses complementary ids; out-of-stock complementary is skipped.
- [ ] **Step 2: Run** `npx vitest run src/server/pricing.test.ts` → FAIL.
- [ ] **Step 3: Implement** `pricing.ts` and the bundles route (deps bound to `store`).
- [ ] **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit** — `feat(pricing): server-side cart pricing with verifiable AI bundle discounts`

---

### Task 5: Razorpay service hardening

**Files:**
- Modify: `src/lib/razorpay/index.ts`
- Test: `src/lib/razorpay/razorpay.test.ts`

**Interfaces:**
- Produces (`RazorpayService` statics):
  - `getMode(): 'live' | 'demo'` — `'live'` iff key id starts with `rzp_test_` or `rzp_live_`, does not contain `demo`, and secret is set.
  - `getPublicKeyId(): string`
  - `createOrder(amountRupees: number, receipt: string, notes?: Record<string,string>)` — in live mode a non-2xx or network error **throws** `HttpError(502,'RAZORPAY_UNAVAILABLE', …)`; demo mode returns the simulated order (id `order_demo_<rand>`).
  - `createPaymentLink(input: { amountRupees: number; customer: { name: string; email: string; contact: string }; description: string; referenceId: string; notes?: Record<string,string> })` — same live/demo rule; demo `short_url` `${NEXT_PUBLIC_APP_URL}/pay/<linkId>`-style is **not** required; keep `https://rzp.io/l/<id>` but id prefixed `plink_demo_`.
  - `verifySignature(orderId: string, paymentId: string, signature: string): boolean` — always HMAC-SHA256(`orderId|paymentId`, key secret) compared with `crypto.timingSafeEqual` (false on length mismatch / non-hex).
  - `verifyWebhookSignature(rawBody: string, signature: string): boolean` — always HMAC with webhook secret, timing-safe.
  - `signForSimulation(orderId: string, paymentId: string): string` — throws `HttpError(403,'SIMULATOR_DISABLED',…)` when `getMode() === 'live'`.
- Secrets: in demo mode fall back to `'antara_demo_key_secret'` / `'antara_demo_webhook_secret'`. When `NODE_ENV === 'production'` and `DEMO_MODE !== 'true'` and the secret env var is missing → throw `Error('RAZORPAY_KEY_SECRET is required')` (resp. webhook).

- [ ] **Step 1: Write failing tests** (use `vi.stubEnv`): with no env, `verifySignature('o','p','bad')` → false (bypass removed); `verifySignature('o','p', signForSimulation('o','p'))` → true; wrong-length signature → false without throwing; webhook signature correct/incorrect; with `RAZORPAY_KEY_ID='rzp_test_abc'` + secret, `getMode()` → `'live'` and `signForSimulation` throws 403; live `createOrder` with `fetch` mocked to 500 rejects with code `RAZORPAY_UNAVAILABLE`; production guard throws when `NODE_ENV=production`, `DEMO_MODE` unset, no secret.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Update `src/app/api/health/route.ts` to use `RazorpayService.getMode()` instead of duplicating the check.
- [ ] **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit** — `fix(razorpay): always verify signatures, timing-safe compare, no silent fake orders in live mode`

---

### Task 6: Customer upsert

**Files:**
- Create: `src/server/customers.ts`, `src/server/customers.test.ts`

**Interfaces:**
- `export const CheckoutCustomerSchema = z.object({ name: z.string().trim().min(2).max(80), email: z.string().trim().toLowerCase().email(), phone: z.string().regex(/^[6-9]\d{9}$/) })`
- `export type CheckoutCustomer = z.infer<typeof CheckoutCustomerSchema>`
- `upsertCustomer(input: CheckoutCustomer): Customer` — existing by email → update name/phone/`lastActive`; else `store.addCustomer` with zeroed metrics, `segment: 'New Shopper'`, `priceSensitivity: 'medium'`, `intentScore: 50`.

- [ ] **Step 1: Failing tests** — same email twice (different case) returns the same id and `getCustomers().length` grows by 1 only; schema rejects phone `12345`, accepts `9876543210`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(customers): upsert checkout customers by email`

---

### Task 7: Payment lifecycle service

**Files:**
- Create: `src/server/payments.ts`, `src/server/payments.test.ts`
- Modify: `src/lib/agents/recoveryAgent.ts` (accept `{ orderId }`, pass `referenceId`/`notes.orderId` to `createPaymentLink`, return `paymentLinkId`, `paymentUrl`), `src/lib/analytics/attribution.ts` (pure: computes from the order as priced; no longer re-derives from `items[0]`)

**Interfaces:**
- Consumes: `priceCart`, `PricingDeps` (Task 4), `upsertCustomer`, `CheckoutCustomer` (Task 6), `RazorpayService` (Task 5), store methods (Task 1).
- Produces:
  - `createCheckout(input: { lines: CartLineInput[]; customer: CheckoutCustomer }): Promise<{ orderId: string; razorpayOrderId: string; amountPaise: number; currency: 'INR'; keyId: string; mode: 'live' | 'demo'; customer: CheckoutCustomer }>` — prices on server, upserts customer, creates Razorpay order (receipt = order id, notes `{ orderId }`), stores a **pending** `Order` with priced items, `baseAmount`, `aiInfluencedAmount`, `isAiAttributed = aiInfluencedAmount > 0`, `aiActionId`, `attributionType: 'bundle' | undefined`.
  - `finalizeCapturedPayment(input: { razorpayOrderId: string; razorpayPaymentId: string; method?: string }): { order: Order; alreadyProcessed: boolean }` — 404 `ORDER_NOT_FOUND` if unknown; if order already `completed`/`recovered` → return it with `alreadyProcessed: true` and change nothing; else mark `completed`, record one `PaymentTransaction`, emit `ORDER_COMPLETED` + `PAYMENT_CAPTURED`, apply attribution once, mark the bundle action `accepted` with `attributedRevenue = aiInfluencedAmount`, decrement inventory.
  - `handlePaymentFailed(input: { razorpayOrderId: string; razorpayPaymentId: string; errorCode?: string; errorDescription?: string }): Promise<{ order: Order; recovery: { paymentLinkId: string; paymentUrl: string; incentiveOffer: string; intentScore: number } }>` — marks order `failed` (unless already completed → 409 `ALREADY_PAID`), records failed payment + `PAYMENT_FAILED` event with the order's real customer, runs Recovery Agent, stores `paymentLinkId` on the order. Re-delivery for an order that already has a link returns the existing link (no second link).
  - `handlePaymentLinkPaid(input: { paymentLinkId: string; razorpayPaymentId: string }): { order: Order; alreadyProcessed: boolean }` — finds order by link id (404 otherwise); idempotent; marks `recovered`, `isAiAttributed: true`, `attributionType: 'recovery'`, `aiInfluencedAmount = totalAmount`, records captured payment with `isRecovery: true`, emits `AI_RECOVERY_SUCCESS`.

- [ ] **Step 1: Failing tests** (reset store in `beforeEach`; demo mode):
  - `createCheckout` with `[{ productId: 'prod_1', quantity: 2 }]` → pending order whose `totalAmount === 2 × prod_1.price` and `amountPaise === totalAmount × 100`.
  - **Review Focus 1:** `finalizeCapturedPayment` called twice for the same order → second returns `alreadyProcessed: true`; payments for that order count 1; `getAnalytics().totalRevenue` increases exactly once; `ORDER_COMPLETED` events for that order count 1.
  - finalize unknown razorpay order → throws `HttpError` status 404.
  - failed → order `failed`, `paymentLinkId` set, `PAYMENT_FAILED` event `customerId` equals the order's customer (not `cust_1088`); calling again returns the same `paymentLinkId`.
  - link paid → order `recovered`, `getAnalytics().recoveredRevenue` includes its total; second call `alreadyProcessed: true`.
  - failed after completed → 409.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit** — `feat(payments): idempotent server-side payment lifecycle with recovery links`

---

### Task 8: Payment + webhook routes

**Files:**
- Modify: `src/app/api/payments/create-order/route.ts`, `src/app/api/payments/verify/route.ts`, `src/app/api/webhooks/razorpay/route.ts`, `src/app/api/ai/recovery/route.ts` (stays a read-only AI preview endpoint; remove the `cust_1088`/`4299` defaults → 400 when `customerId` or `cartValue` is missing)
- Create: `src/app/api/payments/simulate/route.ts`
- Test: `src/app/api/payment-routes.test.ts`

**Interfaces:**
- POST `/api/payments/create-order` body `{ lines: CartLineInput[] (1..20); customer: CheckoutCustomer }` → `createCheckout` result. Any `amount`/`price` fields in the body are ignored (schema is strict on known keys only).
- POST `/api/payments/verify` body `{ razorpay_order_id; razorpay_payment_id; razorpay_signature }` (strings) → invalid signature 400 `INVALID_SIGNATURE`; else `{ order, alreadyProcessed }` from `finalizeCapturedPayment`.
- POST `/api/payments/simulate` body discriminated on `outcome`: `{ outcome: 'success'; razorpayOrderId }` → `{ razorpay_order_id, razorpay_payment_id: 'pay_demo_<rand>', razorpay_signature }`; `{ outcome: 'failure'; razorpayOrderId }` → `handlePaymentFailed` result; `{ outcome: 'link_paid'; paymentLinkId }` → `handlePaymentLinkPaid` result. 403 `SIMULATOR_DISABLED` in live mode.
- POST `/api/webhooks/razorpay`: read raw text; 400 `INVALID_SIGNATURE` before parsing; 400 `INVALID_JSON` on bad JSON; event id from header `x-razorpay-event-id` (fallback: sha256 of body); duplicate → 200 `{ duplicate: true }` with no state change; mark processed **after** successful handling. Events: `payment.captured` → finalize; `payment.failed` → handlePaymentFailed; `payment_link.paid` → handlePaymentLinkPaid (link id `payload.payment_link.entity.id`, payment id `payload.payment.entity.id`); others → 200 `{ ignored: true }`. Unknown order in a webhook → 200 `{ ignored: 'unknown_order' }` (Razorpay must not retry forever).

- [ ] **Step 1: Failing tests:**
  - create-order with `{ lines: [{productId:'prod_1',quantity:1}], customer, amount: 1 }` → `amountPaise === prod_1.price × 100` (client amount ignored).
  - verify with `razorpay_signature: 'valid_demo_sig'` → 400.
  - simulate success → verify with returned triple → 200 `order.status === 'completed'`.
  - **Review Focus 3:** with live env stubbed, simulate → 403 and store order count unchanged.
  - **Review Focus 4:** webhook with wrong signature → 400; correct signature + body `"{"` → 400; valid `payment.captured` delivered twice with same `x-razorpay-event-id` → second `{ duplicate: true }`, one payment record.
  - verify then webhook `payment.captured` for same order → still one payment record (Review Focus 1 through the HTTP layer).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit** — `feat(api): real Razorpay checkout routes, signed demo simulator, idempotent webhooks`

---

### Task 9: Storefront on APIs (shop, product, cart, checkout, success)

**Files:**
- Create: `src/lib/cart.ts`, `src/lib/cart.test.ts`, `src/lib/session.ts`, `src/lib/razorpay/checkout-script.ts`
- Modify: `src/app/shop/page.tsx`, `src/app/shop/product/[id]/page.tsx`, `src/app/cart/page.tsx`, `src/app/checkout/page.tsx`, `src/app/order-success/page.tsx`, `src/components/storefront/AiAssistant.tsx` (send `sessionId`; no store import)
- Create: `src/app/api/orders/[id]/route.ts` (GET single order for success page)

**Interfaces:**
- `src/lib/cart.ts`: `type CartLine = CartLineInput` (from `@/types`; client must not import `src/server/*`); `readCart(raw: string | null): CartLine[]` — `null`/invalid JSON/non-array → `[]`; legacy items `{ product: { id }, quantity }` → `{ productId: product.id, quantity }`; drops entries without a string id or with non-positive quantity; `writeCart(lines: CartLine[]): void` (localStorage key `antara_cart`); `addLines(current: CartLine[], add: CartLine[]): CartLine[]`.
- `src/lib/session.ts`: `getSessionId(): string` — reads/creates `localStorage.antara_session` (`crypto.randomUUID()`).
- `loadRazorpayCheckout(): Promise<void>` injects `https://checkout.razorpay.com/v1/checkout.js` once.
- Page behaviour:
  - Shop/product use `useApi<Product[]>('/api/products')` / `useApi<Product>('/api/products/<id>')`; views/searches POST `/api/events`.
  - Product page "Add bundle" calls POST `/api/bundles`, shows server `bundlePrice`, adds all bundle lines tagged with `actionId`.
  - Cart prices lines by joining `readCart` with `/api/products`; shows "bundle discount applied at checkout" when lines carry `bundleActionId`; growth suggestion via existing POST `/api/ai/growth-action` (adapt to its current body); **no** auto-seeded cart item.
  - Checkout: controlled name/email/phone form (demo mode prefills `Demo Shopper` / `shopper@example.com` / `9876543210`); "Pay" → POST create-order → if `mode === 'live'` open Razorpay with `{ key: keyId, order_id, amount: amountPaise, currency, prefill, handler → POST verify, modal.ondismiss → stop spinner }`, Razorpay `payment.failed` handler → show "Payment failed — preparing a recovery link" and poll `/api/orders/<id>` until `paymentLinkId` appears (set by the webhook path); if `mode === 'demo'` → POST simulate success → POST verify. "Simulate failure" button visible only in demo mode → POST simulate failure → show recovery link + "Pay via recovery link" → POST simulate link_paid → success page. Displayed total comes from the create-order response.
  - Success page loads `/api/orders/<id>` and renders server totals.

- [ ] **Step 1: Failing tests** (`cart.test.ts`, **Review Focus 5**): `readCart(null)` → `[]`; `readCart('{')` → `[]`; `readCart('{"a":1}')` → `[]`; legacy `[{"product":{"id":"prod_1","price":1},"quantity":2}]` → `[{ productId: 'prod_1', quantity: 2 }]`; entry with `quantity: 0` dropped; `addLines` merges same productId + same bundleActionId.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** `cart.ts`, then migrate pages.
- [ ] **Step 4: Verify** `npm test` PASS, `npm run type-check` clean, `npm run lint` clean; `grep -rn "lib/db/store\|lib/agents" src/app/shop src/app/cart src/app/checkout src/app/order-success src/components/storefront` → no matches.
- [ ] **Step 5: Manual check** (`npm run dev`, demo mode): add bundle on a product → cart → checkout total equals product page bundle price → pay → success page shows same total → `/dashboard/orders` lists the order within 4 s. Repeat with "Simulate failure" → recovery link → pay → order shows `recovered`.
- [ ] **Step 6: Commit** — `feat(storefront): server-priced cart and real Razorpay checkout flow`

---

### Task 10: Dashboard + demo page on APIs

**Files:**
- Modify: all `src/app/dashboard/**/page.tsx` that import `store`, `src/app/demo/page.tsx`, `src/lib/demo/scenario.ts`, `src/components/common/DemoBanner.tsx` (if it reads the store)
- Create: `src/app/api/demo/run/route.ts`, `src/lib/demo/scenario.test.ts`

**Interfaces:**
- Dashboard pages read via `useApi` endpoints from Task 2 and mutate via `apiSend` to Task 3 endpoints, then `mutate()`. `customers/page.tsx` line ~228 product lookup uses the `/api/products` list.
- `DemoScenarioRunner.runGrowthDemo(opts?: { delayMs?: number; onStep?: (s: ScenarioStep) => void }): Promise<ScenarioStep[]>` (same for `runRecoveryDemo`) — default `delayMs` 0 on the server. Both scenarios drive the real services: growth = `POST bundles` logic + `createCheckout` + `signForSimulation` + `finalizeCapturedPayment`; recovery = `createCheckout` + `handlePaymentFailed` + `handlePaymentLinkPaid`, with a demo customer `{ name: 'Demo Shopper', email: 'demo.shopper@example.com', phone: '9876543210' }`.
- POST `/api/demo/run` body `{ scenario: 'growth' | 'recovery' }` → `{ steps: ScenarioStep[] }`; 403 when `DEMO_MODE === 'false'`. The `/demo` page replays steps client-side with a 1200 ms interval.

- [ ] **Step 1: Failing test** — `runGrowthDemo()` returns 7 steps and increases `getAnalytics().aiAttributedRevenue`; `runRecoveryDemo()` returns 5 steps and increases `recoveredRevenue`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** scenario refactor, route, then migrate pages.
- [ ] **Step 4: Verify** `npm test`, type-check, lint all clean; `grep -rln "lib/db/store" src/app src/components` lists only files under `src/app/api/`.
- [ ] **Step 5: Manual check** — run both demo scenarios on `/demo`, then confirm `/dashboard` KPIs, `/dashboard/orders`, `/dashboard/payments`, `/dashboard/activity` show the new records; toggle autonomy level in Settings, reload, value persists (server-side).
- [ ] **Step 6: Commit** — `feat(dashboard): read and mutate through APIs; demo scenarios run real services`

---

### Task 11: Lock the boundary + docs

**Files:**
- Modify: `src/lib/db/store.ts`, `src/lib/razorpay/index.ts`, `src/lib/ai/provider.ts`, `src/lib/agents/*.ts`, `src/lib/tools/index.ts`, `src/server/*.ts` (add `import 'server-only';` as first line), `.env.example`, `README.md` (env + run + test sections only; full rewrite is Phase 5), `.eslintrc.json`

**Interfaces:**
- ESLint `no-restricted-imports` for files matching `src/app/**/page.tsx` and `src/components/**`: forbid `@/lib/db/*`, `@/lib/agents/*`, `@/lib/razorpay`, `@/lib/ai/*`, `@/server/*` with message `"Client code must use /api routes (src/lib/api)."`
- `.env.example`: remove unused `NEXT_PUBLIC_RAZORPAY_KEY_ID` (key id now comes from create-order response); document `DEMO_MODE`, demo-mode fallbacks, and that webhook URL is `<APP_URL>/api/webhooks/razorpay` with events `payment.captured`, `payment.failed`, `payment_link.paid`.

- [ ] **Step 1: Add guards.** Run `npm run build` → must succeed (a client import of a server-only module fails the build — that is the proof the split is real).
- [ ] **Step 2: Verify** `npm test && npm run type-check && npm run lint && npm run build` all pass.
- [ ] **Step 3: Owner acceptance run** (with the owner): fresh `npm run dev`, zero keys → full purchase, failure + recovery, demo page, dashboard reflects all. If the owner has Razorpay test keys by now: set them, repeat purchase with test card `4111 1111 1111 1111`, confirm real checkout modal and order in the Razorpay test dashboard.
- [ ] **Step 4: Commit** — `chore: enforce server/client boundary and document configuration`
- [ ] **Step 5: Push** `git push origin main` **only after the owner approves**.

---

## Interview talking points this phase earns

- "The browser never decides money. Prices, discounts and attribution are computed server-side from the catalog and a logged AI action the server can verify."
- "Payment confirmation is idempotent: the client callback and the webhook can arrive in any order or twice; there's one state transition guarded by order status plus webhook event-id dedupe."
- "Demo mode isn't a bypass — it runs the same verification code with a demo secret, so the code path recruiters see is the production one."
- "`server-only` + an ESLint import rule make the client/server boundary a build error, not a convention."
