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
| `DEMO_MODE` | Demo tools (`/demo`, `/api/demo/*`, payment simulator) are on unless this is exactly `false` (production builds included). They are always off while real Razorpay keys are configured. With `DEMO_MODE=false` and no Razorpay keys, checkout answers 503. |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` | Live LLM responses. Also switch *Dashboard → Settings → AI Agent Execution Mode* to LIVE. |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Razorpay **test** keys. Real Razorpay is used only when the key id starts with `rzp_test_`/`rzp_live_` and a secret is set. The browser gets the key id from the create-order API, so there is no `NEXT_PUBLIC_` Razorpay variable. |
| `RAZORPAY_WEBHOOK_SECRET` | Must match the webhook secret in the Razorpay dashboard. With live keys and no secret, all webhooks are rejected. |
| `AI_MODE` | Informational only (shown by `/api/health`). |
| Supabase variables | Not used yet — persistence arrives in Phase 2. |

**Razorpay webhook setup** (only with real keys): in the Razorpay dashboard → *Settings → Webhooks*, add `<your public app URL>/api/webhooks/razorpay` with the events `payment.captured`, `payment.failed` and `payment_link.paid`. For local testing, expose port 3000 with a tunnel such as ngrok.

> Data lives in server memory in Phase 1, so restarting the server resets it to the seed data.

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

## 🎯 Guided Demo Scenarios

Open `/demo` to run investor & judge demonstrations:
- **Run AI Growth Demo**: Automated 7-step walkthrough demonstrating intent decoding → bundle selection → Razorpay order → revenue attribution.
- **Simulate Failed Payment**: 5-step walkthrough simulating bank payment failure → Recovery Agent trigger → Razorpay Payment Link creation → payment recovery completion.

---

## 🛡 Security & Best Practices

- Secret keys (`RAZORPAY_KEY_SECRET`, `GEMINI_API_KEY`) are kept exclusively server-side in API routes and never exposed to client bundles.
- Webhook payloads are verified using HMAC SHA256 signature verification.
- Zero-config demo fallback ensures the application runs immediately without requiring paid API credentials.
