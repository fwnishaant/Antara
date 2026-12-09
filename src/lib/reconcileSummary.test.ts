import { describe, expect, it } from 'vitest';
import { reconcileSummary } from './reconcileSummary';

describe('reconcileSummary', () => {
  it('counts what was checked, repaired and left', () => {
    expect(reconcileSummary({ checked: 4, repaired: 1, untouched: 3, errors: 0 })).toBe('Checked 4 · repaired 1 · left 3');
  });
  it('adds failures when there are any', () => {
    expect(reconcileSummary({ checked: 3, repaired: 1, untouched: 1, errors: 1 })).toBe('Checked 3 · repaired 1 · left 1 · 1 failed');
  });
  it('explains a skipped run without Razorpay keys', () => {
    expect(reconcileSummary({ checked: 0, repaired: 0, untouched: 0, errors: 0, skippedReason: 'no_razorpay_keys' })).toBe(
      'Nothing to reconcile: no Razorpay keys (simulated payments only)',
    );
  });
});
