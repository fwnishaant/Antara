# Phase 7 — Trustworthy reads: plan

Spec: `docs/superpowers/specs/2026-12-10-phase-7-trustworthy-reads-design.md`
Execution: inline, on `main`, as in Phases 1–6. Run tests before every commit; never commit while red.

## Global constraints

- Free tier only; no new dependency; no migration.
- Eval cases (`src/server/ai/eval/router-cases.ts` `ROUTER_CASES`) are not edited.
- Numbers in the docs come from a run, not from expectation.
- No hackathon branding.

## Review Focus

1. **A/A under peeking.** The sequence's false-positive rate stays at or below 5%; the fixed interval's does not.
2. **Degenerate inputs.** With `se = 0`, a zero pooled mean, or empty arms, the result is finite and not significant (no NaN in the API).
3. **Unicode boundaries.** Keywords next to `₹`, digits or punctuation still match ("under ₹2000", "have ₹500").
4. **Priority order.** Whole-word matching must not reorder categories. A message matching two categories goes to the same one as before, unless the match was a substring accident.

---

### Task 1: Always-valid intervals

**Files:** `src/server/experiment.ts`, `src/types/index.ts`, `src/server/experiment.test.ts`

**Interfaces:**
- Produces: `export function confidenceSequenceHalfWidth(se: number, tau: number, alpha = 0.05): number | null`
- `LiftEstimate` gains `seqLow: number | null; seqHigh: number | null`. `significant` now means the sequence excludes 0.

- [ ] Step 1: Write failing tests:
  - the closed form against hand values (se = 0.01, τ = 0.005 → compute it in the test from the formula written out);
  - `seq ⊇ fixed`;
  - the width falls as se falls;
  - `se = 0` and `τ = 0` give null and `significant: false`;
  - the A/A peeking simulation (seeded LCG, 400 runs × 20 looks of 50 sessions an arm, p = 0.1): the fixed interval's false-positive rate is > 0.1, and the sequence's is ≤ 0.05.
- [ ] Step 2: Run them: `npx vitest run src/server/experiment.test.ts`. Expected: FAIL.
- [ ] Step 3: Implement. `lift()` takes τ = 0.1 × pooled mean of the metric.
- [ ] Step 4: Run `npx vitest run src/server` and fix any test that relied on the fixed-interval verdict. Ledger each such change as a ruling.
- [ ] Step 5: Commit: `feat(experiment): always-valid confidence sequences, so the report can be read anytime`.

### Task 2: Experiment page

**Files:** `src/app/dashboard/experiment/page.tsx`, the copy helper `src/lib/liftText.ts` with a test.

- [ ] Step 1: Test the copy helper. The interval line reads "always-valid 95% interval [a, b] · fixed-sample [c, d]". The verdict reads "Significant: the always-valid 95% interval excludes zero (valid however often you check)", or the "Not significant" counterpart. The method blurb names it.
- [ ] Step 2: Watch it fail, implement, then wire it into the page.
- [ ] Step 3: `npm test`, type-check. Commit: `feat(experiment): show the always-valid interval and say why`.

### Task 3: Whole-word router

**Files:** `src/lib/agents/router.ts`, `src/lib/agents/router.test.ts`, `src/server/ai/eval/router-cases.ts` (`RULES_BASELINE` only)

- [ ] Step 1: Record the baseline: run `npm run eval`. Expected: 19/30.
- [ ] Step 2: Write failing tests:
  - "something good" is not a greeting;
  - "this one" is not a greeting;
  - "hi" and "hello there" are greetings;
  - "under ₹2000" is still a budget filter;
  - the Review Focus 4 cases for priority order.
- [ ] Step 3: Implement the Unicode word-boundary matcher; build and cache the regexes once per list.
- [ ] Step 4: `npm run eval`. Record the score. If it is lower than 19/30, stop and revert. Otherwise set `RULES_BASELINE` to the exact measured value, and prove the gate fails at one case above it.
- [ ] Step 5: `npm test`. Commit: `fix(router): match keywords as whole words (eval X/30 → Y/30)`.

### Task 4: Docs and report

- [ ] README known limits: drop the peeking line, and replace the eval number with the measured one. The README stays at 220 lines or fewer.
- [ ] ARCHITECTURE: add a bullet on the confidence sequence in the maths list, update the eval number, and add a decisions row for mSPRT vs group-sequential.
- [ ] ROADMAP: mark Peeking as done (Phase 7).
- [ ] Private interview guide and resume bullets: measured numbers only.
- [ ] Checks: `npm test`, type-check, lint, build. Push, and wait for CI to pass.
- [ ] Final whole-branch review by a fresh reviewer. Fix Critical and Important findings test-first, and list the minors.
- [ ] Report `docs/superpowers/reports/2026-12-10-phase-7-report.md`. Commit `docs: Phase 7 report` and push.
