# Phase 7 — Trustworthy reads: design

**Owner:** Nishant · **Written:** 2026-12-10 · **Scope picked by the builder** (the owner said "just pick the scope and go").

## Intent

Antara is a portfolio project that the owner must defend in interviews. Two weaknesses remain that an
interviewer can find in minutes, and both are visible in the repo's own docs:

1. **Peeking.** The README's known limits say the experiment report can be read at any time, but it uses
   fixed-sample intervals. A merchant who refreshes the page daily and stops the first time it says
   "significant" will be fooled far more often than 5% of the time.
2. **The rules router is 63.3% accurate.** It scores 19/30 on its own eval. Phase 6 found the cause:
   keywords match inside other words ("hi" in "something", "this", "anything").

Phase 7 fixes both, with free tools only, and measures the result.

## Goals

- The experiment's verdict stays valid however often the page is read: **an always-valid 95%
  confidence sequence** for every lift (conversion, order value, revenue per session).
- The rules router matches **whole words and phrases**. Its eval score is measured before and after, and
  the CI gate is raised to the new measured score.
- Docs say what changed, with the measured numbers only.

## Non-goals

- Bayesian reporting, CUPED, per-agent experiments: later.
- Changing the eval cases. The set is fixed; changing it to raise the score would be gaming it.
- Gemini routing changes. The rules router is the floor that every decision falls back to.

## Anti-goals

- **No invented numbers.** The README quotes only what the eval printed.
- **No hidden behaviour change in the verdict.** The page shows which interval the verdict uses.
- **No new dependency.**

## Approaches considered (builder's call)

**Sequential testing:**
- **(a) Normal-mixture confidence sequence (mSPRT), chosen.** This is the always-valid method from
  Johari et al., the one Optimizely uses. It has a closed form in the estimate and its variance, so it
  needs no history of past reads and no new storage. Its cost: the interval is wider than the
  fixed-sample one.
- (b) Group-sequential alpha spending (O'Brien–Fleming). This needs a planned number of looks and a
  stored count of looks so far, which doesn't fit a page anyone can refresh at any time.
- (c) Bonferroni over looks. It needs the look count too, and is very conservative.

**Router:**
- **(a) Word-boundary matching, chosen.** Each keyword is matched with `\b…\b`, with the regex escaped.
  It is the smallest change that removes the known failure mode.
- (b) A token-based scorer (count hits per category, then take the best). It is a bigger behaviour
  change, and it is harder to explain the priority order.

## Design

### Confidence sequence

For a lift estimate `d` with standard error `se`, let `V = se²`. Pick a mixing variance `τ²`. The
two-sided always-valid 95% interval is:

```
d ± sqrt( V·(V+τ²)/τ² · ( 2·ln(1/α) + ln((V+τ²)/V) ) ),   α = 0.05
```

This interval holds at every read simultaneously, so stopping the first time it excludes zero keeps
the false-positive rate at or below 5%.

- **τ (builder's call, revised during Task 1):** 50% of the metric's pooled mean across both arms. The
  sequence is tightest, at about 3 standard errors, when τ is about 3 standard errors. At 50% that
  happens at a few thousand sessions an arm, which is this store's scale. The first draft said 10%, but
  that came out about 6 standard errors wide at demo scale. If the pooled mean is 0, or `se = 0`, there
  is no interval and the lift is not significant.
- `LiftEstimate` gains `seqLow` and `seqHigh`, and `significant` is computed from the sequence, not the
  fixed interval.
- The fixed 95% interval stays in the API, so the maths that existed before can still be checked.
- The Experiment page shows "always-valid 95% interval [a, b]" as the main interval. The verdict says
  "valid however often you check". The fixed interval is shown as secondary text.
- The "not enough data" rule (100 sessions and 10 conversions per arm) is unchanged.
- **Tests:**
  - the closed form against a hand-computed value;
  - the sequence always contains the fixed interval;
  - its width shrinks as n grows;
  - `se = 0` and a zero pooled mean are handled;
  - **a simulation** (seeded, A/A, many reads per run): the fixed interval's false-positive rate under
    peeking is well above 5%, and the sequence's is at or below 5%. The run is small enough to finish in
    about a second.

### Router

- `keywordCategory` matches each keyword as a whole word or phrase: `\b` boundaries, keyword escaped.
- Keywords that are already phrases keep working ("less than", "have ₹"). `₹` is not a word
  character, so the pattern is built with a boundary rule that works next to symbols: the edges are
  `(?<![\p{L}\p{N}])` and `(?![\p{L}\p{N}])` with the `u` flag.
- The keyword lists and the category priority order are unchanged.
- The pinned quirk test (`'something good'` → `GENERAL_CONVERSATION`) changes on purpose. Its new
  value is what whole-word matching gives.
- `RULES_BASELINE` is raised to the new measured score.
- The README, ARCHITECTURE and the private interview guide quote the new number, measured and not
  assumed. If the score drops, the change is reverted.

## Owner steps

None. There is no migration and no new secret. Optional: `GEMINI_LIVE_TEST=1 npm run eval`.

## Left to the builder

Exact copy on the Experiment page; the simulation's seed and size; test file layout.
