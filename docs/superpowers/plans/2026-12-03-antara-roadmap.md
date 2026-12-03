# ANTARA — Portfolio Roadmap (Spec)

**Owner:** Nishant · **Written:** 2026-12-03 · **Target:** all phases done by 2026-12-17

## Why this exists

Antara is the owner's flagship project for internship and placement applications. It will be judged three ways:

1. **Live demo** — a recruiter clicks a deployed link for ~3 minutes. Every flow they touch must be real.
2. **Code review** — an engineer reads the GitHub repo. Fake signatures, hardcoded customers, and client-side "state" are disqualifying.
3. **Interview** — the owner must defend every decision. Each phase ends with talking points.

Rule of thumb for every decision: **honest and explainable beats impressive and fake.**

## Constraints (all phases)

- Free tiers only: Razorpay **test mode**, Gemini free tier, Supabase free, Vercel hobby.
- The app must run with **zero keys** (demo mode) and switch to real services when keys appear in `.env.local`.
- Secrets live only in `.env.local` / Vercel env. Nothing secret in client bundles or git.
- Work phase by phase; the owner tests each phase before the next starts.
- Keep the existing visual design; UI changes only where a flow requires it.

## Phases

### Phase 1 — Honest core (detailed plan: `2026-12-03-phase-1-honest-core.md`)
Outcome: one server-side source of truth; the dashboard shows real orders; checkout uses real Razorpay test checkout when keys exist and a signed simulator when they don't; prices computed on the server; signatures always verified; webhooks idempotent; no hardcoded shoppers; a test suite running in CI.

### Phase 2 — Real AI
Outcome: agents call a current Gemini model (free tier) through one provider with timeouts, retries, zod-validated output, and an explicit `source: 'llm' | 'rules'` on every decision shown in the UI. OpenAI/Claude as optional second provider behind the same interface. AI routes adopt the Phase 1 `{ data } / { error }` response convention. Prompt + output logging for the Explainability drawer.

### Phase 3 — Production foundation
Outcome: Supabase Postgres replaces the in-memory store behind the same server functions (schema + migrations + seed script); Supabase Auth protects `/dashboard` and mutating APIs; rate limiting on public POST routes; Vercel deployment with documented env setup; CI runs tests + build.

### Phase 4 — Differentiators
1. **A/B holdout attribution** — a configurable % of sessions never see AI interventions; dashboard reports measured lift (conversion, AOV) with confidence interval instead of assumed attribution. Headline interview story.
2. **Abandoned-cart detection** — server job (Vercel cron) flags carts idle > N minutes and triggers the Recovery Agent.
3. **Live dashboard** — server-sent events replace polling for activity feed and KPIs.

### Phase 5 — Presentation
README rewrite (architecture diagram, screenshots/GIF, "how it works" for each flow, honest limitations), `docs/ARCHITECTURE.md`, 2-minute demo video script, updated private interview guide reflecting the fixed code, resume bullet points.

## Sequencing notes

- Phase 1 routes all data access through `src/server/*` and API routes, so Phase 3's Supabase swap touches the store layer only.
- Each later phase gets its own detailed plan written when the previous phase is accepted, so it builds on the code as it actually is.
