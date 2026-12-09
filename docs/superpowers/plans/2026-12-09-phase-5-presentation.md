# Phase 5 — Presentation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Antara's out-of-date README with a designed front door, and add the architecture doc, the roadmap and the private interview material.

**Architecture:** Documentation only. A Vitest "docs guard" test pins the rules the spec sets (no hackathon branding, no emoji headings, every link and image resolves, private files stay out of git), so each doc task has a test cycle. Visual assets are hand-written SVG (banner) and PNG screenshots taken with headless Edge against a local zero-keys run.

**Tech Stack:** Markdown (GitHub-flavoured, Mermaid, `<picture>`, `<details>`, alerts), SVG, shields.io badges, Vitest, headless Microsoft Edge.

**Spec:** `docs/superpowers/specs/2026-12-09-phase-5-presentation-design.md`

## Global Constraints

- Target roles: AI engineer, forward-deployed engineer, full-stack engineer. No company-challenge framing.
- No hackathon/track branding anywhere in tracked files: none of `Track 1`, `AI Builder`, `Internship 2026`, `hackathon` (case-insensitive). Razorpay appears only as the payment provider.
- No emoji in any README/ARCHITECTURE/ROADMAP heading or label; no gradients or glows in the banner; no hype words: `supercharge`, `seamless`, `unlock`, `magic`, `revolutionize`, `game-changing`, `AI-powered`.
- Every figure is real and checkable. Banner chart = real totals from the live experiment report (simulated traffic included), labelled "simulated traffic"; no time series.
- README ~150–200 lines (hard cap 220). Depth lives in `docs/`.
- Palette: graphite neutrals, accent amber `#e8a33d`, holdout grey `#6b737d` dashed. Mono for figures. Sentence case.
- Live demo URL: `https://antara-nu-coral.vercel.app`. Footer links to `https://github.com/fwnishaant` only. No LICENSE file, no licence badge.
- No test-count badge; use the CI status badge for `.github/workflows/ci.yml`.
- Private files live in gitignored `private/`; the old `PROJECT_INTERVIEW_REPORT.md` is left untouched.

## Review Focus

1. **Dark vs light GitHub theme** — the banner must read on both; `<picture>` with `prefers-color-scheme` sources and a dark fallback `<img>`. Checked by eye in Task 7 and by the guard (both files exist and are referenced).
2. **Relative links on GitHub are case-sensitive** — a link that works on Windows (`docs/architecture.md`) 404s on GitHub. Guard asserts exact-case existence (Task 1).
3. **Mermaid syntax errors** render as an error box on GitHub. Each diagram checked on the pushed GitHub page in Task 7.
4. **Private material leaking into git** — guard asserts `git ls-files` contains nothing under `private/` and `.gitignore` lists `private/` (Task 1).
5. **Heavy images** — screenshots kept ≤ 400 KB each so the README loads fast; guard asserts the size (Task 1).

---

### Task 1: Docs guard test

**Files:**
- Create: `src/docs/presentation.test.ts`
- Modify: `.gitignore` (add `private/`)

**Interfaces:**
- Produces: the rules every later task must satisfy; run with `npx vitest run src/docs/presentation.test.ts`.

- [ ] **Step 1: Write the failing tests** — read files with `fs` from the repo root (`path.resolve(__dirname, '../..')`):
  - `README has no hackathon branding`: README, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md` each `not.toMatch(/track 1|ai builder|internship 2026|hackathon/i)`.
  - `no emoji in headings`: for every `^#+ ` line in those three files, `not.toMatch(/\p{Extended_Pictographic}/u)`.
  - `no hype words`: those three files `not.toMatch(/supercharge|seamless|unlock|magic|revolutioni[sz]e|game-changing|ai-powered/i)`.
  - `README length`: line count `≤ 220` and `≥ 120`.
  - `README links the live demo, architecture, roadmap and GitHub`: contains `https://antara-nu-coral.vercel.app`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `https://github.com/fwnishaant`.
  - `every relative link and image resolves with exact case`: collect `](x)`, `src="x"`, `srcset="x"` targets in the three files that are not `http`/`#`/`mailto`; strip `#anchor`; resolve relative to the file; assert the path exists **and** each segment matches `fs.readdirSync(parent)` exactly.
  - `banner has dark and light versions`: `docs/assets/banner-dark.svg` and `docs/assets/banner-light.svg` exist and README references both inside a `<picture>`.
  - `screenshots are light enough`: every file in `docs/assets/screens/` is a `.png` ≤ 400 KB, and there are exactly 4.
  - `private stays private`: `.gitignore` has a line `private/`; `execSync('git ls-files private')` output is empty.
  - `no licence badge or file`: README `not.toMatch(/license/i)`; `LICENSE` does not exist.

- [ ] **Step 2: Run to verify it fails** — `npx vitest run src/docs/presentation.test.ts`. Expected: FAIL (branding line, emoji headings, missing docs/assets).

- [ ] **Step 3: Add `private/` to `.gitignore`** under a comment `# Private interview material (not for the public repo)`.

- [ ] **Step 4: Run again** — expected: still FAIL on README/doc/asset checks; the `private stays private` test PASSES.

- [ ] **Step 5: Commit** — `git add src/docs/presentation.test.ts .gitignore` · `test(docs): guard rules for the Phase 5 presentation`.

  (The suite stays red until Task 5; CI runs `npm test`, so push only at the end of Task 5. Commit locally until then.)

---

### Task 2: Banner from real experiment data

**Files:**
- Create: `docs/assets/banner-dark.svg`, `docs/assets/banner-light.svg`
- Scratch (not committed): `<scratchpad>/report.mjs`

**Interfaces:**
- Produces: the two SVGs the README `<picture>` uses; `viewBox="0 0 1280 400"`.

- [ ] **Step 1: Read the live report (read-only)** — a scratch Node script using `@supabase/supabase-js` with the keys from `.env.local`: read the settings row (`experiment.id`, `holdoutPercent`), call RPC `experiment_totals(exp_id, include_simulated := true)`, then compute the report with the same maths as `buildReport` (import it via `npx tsx` or re-derive: conversion = converted/sessions per arm, lift diff, 95% Wald interval). Record: treatment rate, holdout rate, lift in points, CI low/high, sessions per arm, holdout %. If the totals are empty, run "Simulate 200 shoppers" on the live site is **not** possible from here — ask the owner to click it once, then re-read.

- [ ] **Step 2: Write `banner-dark.svg`** — background `#0d1117`, panel `#101214` with `#23272c` hairline, radius 16. Top-left wordmark "Antara" (system sans, 600, `#eceae6`). Top-right mono caption: `conversion · treatment vs holdout · simulated traffic`. Chart: two horizontal bars on a muted grid — treatment in amber `#e8a33d`, holdout in `#6b737d` — each labelled with its rate in mono; below them the lift row: a whisker from CI low to CI high with a dot at the point estimate, a dashed zero line, label `lift +X.X pts · 95% CI a.a – b.b`. Subtitle bottom-left: "Shopping agents for an online store, measured against shoppers who never see them". Font stacks only (`-apple-system,Segoe UI,Helvetica,Arial,sans-serif`; `ui-monospace,Consolas,Menlo,monospace`); no `<style>` imports, no external fonts, no gradients.

- [ ] **Step 3: Write `banner-light.svg`** — same layout; background `#ffffff`, panel `#f6f8fa`, hairline `#d0d7de`, text `#1f2328`/`#57606a`, amber darkened to `#b7791f` for text contrast ≥ 4.5:1, holdout `#8c959f`.

- [ ] **Step 4: Verify by eye** — open both SVGs in the built-in browser pane; check text doesn't overflow at 1280 wide and the numbers match Step 1.

- [ ] **Step 5: Commit** — `docs(assets): banner from the live experiment report`.

---

### Task 3: Screenshots

**Files:**
- Create: `docs/assets/screens/store.png`, `dashboard.png`, `experiment.png`, `activity.png`

**Interfaces:**
- Produces: four PNGs the README grid uses, 1440×900 captures.

- [ ] **Step 1: Start a zero-keys local run** — `npm run dev` in the background with an env that blanks Supabase/Gemini/Razorpay keys (demo mode, login off). Wait for `http://localhost:3000` to answer.

- [ ] **Step 2: Seed the views** — `POST http://localhost:3000/api/demo/experiment-traffic` (simulated shoppers), then place one order through the storefront scenario so Activity has real rows.

- [ ] **Step 3: Capture** — for each of `/shop`, `/dashboard`, `/dashboard/experiment`, `/dashboard/activity`: `msedge --headless=new --disable-gpu --hide-scrollbars --window-size=1440,900 --screenshot=<abs path> http://localhost:3000<route>`. For `/dashboard/experiment` use `?includeSimulated=true` if the page reads it, else toggle via the UI default — the "Simulated traffic" label must be visible.

- [ ] **Step 4: Check** — open each PNG; if any is > 400 KB, re-capture at the same size after `--force-device-scale-factor=1`; if still heavy, reduce to 1280×800.

- [ ] **Step 5: Stop the dev server; commit** — `docs(assets): screenshots of store, dashboard, experiment, activity`.

---

### Task 4: `docs/ARCHITECTURE.md` and `docs/ROADMAP.md`

**Files:**
- Create: `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`
- Read for facts: `src/server/*.ts`, `src/lib/agents/*.ts`, `supabase/migrations/*.sql`, the three phase reports under `docs/superpowers/reports/`

**Interfaces:**
- Produces: anchors README links to — `#checkout-and-payments`, `#ai-agents`, `#ab-holdout`, `#abandoned-checkout-sweep`, `#live-dashboard`, `#auth-and-rate-limits`, `#decisions-and-trade-offs`, `#testing`.

- [ ] **Step 1: ARCHITECTURE.md** — sections, in order: overview + system Mermaid `flowchart LR`; module map (`src/app`, `src/server`, `src/lib`, `supabase/`); then one `##` per flow with the exact headings implied by the anchors above, each with a Mermaid `sequenceDiagram` and a "Where to look" list of file paths; `## Decisions and trade-offs` as a table (Decision · Why · Cost) drawn from the reports' "Rulings" sections; `## Testing` (unit, repo contract on both stores, live Postgres contract run, CI). State the A/B maths exactly: Wald interval for conversion, Welch–Satterthwaite t for AOV, HMAC-keyed arms for experiments started after the fix.

- [ ] **Step 2: ROADMAP.md** — `##` groups: Payments · Delivering recovery links · Multiple merchants · Observability · AI cost and quality · Data · The experiment · Security review. Each item: what exists today, why it matters for a real launch, rough size (S/M/L). Open with one paragraph: what "production" means here.

- [ ] **Step 3: Run the guard** — expected: ARCHITECTURE/ROADMAP rows PASS; README rows still FAIL.

- [ ] **Step 4: Commit** — `docs: architecture and demo-to-production roadmap`.

---

### Task 5: README rewrite

**Files:**
- Modify: `README.md` (full rewrite)

**Interfaces:**
- Consumes: Task 2 SVGs, Task 3 PNGs, Task 4 anchors.

- [ ] **Step 1: Write the README** in the spec's order: `<picture>` banner (dark source `media="(prefers-color-scheme: dark)"`, light source, fallback `<img src="docs/assets/banner-dark.svg" alt="Antara: treatment vs holdout conversion with a 95% confidence interval" width="100%">`) · pitch paragraph (spec's exact sentence) · link badges `for-the-badge`: Live demo `e8a33d`, Architecture and Roadmap `2a2f36` · CI status badge · the three-figures HTML table (**5 agents** / **95% interval** in amber via an inline SVG badge or plain bold — GitHub strips colour styles, so amber is not available in text; use bold and keep amber to the banner) · stack logo badges (`flat-square`, colour `22272e`, `logo=` for each) + layer table (Interface, Server, Data, Auth, AI, Payments, Ops — content from the approved mockup) · 2×2 screenshot table with captions · one Mermaid flowchart · `> [!NOTE]` "Start here" with `src/server/experiment.ts`, `src/server/payments.ts`, `src/server/stream.ts`, `supabase/migrations/` and one line each · `<details>` blocks: How each flow works (3–5 lines each, linking the ARCHITECTURE anchors), Run it locally (`npm install`, `npm run dev`, then `docs/SETUP_KEYS.md`, `docs/DEPLOY.md`), Tests and checks (`npm test`, contract run command), Known limits (honest list: test-mode payments, links shown not sent, single merchant, simulated traffic in the demo report) · footer `Built by [Nishant Tubnani](https://github.com/fwnishaant)`.

- [ ] **Step 2: Run the guard** — `npx vitest run src/docs/presentation.test.ts`. Expected: all PASS.

- [ ] **Step 3: Full suite** — `npm test`. Expected: all pass (445 + guard).

- [ ] **Step 4: Commit and push** — `docs: rewrite README for Phase 5` · `git push origin main`.

---

### Task 6: Private interview material

**Files (gitignored, never committed):**
- Create: `private/INTERVIEW_GUIDE.md`, `private/DEMO_SCRIPT.md`, `private/RESUME_BULLETS.md`

- [ ] **Step 1: INTERVIEW_GUIDE.md** — from the code as it is now, one `##` per phase (1–4) plus "Cross-cutting": what was built, why, alternatives rejected, 5–8 likely questions with answers, weak spots and how to own them. Include the A/B maths, idempotent webhooks, SQL functions for atomic writes, SSE on serverless, the deferred-minors story. No hackathon framing.

- [ ] **Step 2: DEMO_SCRIPT.md** — 2:00 total, a table: timestamp · on screen · say · click. Path: banner/README (0:00) → live store + assistant (0:15) → checkout + payment failure → recovery (0:40) → dashboard live activity (1:05) → experiment report with interval (1:25) → close on architecture (1:50).

- [ ] **Step 3: RESUME_BULLETS.md** — three sets (AI engineer, FDE, full-stack), 3–4 bullets each; every number verifiable in the repo (5 agents, 445 unit + 31 contract tests, 95% CI, 20 per sweep batch, etc.).

- [ ] **Step 4: Verify privacy** — `git status --short` shows nothing under `private/`; guard `private stays private` PASSES.

---

### Task 7: Final checks on GitHub and cleanup

**Files:**
- Modify (only if stale): `docs/SETUP_KEYS.md`, `docs/DEPLOY.md`
- Modify: `docs/superpowers/reports/2026-12-09-phase-5-report.md` (create)

- [ ] **Step 1: Branding sweep** — `git grep -niE "track 1|ai builder|internship 2026|hackathon"` over tracked files outside `docs/superpowers/` (historical plans/specs keep their wording). Expected: no hits.

- [ ] **Step 2: Setup docs** — read `docs/SETUP_KEYS.md` and `docs/DEPLOY.md` against the current env vars (`.env.example`) and migrations list (now three files); fix only stale steps.

- [ ] **Step 3: Check the pushed page** — open `https://github.com/fwnishaant/Antara` in the built-in browser: banner shows in dark and light (switch the pane's colour scheme), badges load, all four screenshots load, both Mermaid diagrams render without an error box, every link in the README opens. Do the same for `docs/ARCHITECTURE.md`.

- [ ] **Step 4: Phase 5 report** — short: what shipped, links, owner steps (record the demo video from `private/DEMO_SCRIPT.md`), checks done.

- [ ] **Step 5: Commit and push** — `docs: Phase 5 report`.
