# Phase 3 — Production Foundation: final report

Plan: `docs/superpowers/plans/2026-12-05-phase-3-production-foundation.md` ·
Spec: `docs/superpowers/specs/2026-12-05-phase-3-production-foundation-design.md`
Shipped: `main` at `9662b83`, live at https://antara-nu-coral.vercel.app (Vercel project `fwnishaant/antara`).

## Status: done

All 12 tasks complete. Unit suite 305/305. Supabase live contract run 19/19.
The final review (1 Critical, 3 Important, 9 Minor) was fixed except the 8 minors deferred below.

## Live acceptance (2026-12-09)

| Check | Result | Evidence |
|---|---|---|
| Redeploy | ✅ | Production deployment `dpl_4gj88v3…` is READY on commit `9662b83`, and the domain alias points at it |
| Dashboard sidebar | ✅ code / owner-checked | Sidebar + phone link row in `src/app/dashboard/layout.tsx` (`9662b83`) |
| Razorpay env on Vercel | ✅ | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` set for production |
| Netbanking success | ✅ | Order `ord_mxfn6gn216a00a27` completed; netbanking payment captured (₹799); webhook event processed 0.1 s later |
| Netbanking failure → recovery | ✅ | Order `ord_mxfnfrm7ada5408c` failed; webhook `payment.failed` processed; real Razorpay payment link `plink_U9p2hrzwA7Z1oF` created; `recoveryStatus = done`; events PAYMENT_FAILED → AI_RECOVERY_TRIGGERED |
| Owner auth check | ✅ | Merchant + demo viewer accounts; owner browser test 7/7 |

## Rulings (decisions made during execution)

- **Storage layer (T2):** every caller now uses the async `Repo`. `getAiStatus()` became async. `pricing.ts` stays pure, and `pricing-deps.ts` preloads the catalog (one catalog read per quote). Agent helpers take the product list as a parameter. The AI log cap is 500. The old `DatabaseClient` was deleted.
- **Payments (T2/T3):** payments go through `repo.applyPaymentTransition`. The webhook event id is recorded at the failure step. A replayed `payment.failed` finishes an interrupted recovery. A recovery in progress answers 503 RETRY_LATER. A failed link creation releases the claim. A concurrent second recovery gets RECOVERY_IN_PROGRESS (409) instead of sharing a promise.
- **Auth (T7/T8):** guards are `withRole(min, handler)` inside `route()`, so the role check runs before body parsing. Login only redirects to `/dashboard` paths (no open redirect).
- **Rate limits (T9):** the Gemini budget is a fixed 60 s window in the shared counter (up to 2× the limit across a boundary). `HttpError` carries `Retry-After` on 429.
- **Demo vs real money (T10):** only `rzp_live_` keys block the demo tools. The simulator secret is per order. Simulated recovery links are never cancelled at Razorpay. With `DEMO_MODE=false` and no keys, checkout answers 503 PAYMENTS_NOT_CONFIGURED.
- **Cron (T11):** `/api/cron/reset` is GET (that is what Vercel cron sends), and the secret is compared in constant time.
- **Final-review fixes:**
  - `reset_demo` no longer restarts identity sequences.
  - Half-configured auth fails closed.
  - Recovery-link cancellation is awaited.
  - An orphan recovery link is reused or matched by `reference_id`.
  - A capture landing mid-recovery cancels the link (409 ALREADY_PAID). This was re-graded from Minor to Important because it involves money.
- **Owner-check findings:** the session bar (badge + Sign out) and the Sidebar were never rendered on dashboard pages. Both now live in `src/app/dashboard/layout.tsx`.

## Deferred minors (carry into Phase 4 backlog)

1. `claimRecovery` on an unknown order: the memory store throws 404, but Supabase returns `false` (contract gap).
2. Unlimited lists (orders/payments/customers) are silently capped at PostgREST `max-rows` 1000.
3. A failed AI-log write fails the whole AI answer. Make logging best-effort.
4. Releasing a recovery claim after a >120 s stall can clear another server's claim. Guard it by claim time.
5. `apply_payment_transition` would rewrite `data.id` if an `orderPatch` carried `id`. No caller does this today.
6. `iso_now()` is declared `stable` but calls the volatile `clock_timestamp()`.
7. Future migrations need `alter default privileges … revoke execute on functions from public, anon, authenticated`.
8. `/api/health` runs ~6 uncached DB queries per public request. Rate-limit or trim it.
9. *(new, seen in acceptance)* Failed-payment rows record `method = unknown`. The `payment.failed` payload's method (e.g. netbanking) is not saved.

## Notes for operations

- Vercel Hobby keeps runtime logs for 1 hour only. Use the database (`processed_webhook_events`, `payments`, `orders`) to audit webhooks after the fact.
- A local `npm run dev` uses the **same Supabase** as production, and with `DEMO_MODE` set locally its checkout uses the simulator. Local test orders land in the live database.
