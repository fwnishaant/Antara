# Phase 7 — Trustworthy reads: report

Spec: `docs/superpowers/specs/2026-12-10-phase-7-trustworthy-reads-design.md`
Plan: `docs/superpowers/plans/2026-12-10-phase-7-trustworthy-reads.md`
Commits: `dcba2c7..` on `main` (pushed). The builder picked the scope; the owner said "just pick the scope and go".

**Status: built and pushed; waiting for the owner's acceptance.** There is no migration and no new secret.

## What shipped

- **Always-valid intervals** (`21c3310`, `436e87b`).
  - The verdict now uses a 95% confidence sequence: the normal-mixture boundary of the mixture sequential probability ratio test (Johari et al., 2017). It stays valid however often the page is read.
  - Every lift (conversion, order value, revenue per session) has `seqLow` and `seqHigh`. The fixed-sample interval is still returned, for reference.
  - The Experiment page shows the always-valid interval first and the fixed-sample interval second. The verdict says "valid however often you check".
  - **Measured** in a seeded A/A simulation of 400 runs × 20 looks: the fixed interval gave 125 false positives (31%), the sequence gave 6 (1.5%). Power at a 10% → 15% conversion lift with 2,000 sessions an arm: 192/200.
  - **The cost:** it needs about 3 standard errors of evidence where a one-off test needs 2.
- **Whole-word router** (`0be8fe5`, `5e6ac20`). Keywords match as whole words, with Unicode-aware boundaries, so `₹` still works. "hi" no longer matches inside "something" or "this". The eval set is unchanged.
  - **Measured: 19/30 (63.3%) → 22/30 (73.3%).** The CI gate is now 22/30 and is proven to fail at 23/30.
- **Docs** (`8147510`):
  - README: the figure and known limits now reflect the always-valid interval and the 22/30 score.
  - ARCHITECTURE: a maths bullet, the eval score, and a decisions row (confidence sequence instead of group-sequential).
  - ROADMAP: Peeking is marked done.
  - The private interview guide and resume bullets use the measured numbers.

## Checks

- `npm test`: 558 passed, 2 skipped. Type-check, lint and build are clean.
- CI is green on `8147510`.

## Rulings made during the build

1. **Worked on `main`, and the builder picked the scope.** The owner asked for this, and Phases 1–6 worked the same way. *Cost if wrong:* commits on main.
2. **The mixing scale τ is 50% of the pooled mean, not the spec's first-draft 10%.** At 10% the sequence was about 6 standard errors wide at demo scale. At 50% its narrowest point (about 3 standard errors) falls at a few thousand sessions an arm. The guarantee holds for any τ. The spec is updated. *Cost if wrong:* less power at very small or very large sample sizes.
3. **One old test now expects "not significant" at z ≈ 2.3.** No always-valid interval is narrower than about 3 standard errors. A new test shows the same lift is called at 4× the sessions. *Cost if wrong:* none; this is the intended change.
4. **Word boundaries apply only at a keyword edge that is a letter or digit.** That is how "have ₹" still matches "have ₹500". *Cost if wrong:* none; it is tested.
5. **The pinned quirk changed on purpose.** "something good" now routes to clarification, not to a greeting. *Cost if wrong:* none.
6. **The reviewer's "declined to judge" items stand.** They are: the choice of τ, the plug-in standard error, and the "something good" change. *Cost if wrong:* small differences in power.

## Final review

A fresh reviewer read the whole branch (`dcba2c7..8147510`). The verdict was "with fixes", with no Critical findings.

The reviewer confirmed:
- the formula is correct;
- degenerate inputs give null and "not significant";
- the A/A test is meaningful;
- the docs' numbers match the tests.

The reviewer's own 1,000-run simulations, with τ that depends on the data, gave 2.7–3.4% false positives.

One Important finding was fixed test-first:
- **Whole-word matching dropped word forms that substring matching used to catch:** "abandonment", "comparison", "comparing", "compared" and "upselling". They are now explicit keywords. Test: `router.test.ts` › "still matches the word forms that substring matching used to catch". The eval is unchanged at 22/30.

## Deferred minors, all closed

The owner asked for all four to be fixed.

1. **The always-valid interval is never narrower than the fixed one.** Its half-width is now `max(sequence, critical·se)`, which matters when there are only a handful of orders and Student t exceeds 3. Test: `experiment.test.ts` › "never gives an always-valid interval narrower than the fixed one". It failed first.
2. **Honest copy.** A missing interval now reads "not enough data or variation yet". Test: `liftText.test.ts`. It failed first.
3. **Finite widths only.** Underflow or overflow returns null instead of Infinity. Test: "returns null rather than Infinity". It failed first.
4. **A/A simulation for order value and revenue per session**, at 300 runs × 20 looks. Measured false positives: order value 3/300, revenue per session 4/300. The test passed on its first run, because this item was missing coverage, not a bug.

Checks: `npm test` 561 passed, 2 skipped. Type-check, lint and build are clean.

## Owner steps

None. Optional: `GEMINI_LIVE_TEST=1 npm run eval` for Gemini's score on the router eval.
