# Phase 5 — Presentation: report

Spec: `docs/superpowers/specs/2026-12-09-phase-5-presentation-design.md`
Plan: `docs/superpowers/plans/2026-12-09-phase-5-presentation.md`
Commits: `bb3daac..` on `main` (pushed).

**Status: accepted by the owner on 2026-12-09.** CI green on the last push (`06f4c34`).

## What shipped

- **README rewrite** (164 lines). It follows the approved "instrument" direction:
  - a graphite banner with one amber accent, in dark and light versions;
  - the pitch, link badges, the CI badge and the three figures (5 agents, 95% interval, 0 keys);
  - the full stack as logo badges plus a table by layer;
  - a 2×2 screenshot grid and one Mermaid diagram;
  - a "start here" note for reviewers;
  - collapsible sections: flows, running it, tests, known limits;
  - a footer linking to GitHub only.
- **Banner** (`docs/assets/banner-dark.svg`, `banner-light.svg`). It is a hand-written SVG with font stacks only. It shows two bars (treatment and holdout conversion), the lift with its 95% whisker, and the caption "simulated traffic".
- **Screenshots** (`docs/assets/screens/`): store, dashboard, experiment and activity, each 1440×900 and under 400 KB.
- **`docs/ARCHITECTURE.md`**:
  - an overview diagram and a module map;
  - one section per flow (checkout and payments, AI agents, A/B holdout, sweep, live dashboard, auth and rate limits), with sequence diagrams and file paths;
  - a decisions and trade-offs table drawn from the phase reports;
  - the testing strategy.
- **`docs/ROADMAP.md`**: demo to production, grouped by what blocks a real launch. Each item says where things stand today, why it matters and a rough size.
- **Private material** (gitignored `private/`):
  - `INTERVIEW_GUIDE.md`, rewritten from the current code;
  - `DEMO_SCRIPT.md`, a 2-minute video script;
  - `RESUME_BULLETS.md`, with AI engineer, FDE and full-stack sets.
- **Branding removed** everywhere: README, home page hero and footer, demo page header.
- **Docs guard** (`src/docs/presentation.test.ts`, 12 tests). It covers:
  - no branding in docs or app files, no emoji headings, no hype words;
  - README length, required links and resolving relative links;
  - the banner `<picture>` and the screenshot sizes;
  - `private/` stays untracked, and there is no licence.

## Fixes found along the way

- **Dashboard padding** (`f28c15f`). Since the sidebar moved into the dashboard layout, 8 dashboard pages and Settings had no page padding. Content ran into the sidebar and off the right edge. The screenshots exposed it. Covered by `src/app/dashboard/page-container.test.ts`, which failed first.
- **CI red since `f019fc4`** (`15242da`). CI ran on Node 20. supabase-js needs the native WebSocket in Node 22+, and the paging test builds a real client. CI now runs on Node 26, which is what the Vercel project uses. Production was never affected.
- **Setup docs** (`926aa68`):
  - `DEPLOY.md` now lists the third migration (`20261211000000_phase4_minors.sql`).
  - `.env.example` documents the optional `EXPERIMENT_SECRET`.

## Checks

- CI green again on Node 26 (run for `15242da`).
- `npm test`: 468 passed, 1 skipped. Type-check is clean. Lint is clean.
- On GitHub, checked in the built-in browser:
  - Both banner themes switch correctly, and all 19 README images load.
  - The README Mermaid diagram and all 5 in ARCHITECTURE render.
  - The NOTE block and the collapsible sections render.

## Rulings made during the build

1. **Worked on `main` without a worktree.** The approved plan pushes docs to main, as Phases 1–4 did. *Cost if wrong:* commits on main instead of a branch.
2. **Banner numbers come from one local zero-keys run, not the live database.** The live demo data resets nightly, and writing traffic to production is the owner's call. The run was declared in advance (10 × 200 simulated shoppers) and used as-is, without re-rolls:
   - treatment 85/1,595 = 5.33%;
   - holdout 11/405 = 2.72%;
   - lift +2.61 pp, 95% CI [+0.68, +4.54].

   It is labelled simulated in the banner and the README. *Cost if wrong:* the owner wanted live numbers; regenerating the SVG text takes minutes (`banner.mjs`).
3. **Fixed the dashboard padding bug** in its own commit, test first. The spec allows UI fixes for bugs a screenshot exposes. *Cost if wrong:* a small visual change on 9 pages.
4. **Removed branding from app UI copy**, not just the docs, because the spec says "any other mention in tracked files". The new copy:
   - home badge: "AI shopping agents, measured against a holdout";
   - footer: "built by Nishant Tubnani";
   - demo header: "Demo control center".

   *Cost if wrong:* three strings to revert.
5. **Fixed CI by matching Vercel's Node version**, not by mocking the client. *Cost if wrong:* none for production.

## Final review

This was a self-review: by the session's rules, no subagent was started. I re-checked every number the docs quote against the code:
- rate limits;
- stream timings (2 s poll, 50 s life, 15 s heartbeat, 3 s retry, 10 s gap wait, 6 s grace);
- sweep caps;
- AI timeouts;
- the nightly reset (21:30 UTC = 03:00 IST).

No Critical or Important findings. A review by the author is weaker than a fresh reviewer; the owner decides whether that is enough.

## Deferred minors

- Screenshots were taken before the branding change. None of them shows the home page, so none carries the old copy.
- ~~Lint keeps its existing `<img>` warning in `ProductImage`.~~ Fixed: `<img>` stays on purpose (merchants can use any image host, and `next/image` throws for hosts not in `next.config`); the rule is turned off for that line, with the reason in a comment. Lint is now clean.

## Owner steps

- Optional: record the demo video with `private/DEMO_SCRIPT.md`.
- Optional: set `EXPERIMENT_SECRET` in Vercel. It is not needed: `CRON_SECRET` is used when it is unset. Set it only before restarting an experiment.
