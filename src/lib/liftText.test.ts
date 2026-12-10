import { describe, expect, it } from 'vitest';
import { intervalText, verdictText, METHOD_TEXT } from './liftText';
import type { LiftEstimate } from '@/types';

const fmt = (v: number) => `${(v * 100).toFixed(2)}%`;
const lift = (o: Partial<LiftEstimate>): LiftEstimate => ({
  diff: 0.02, relative: 0.5, ciLow: 0.005, ciHigh: 0.035, seqLow: -0.004, seqHigh: 0.044, significant: false, ...o,
});

describe('lift copy', () => {
  it('shows the always-valid interval first and the fixed-sample one second', () => {
    expect(intervalText(lift({}), fmt)).toBe('always-valid 95% interval [-0.40%, 4.40%] · fixed-sample [0.50%, 3.50%]');
  });

  it('says so when there is no always-valid interval yet', () => {
    expect(intervalText(lift({ seqLow: null, seqHigh: null }), fmt)).toBe('always-valid interval: not enough data or variation yet · fixed-sample [0.50%, 3.50%]');
  });

  it('explains that the verdict holds however often the page is checked', () => {
    expect(verdictText(true)).toBe('Significant: the always-valid 95% interval excludes zero (valid however often you check)');
    expect(verdictText(false)).toBe('Not significant yet: the always-valid 95% interval includes zero');
  });

  it('names the method', () => {
    expect(METHOD_TEXT).toContain('always-valid');
    expect(METHOD_TEXT).toContain('confidence sequence');
  });
});
