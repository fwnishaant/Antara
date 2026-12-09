import { describe, expect, it } from 'vitest';
import { sweepSummary } from './sweepSummary';

describe('sweepSummary', () => {
  it('says nothing was due when the sweep checked no orders', () => {
    expect(sweepSummary({ checked: 0, recovered: [], skipped: [], errors: [] })).toBe('No abandoned checkouts right now.');
  });

  it('says links were created, not sent: Antara does not deliver them', () => {
    const text = sweepSummary({
      checked: 3,
      recovered: [{ orderId: 'o1' }] as never,
      skipped: [{ orderId: 'o2' }] as never,
      errors: [{ orderId: 'o3' }] as never,
    });
    expect(text).toBe('3 abandoned: 1 recovery link(s) created, 1 holdout, 1 failed (retried next run).');
    expect(text).not.toMatch(/sent/);
  });
});
