<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
  <img alt="Antara: conversion with AI against a holdout that never sees it, with the lift's 95% confidence interval" src="docs/assets/banner-light.svg" width="100%">
</picture>

Antara puts AI shopping agents into a store and then measures, with a live A/B holdout, whether
they actually raise conversion and order value.

[![Live demo](https://img.shields.io/badge/Live_demo-e8a33d?style=for-the-badge)](https://antara-nu-coral.vercel.app)
[![Architecture](https://img.shields.io/badge/Architecture-2a2f36?style=for-the-badge)](docs/ARCHITECTURE.md)
[![Roadmap](https://img.shields.io/badge/Roadmap-2a2f36?style=for-the-badge)](docs/ROADMAP.md)
[![CI](https://github.com/fwnishaant/Antara/actions/workflows/ci.yml/badge.svg)](https://github.com/fwnishaant/Antara/actions/workflows/ci.yml)

<table>
  <tr>
    <td width="33%" valign="top">
      <b>5 agents</b><br>
      Intent, recommendation, growth, recovery and analyst, each answering through Gemini with a rules fallback.
    </td>
    <td width="33%" valign="top">
      <b>95% interval</b><br>
      A holdout group never sees AI. Lift is reported with an always-valid interval, so checking it daily doesn't inflate false positives.
    </td>
    <td width="33%" valign="top">
      <b>0 keys</b><br>
      Clone and run: an in-memory store, simulated payments and rules instead of the model.
    </td>
  </tr>
</table>

Every experiment report also runs a split check (a sample-ratio test that flags a broken holdout), the chat
router is scored against a 30-message eval set, and an hourly job reconciles payments with Razorpay in case
a webhook was lost.

The banner's numbers come from simulated shoppers, so they show the machinery working, not a
real result. With real traffic, the same page is the one that tells a merchant whether the AI
earns its keep.

## Stack

![Next.js](https://img.shields.io/badge/Next.js_14-22272e?style=flat-square&logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React_18-22272e?style=flat-square&logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-22272e?style=flat-square&logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-22272e?style=flat-square&logo=tailwindcss&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-22272e?style=flat-square&logo=supabase&logoColor=white)
![Gemini](https://img.shields.io/badge/Gemini-22272e?style=flat-square&logo=googlegemini&logoColor=white)
![Razorpay](https://img.shields.io/badge/Razorpay-22272e?style=flat-square&logo=razorpay&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-22272e?style=flat-square&logo=vercel&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-22272e?style=flat-square&logo=vitest&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-22272e?style=flat-square&logo=githubactions&logoColor=white)

| Layer | What it uses |
|---|---|
| Interface | Next.js 14 App Router, React 18, Tailwind CSS, Recharts, Framer Motion, lucide-react, SWR |
| Server | Next.js route handlers, zod validation on every input, server-sent events for the live dashboard |
| Data | Supabase Postgres: JSON documents, SQL functions for atomic writes, row level security; an in-memory store with no keys |
| Auth | Supabase Auth (`@supabase/ssr`), merchant and read-only viewer roles, per-IP rate limits in Postgres |
| AI | Gemini API with JSON-schema output, timeouts, a retry and a rules fallback; every call logged |
| Payments | Razorpay test mode: orders, Checkout, Payment Links, signed webhooks; a built-in simulator with no keys |
| Ops | Vercel, GitHub Actions (CI and a 10-minute abandoned-checkout sweep), Vitest |

## Screens

<table>
  <tr>
    <td width="50%"><img src="docs/assets/screens/store.png" alt="Storefront with the AI assistant"><br><sub>Storefront and the assistant</sub></td>
    <td width="50%"><img src="docs/assets/screens/dashboard.png" alt="Merchant dashboard overview"><br><sub>Merchant dashboard</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/screens/experiment.png" alt="Experiment report: treatment against holdout with confidence intervals"><br><sub>Experiment report (simulated traffic)</sub></td>
    <td width="50%"><img src="docs/assets/screens/activity.png" alt="Live activity feed of events and agent decisions"><br><sub>Live activity feed</sub></td>
  </tr>
</table>

## How it fits together

```mermaid
flowchart LR
  shopper([Shopper]) --> store[Storefront]
  merchant([Merchant]) --> dash[Dashboard]
  store --> api[API routes]
  dash --> api
  api --> agents[Five agents]
  agents --> gemini[(Gemini)]
  agents -.fallback.-> rules[Rules]
  api --> db[(Supabase Postgres)]
  api <--> rzp[(Razorpay)]
  rzp -->|signed webhooks| api
  db -->|server-sent events| dash
  gha[GitHub Actions] -->|sweep every 10 min| api
```

Every flow, with sequence diagrams and the decisions behind it, is in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

> [!NOTE]
> **Start here if you are reviewing the code.**
> - [`src/server/experiment.ts`](src/server/experiment.ts): arm assignment and the lift maths (Wald, Welch t, always-valid confidence sequences)
> - [`src/server/payments.ts`](src/server/payments.ts): the payment state machine, idempotent under webhook replays
> - [`src/server/ai/decision.ts`](src/server/ai/decision.ts): the one door to Gemini, with timeouts, validation and the rules fallback
> - [`supabase/migrations/`](supabase/migrations/): the schema and the SQL functions that make writes atomic

<details>
<summary><b>How each flow works</b></summary>

- **Checkout.** The server prices the cart again from the catalog, opens a Razorpay order and records a pending order. Payment is confirmed by a signature check and by Razorpay's webhook, whichever arrives first; both go through one idempotent state machine.
- **AI agents.** A chat message is routed to one of five agents. Gemini answers within a time limit and in a fixed JSON shape; if it is off, slow, over budget or wrong, the rules answer instead, and the UI says which.
- **A/B holdout.** Each session's group comes from a hash of its id (keyed by a server secret for new experiments). Holdout shoppers get no AI at all, enforced on the server. The Experiment page compares the groups and says "not enough data" until it has enough.
- **Payment recovery.** A failed payment or an abandoned checkout gets a Razorpay payment link from the Recovery Agent, for treatment shoppers only.
- **Live dashboard.** A server-sent-events stream pushes new events; the browser reconnects where it left off.
- **Guided demo.** `/demo` runs two scripted scenarios: a growth journey and a failed payment that gets recovered.

Depth: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

</details>

<details>
<summary><b>Run it locally</b></summary>

No keys needed:

```bash
npm install
npm run dev
```

Then open `http://localhost:3000/shop` (store), `/dashboard` (merchant) and `/demo` (guided scenarios).
With no keys the data lives in memory, payments go through a built-in simulator that uses the same
verification code as real Razorpay, and the agents answer from rules.

To use real services, copy `.env.example` to `.env.local`; every variable is documented there.
Getting each free key, step by step: [docs/SETUP_KEYS.md](docs/SETUP_KEYS.md). Deploying to Vercel
with Supabase: [docs/DEPLOY.md](docs/DEPLOY.md).

</details>

<details>
<summary><b>Tests and checks</b></summary>

```bash
npm test             # Vitest: unit and API route tests
npm run type-check   # TypeScript
npm run lint         # ESLint, including the client/server import boundary
npm run build        # production build
```

CI runs all four on every push. The storage contract runs against both stores; with
`SUPABASE_CONTRACT_TEST=1` it also runs against a real Supabase project, including concurrent writes.

</details>

<details>
<summary><b>Known limits</b></summary>

- Razorpay runs in test mode only. Live keys switch the demo tools off.
- Recovery links are created and shown to the merchant, not sent to the shopper by email or SMS.
- One store per deployment.
- A demo store gets little real traffic, so real experiment results usually read "not enough data". Simulated shoppers fill the gap and are labelled everywhere they appear.
- The verdict uses an always-valid interval, which is valid however often the report is read but needs about 3 standard errors of evidence where a one-off test needs 2.
- The router eval covers the chat router only; the rules router scores 22/30 (73.3%), and Gemini's score is not yet measured.
- Error tracking (for example Sentry) is not set up.
- In demo mode the data resets every night at 03:00 IST; with `DEMO_MODE=false` the same job only deletes data past its retention window.

What a real launch needs, and in what order: [docs/ROADMAP.md](docs/ROADMAP.md).

</details>

---

Built by Nishant Tubnani · [github.com/fwnishaant](https://github.com/fwnishaant)
