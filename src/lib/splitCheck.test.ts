import { describe, expect, it } from 'vitest';
import { splitCheckText } from '@/lib/splitCheck';

const base = { expectedHoldoutShare: 0.2, observedHoldoutShare: 0.2, chiSquare: 0, pValue: 0.42, mismatch: false };

describe('splitCheckText', () => {
  it('warns loudly on a mismatch', () => {
    expect(splitCheckText({ ...base, observedHoldoutShare: 0.251, pValue: 0.00001, mismatch: true })).toEqual({
      tone: 'alarm',
      text: "Sample ratio mismatch: expected 20% holdout, got 25.1% (p < 0.001). The split is broken; don't trust these numbers.",
    });
  });
  it('says ok quietly with the p-value', () => {
    expect(splitCheckText(base)).toEqual({ tone: 'ok', text: 'split check: ok (p = 0.42)' });
  });
  it('says nothing when the split was not judged', () => {
    expect(splitCheckText({ ...base, chiSquare: null, pValue: null })).toBeNull();
  });
});
