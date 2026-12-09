# ANTARA — Autonomous AI Growth & Agentic Commerce Platform

> **"The agent between intention and action."**  
> *Track 1: AI Growth & Agentic Commerce — Razorpay AI Builder Internship 2026*

---

## 📌 Problem

Traditional online storefronts rely on static recommendation widgets, generic discount popups, and isolated chatbots that do not actively participate in transaction conversion. When a customer drops off during checkout or experiences a bank payment gateway failure, revenue is lost permanently.

## 💡 Solution

**ANTARA** is an autonomous AI agentic commerce platform that continuously monitors customer intent, executes intelligent tool actions (dynamic bundles, cross-sells, payment recovery links), and calculates exact incremental AI revenue attribution for online merchants.

---

## 🤖 5 Specialized AI Agents Architecture

Rather than relying on a single monolithic prompt, ANTARA implements a decoupled multi-agent architecture where each agent consumes commerce events and invokes specialized tools:

1. **Intent Intelligence Agent** (`IntentAgent`)
   - **Purpose**: Decodes natural language search queries, browsing behavior, and viewed products into structured JSON intent (`intent`, `confidence`, `budget`, `preferences`, `urgency`).
   - **Tools**: `searchProducts()`, `getProductDetails()`, `getCustomerHistory()`.

2. **Commerce Recommendation Agent** (`RecommendationAgent`)
   - **Purpose**: Selects optimal primary products and complementary accessories with human-readable rationales based on catalog relevance and inventory popularity.
   - **Tools**: `searchProducts()`, `recommendBundle()`.

3. **Revenue Growth Agent** (`GrowthAgent`)
   - **Purpose**: Evaluates purchase probability vs upsell likelihood to offer timely dynamic bundles (+15% AOV) and personalized cross-sells.
   - **Tools**: `calculateCartValue()`, `calculateDiscount()`, `calculateConversionProbability()`, `recommendBundle()`.

4. **Revenue Recovery Agent** (`RecoveryAgent`)
   - **Purpose**: Detects checkout payment failures and cart abandonments, deploying instant Razorpay Payment Links with personalized 15-minute priority dispatch perks.
   - **Tools**: `createPaymentLink()`, `triggerRecoveryAction()`, `logAgentAction()`.

5. **Autonomous Growth Analyst** (`AnalystAgent`)
   - **Purpose**: Continuously audits merchant conversion metrics, attributes incremental AI revenue, and generates automated growth campaigns based on stored database metrics.
   - **Tools**: `calculateExpectedRevenue()`, `logAgentAction()`.

### How the agents use Gemini (and when they don't)

Every agent decision goes through one server-side function, `runDecision()` in `src/server/ai/decision.ts`:

1. If AI is off (no `GEMINI_API_KEY`, or the Settings switch is off) or the per-minute budget is spent, the agent's **built-in rules** answer.
2. Otherwise Gemini (`gemini-3.5-flash`) is called with a **JSON schema** that only allows server-supplied options: enum values and candidate product ids. It has an 8 s timeout (3 s inside the payment-failure webhook) and one retry on 429/5xx.
3. The answer is validated with **zod**. Anything outside the contract, such as an unknown product id, a made-up incentive or an extra field, is rejected and the rules answer instead.
4. Every call is logged (prompt, model output, latency, reason for any fallback), and every decision carries `source: 'llm' | 'rules'`. The UI shows it as a **Gemini** / **Rules** badge, and the Explainability drawer shows the exact prompt and output.

**What the model may decide:** which category a chat message belongs to, which products to suggest (from candidates the server picked), which allowed incentive to offer, and the explanation text.
**What it never decides:** prices, discounts, totals, payment links, order status or attributed revenue. Those are always computed by server code, so a prompt-injection message cannot change them.

---

## 🏗 System Architecture Diagram (Mermaid)

```mermaid
flowchart TD
    Customer([Customer / Shopper]) -->|Searches & Views Products| Frontend[Next.js App Router Storefront]
    Frontend -->|Emits Commerce Event| EventSystem[Internal Event System]
    
    EventSystem --> IntentAgent[Intent Intelligence Agent]
    IntentAgent -->|Structured Intent JSON| RecommendationAgent[Commerce Recommendation Agent]
    RecommendationAgent -->|Catalog Match & Rationale| GrowthAgent[Revenue Growth Agent]
    
    GrowthAgent -->|Tool Call: recommendBundle| ToolLayer[Tool Execution Layer]
    ToolLayer -->|Dynamic Bundle Offer| Frontend
    
    Frontend -->|Checkout Order| RazorpayService[Razorpay Integration Service]
    RazorpayService -->|Create Order / Verify Sig| RazorpayAPI[Razorpay API / Test Simulator]
    
    RazorpayAPI -->|Payment Captured / Webhook| WebhookEndpoint[POST /api/webhooks/razorpay]
    WebhookEndpoint -->|Order Finalized| AttributionEngine[AI Revenue Attribution Engine]
    
    AttributionEngine -->|Attributes Incremental Rev| MerchantDashboard[Merchant Dashboard]
    MerchantDashboard --> AnalystAgent[Autonomous Growth Analyst]

    %% Payment Failure Recovery Flow
    RazorpayAPI -->|Payment Failed Event| RecoveryAgent[Revenue Recovery Agent]
    RecoveryAgent -->|Tool Call: createPaymentLink| RazorpayAPI
    RazorpayAPI -->|Recovery Payment Link| Customer
```

---

## 💳 Razorpay Integration & Recovery Flow

ANTARA integrates Razorpay for standard checkout and automated payment recovery:

1. **Standard Checkout**:
   - Frontend calls `POST /api/payments/create-order`
   - Server initializes Razorpay Order (`RazorpayService.createOrder()`)
   - Frontend completes payment -> backend verifies signature via HMAC SHA256 (`POST /api/payments/verify`)

2. **Payment Link Recovery**:
   - When a payment failure occurs (`PAYMENT_FAILED` event), `RecoveryAgent` triggers `createPaymentLink()`
   - Generates an instant Razorpay Payment Link (`https://rzp.io/l/antara_...`)
   - Webhook listener `POST /api/webhooks/razorpay` captures `payment_link.paid` and updates Recovered Revenue metrics on the Merchant Dashboard.

---

## ⚙️ Environment Variables

**No keys are needed.** With an empty `.env.local` (or none at all) ANTARA runs in demo mode: the AI agents use deterministic fallback logic, and Razorpay calls go to a built-in simulator that signs payments with a demo secret and passes them through the *same* server-side verification code used with real keys.

To use real services, copy `.env.example` to `.env.local` and fill in what you have — every variable is documented there:

| Variable | Purpose |
|---|---|
| `DEMO_MODE` | Demo tools (`/demo`, `/api/demo/*`, payment simulator) are on unless this is exactly `false` (production builds included). They are off next to real-money keys (`rzp_live_…`); with Razorpay **test** keys they keep working and their orders are tagged *Simulated*. With `DEMO_MODE=false` and no Razorpay keys, checkout answers 503. |
| `GEMINI_API_KEY` | Live Gemini decisions (free key from aistudio.google.com). AI runs only when this is set **and** the AI switch is on. |
| `GEMINI_MODEL` / `GEMINI_MAX_CALLS_PER_MINUTE` | Model id (default `gemini-3.5-flash`) and a per-minute call cap (default 20) that protects the free tier. |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Razorpay **test** keys. Real Razorpay is used only when the key id starts with `rzp_test_`/`rzp_live_` and a secret is set. The browser gets the key id from the create-order API, so there is no `NEXT_PUBLIC_` Razorpay variable. |
| `RAZORPAY_WEBHOOK_SECRET` | Must match the webhook secret in the Razorpay dashboard. With live keys and no secret, all webhooks are rejected. |
| `AI_MODE` | Starting value of the AI switch: `live` = on at startup. Change it any time in *Dashboard → Settings*. |
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` | With all three, data is stored in Supabase Postgres and `/dashboard` needs a login. Without them: in-memory data, no login. |
| `DEMO_VIEWER_PASSWORD` | Password of the shared read-only account behind the login page's *Try the demo* button (server only). |
| `CRON_SECRET` | Protects the nightly demo reset (`vercel.json`) and `npm run db:seed`. |

**Razorpay webhook setup** (only with real keys): in the Razorpay dashboard → *Settings → Webhooks*, add `<your public app URL>/api/webhooks/razorpay` with the events `payment.captured`, `payment.failed` and `payment_link.paid`. For local testing, expose port 3000 with a tunnel such as ngrok.

> Full Supabase + Vercel + Razorpay test-mode setup, step by step: [docs/DEPLOY.md](docs/DEPLOY.md).

### Storage, login and limits

- **One storage interface, two implementations** (`src/server/repo/`): Supabase Postgres when its keys are set, an in-memory store otherwise (and in every unit test). A shared contract test suite proves both behave the same; `SUPABASE_CONTRACT_TEST=1` runs it against the real project.
- **Atomic writes**: every multi-step change that must not half-happen — a payment outcome (order, payment row, stock, customer metrics, AI credit and the webhook event id), a recovery-link claim, a rate-limit token, the reset — is one Postgres function, so two Vercel instances handling the same Razorpay event cannot double count.
- **Row level security** is on for every table with no policies; only the server's secret key can read or write. The browser never queries tables.
- **Login**: Supabase Auth with cookie sessions. Roles come from a `profiles` table: `merchant` (the owner) or `viewer` (the shared demo account). Every dashboard API checks the role on the server; a viewer's write gets `403 READ_ONLY_DEMO`.
- **Rate limits** per IP per minute, counted in Postgres so they hold across instances: AI routes 10, checkout 20, demo scenarios 5, login 10, other public POSTs 60. The Razorpay webhook is never limited. The Gemini free-tier budget uses the same counter.
- **Nightly reset** at 03:00 IST (Vercel cron) puts the demo data back; login accounts are untouched.

---

## 🚀 How to Run Locally

```bash
# 1. Install Dependencies
npm install

# 2. Run Development Server
npm run dev

# 3. Open Browser
# Storefront: http://localhost:3000/shop
# Merchant Dashboard: http://localhost:3000/dashboard
# Guided Demo Control Panel: http://localhost:3000/demo
```

## 🧪 Tests and Checks

```bash
npm test             # Vitest unit + API route tests
npm run type-check   # TypeScript
npm run lint         # ESLint, including the client/server import boundary
npm run build        # Production build
```

Server-only modules (data store, agents, AI provider, Razorpay service, `src/server/*`) start with `import 'server-only'`, and an ESLint rule forbids importing them from pages and components. Browser code talks to the server only through the `/api` routes via `src/lib/api`.

---

## 🧪 Measured AI Impact, Abandoned Checkouts, Live Dashboard (Phase 4)

**Holdout experiment.** Every shopper session is put in a group by a hash of its session id:
by default 80% *treatment* (sees AI) and 20% *holdout* (never sees AI: no bundles, intent
summaries, cart suggestions, assistant or recovery links). The server enforces it: AI routes
answer a holdout session with `{ arm: 'holdout' }` instead of calling the model, and a failed or
abandoned holdout checkout gets no recovery link. *Dashboard → Experiment* compares conversion
and average order value between the groups, with 95% confidence intervals (Wald for conversion,
Welch for order value), and says "not enough data" until each group has at least 100 sessions and
10 conversions. The merchant can change the holdout share (0–50%) and restart, which reshuffles
everyone and starts the numbers from zero.

*Honest limitation:* a demo store gets very little real traffic, so real results will usually read
"not enough data". **Simulate 200 shoppers** adds synthetic sessions with assumed rates (4.5% vs
3.5% conversion). They are stored marked `simulated`, left out of the numbers unless
"Include simulated traffic" is on, and labelled whenever they are shown. They are not results.

**Abandoned cart = abandoned checkout.** Carts live in the shopper's browser, so the server first
learns about a purchase when the shopper enters their details and taps Pay (a pending order). A
pending order idle for longer than `abandonAfterMinutes` (default 30, settable 5–1440) is
abandoned: a treatment shopper gets the Recovery Agent's payment link, and a holdout shopper is
flagged and left alone. The sweep runs every ~10 minutes from a GitHub Action (Vercel's free cron
is daily only) and from a button on *Dashboard → Orders*. It handles at most 20 orders per run,
oldest first; a failure is retried on the next run.

**Live dashboard.** `GET /api/stream` is a server-sent-events stream. It polls the events table by
its insertion sequence every 2 s, pushes new activity, sends a heartbeat every 15 s and closes
after ~50 s (serverless functions cannot hold a connection forever). The browser's EventSource
reconnects with `Last-Event-ID` and resumes where it stopped. While the stream is live the
dashboard shows **Live**, pushed events appear in the activity feed at once and every widget
refreshes. The 4-second polling drops to a 60-second fallback while live.

---

## 🎯 Guided Demo Scenarios

Open `/demo` to run investor & judge demonstrations:
- **Run AI Growth Demo**: Automated 7-step walkthrough demonstrating intent decoding → bundle selection → Razorpay order → revenue attribution.
- **Simulate Failed Payment**: 5-step walkthrough simulating bank payment failure → Recovery Agent trigger → Razorpay Payment Link creation → payment recovery completion.

---

## 🛡 Security & Best Practices

- Secret keys (`RAZORPAY_KEY_SECRET`, `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DEMO_VIEWER_PASSWORD`, `CRON_SECRET`) are kept exclusively server-side and never exposed to client bundles.
- The merchant dashboard and its APIs require a Supabase login; the read-only demo role is enforced by the server, not just the UI.
- Webhook payloads are verified using HMAC SHA256 signature verification.
- Zero-config demo fallback ensures the application runs immediately without requiring paid API credentials.
