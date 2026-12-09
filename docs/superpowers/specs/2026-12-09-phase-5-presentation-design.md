# Phase 5 — Presentation: design

**Date:** 2026-12-09 · **Roadmap:** `docs/superpowers/plans/2026-12-03-antara-roadmap.md` (Phase 5)

## Intent

Make Antara convincing and easy to pick up for the people who will judge or extend it. The code is
done (Phases 1–4 accepted live, all deferred minors closed); what's missing is the front door. Today's
README still describes the pre-Phase-1 hackathon project and bolts the Phase 4 work on at the end, and
the private interview guide (Oct 30) describes code that no longer exists.

Target roles: **AI engineer, forward-deployed engineer, full-stack engineer**. Not tied to any one
company's challenge.

### Readers

1. **Recruiter** — clicks the live link, gives it ~3 minutes. Needs: what it is, one striking visual, the link.
2. **Engineer** reading the repo — needs: how it's built, where to look, that it's tested.
3. **The owner in interviews** — needs: a guide to defend every decision, a demo script, resume bullets.
4. **A reviewer the owner sends it to** (mentor, senior engineer) — needs: a "Start here" path and an honest list of what's unfinished.
5. **The owner, if they decide to grow it into a real product** — needs: a roadmap from demo to production.

## Goals

- A GitHub README that looks designed by a person, leads with the measured A/B lift, and gets each reader to their next document in one click.
- An architecture document an engineer can read in 10 minutes and come away able to explain every flow.
- A frank roadmap from demo to a production deployment.
- Private material for interviews: rewritten guide, 2-minute demo video script, resume bullets.

## Non-goals

- No product code changes (UI tweaks only if a screenshot exposes a real bug, which then gets its own fix commit).
- No docs website, no video recording (the owner records it from the script).
- No new features, no new claims.

## Anti-goals (a failure even if it ships)

- **Looks AI-generated:** emoji headings, gradient banners, glows, hype words ("supercharge", "seamless", "AI-powered"), sparkles. The current README's emoji section headings go.
- **Any hackathon or company-challenge branding.** The "Track 1 … Razorpay AI Builder Internship 2026" line is removed everywhere, including the private guide. (Razorpay stays only as the payment provider in the stack.)
- **Invented numbers or claims.** Every figure is real and checkable in the repo or the live app.
- **A wall of text.** The README stays around 150–200 lines; depth lives in `docs/`.

## Constraints

- GitHub renders README Markdown: no custom CSS. Allowed: images (SVG/PNG, with `<picture>` for light/dark), shields.io badges, tables, `<details>`, Mermaid, GitHub alerts.
- The live site is often unreachable from the owner's machine; screenshots come from a local run (`npm run dev`, zero-keys demo mode) in the built-in browser. Same UI, demo data.
- `ffmpeg` is not installed, so no GIF; static screenshots only.
- The repo has no LICENSE file, and stays that way (owner decision).
- Private files never enter git.

## Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| **A. One big README** with everything inline | One link has it all, but 600+ lines; recruiters quit before the screenshots, engineers scroll past marketing | Rejected |
| **B. Short README + `docs/` for depth** | Each reader gets a path: recruiter stays in the README, engineer/reviewer go to ARCHITECTURE, future-owner to ROADMAP | **Chosen** |
| **C. Docs website** (GitHub Pages) | Polished, but another thing to deploy and maintain; recruiters rarely leave the repo | Rejected |

Visual direction, picked from mockups: B's engineering-first content under A's single visual moment,
executed as **"the instrument"** (direction 2): a graphite banner whose content is a real chart,
one amber accent, everything else quiet. Facts block: **three figures** (variant B).

## Design (decided with the owner)

### Visual system (from the unslop direction)

- **Product:** AI shopping agents for an online store, plus a live A/B holdout that measures whether they raise sales.
- **Character:** exact, calm, a little warm.
- **World:** a lab bench at night — instruments, charts, measured results.
- **Moment:** the banner chart. It is the only coloured, rich element on the page.
- **Signature:** the confidence interval (a band or whisker), used in the banner and nowhere else decoratively.
- Palette: graphite neutrals (`#0d1117`-family on dark), accent amber `#e8a33d`, holdout series in neutral grey (`#6b737d`, dashed).
- Type: system sans for text, a mono (Consolas/monospace) for figures and axis labels. Weights 400–600. Sentence case. No emoji anywhere in the README.

### `README.md` (rewritten, ~150–200 lines), in this order

1. **Banner** — one image, `docs/assets/banner-dark.svg` + `banner-light.svg` via `<picture>`. Wordmark "Antara" top-left, mono caption top-right, the chart, one-line subtitle: *"Shopping agents for an online store, measured against shoppers who never see them."* All text in the SVG converted to paths or using generic font stacks so it renders identically in GitHub's image proxy.
   **Chart content (owner decision):** real totals, not a time series. Antara records no per-day series, so a line over days would be invented. Instead: two bars, treatment and holdout conversion, with the lift's 95% confidence-interval whisker, taken from the live experiment report with simulated traffic included and labelled "simulated traffic" in the caption. Same graphite-and-amber instrument style as the approved mockup.
2. **One-paragraph pitch:** "Antara puts AI shopping agents into a store and then measures, with a live A/B holdout, whether they actually raise conversion and order value."
3. **Link badges** (shields.io, `for-the-badge`, flat): **Live demo** (amber) → https://antara-nu-coral.vercel.app · **Architecture** → `docs/ARCHITECTURE.md` · **Roadmap** → `docs/ROADMAP.md` (both graphite).
4. **Three figures** (an HTML table, one row, three cells): **5 agents** — what it does · **95% interval** (amber) — how it's proven · **0 keys** — how it runs. One plain line under each.
5. **Stack** — one row of logo badges in one neutral colour (Next.js, React, TypeScript, Tailwind, Supabase, Gemini, Razorpay, Vercel, Vitest, GitHub Actions), then a table grouped by layer: Interface, Server, Data, Auth, AI, Payments, Ops (content as in the approved mockup).
6. **Screenshots** — 2×2 grid: storefront with the assistant, dashboard, experiment report, activity feed. PNGs in `docs/assets/screens/`.
7. **How it fits together** — one Mermaid flowchart (storefront → API routes → agents/Gemini; Supabase → SSE stream → dashboard; Razorpay webhooks; GitHub Actions sweep).
8. **Start here (for reviewers)** — a GitHub `> [!NOTE]` with 3–4 files to read first and what each shows (e.g. `src/server/experiment.ts`, `src/server/payments.ts`, `src/server/stream.ts`, `supabase/migrations/`).
9. **Collapsible sections** (`<details>`): How each flow works (short; links to ARCHITECTURE for depth) · Run it locally (zero keys, then real keys → `docs/SETUP_KEYS.md`, deploy → `docs/DEPLOY.md`) · Tests and checks · Known limits (honest list).
10. Footer: author line linking to the owner's GitHub only (https://github.com/fwnishaant). **No licence** (owner decision): no LICENSE file and no licence badge.

### `docs/ARCHITECTURE.md`

- System diagram (Mermaid) and a module map (`src/app`, `src/server`, `src/lib`, `supabase/`).
- One section per flow, each with a sequence diagram and the key file paths: checkout and payment (signed webhooks, idempotency, state transitions) · AI agents (orchestrator, Gemini with timeouts/retries/zod, rules fallback, explain log) · A/B holdout (hash/HMAC arms, exposure, report maths: Wald for conversion, Welch t for AOV) · abandoned-checkout sweep (cron, claims, caps) · live dashboard (SSE, cursor, gap handling, hidden tabs) · auth and rate limits.
- **Decisions and trade-offs** table, drawn from the phase reports' "Rulings" sections.
- Testing strategy: unit, repo contract run against both stores, live Postgres contract run, CI.

### `docs/ROADMAP.md` — from demo to production

Grouped by what blocks a real launch: payments (live keys, KYC, refunds) · actually delivering recovery links (email/SMS/WhatsApp, consent) · multi-merchant (tenancy, RLS per merchant, onboarding) · observability (error tracking, metrics, alerting) · AI cost and quality (budgets, evals, prompt versioning) · data (retention, API pagination, backups) · the experiment (sequential testing / peeking, sample-ratio checks) · security review. Each item: why it matters, rough size, what exists today.

### Private (gitignored `private/` folder)

- `private/INTERVIEW_GUIDE.md` — rewritten from the code as it is now, structured per phase: what was built, why, alternatives rejected, likely questions with answers, weak spots and how to own them. No hackathon framing. The old `PROJECT_INTERVIEW_REPORT.md` is left untouched (still gitignored) for reference.
- `private/DEMO_SCRIPT.md` — 2-minute video script with timestamps, what's on screen, what to say, and the click path on the live site.
- `private/RESUME_BULLETS.md` — 3 bullet sets (AI engineer, FDE, full-stack), 3–4 bullets each, every number verifiable.

### Branding cleanup

Remove the hackathon/track line from the README (it goes with the rewrite) and any other mention in tracked files.

## Calls made during review (owner can override)

- **No test-count badge.** A hard-coded "445 passing" goes stale; the README shows the live GitHub Actions CI status badge instead, and the stack table states the counts as of writing.
- **"Run it locally" keeps pointing at** the existing `docs/SETUP_KEYS.md` and `docs/DEPLOY.md`; they are checked for stale steps but not rewritten.
- **Screenshot data state:** demo mode after "Simulate 200 shoppers", so the experiment report has numbers; the report's "Simulated traffic" label stays visible in the shot.

## Left to the builder

- Exact wording of every section, within the anti-goals.
- Exact SVG construction of the banner (hand-written SVG is fine).
- Which screenshots best show each screen, and the demo data state when they're taken (e.g. after "Simulate 200 shoppers").
- The order and depth of ARCHITECTURE sections.
- Mermaid diagram details.
