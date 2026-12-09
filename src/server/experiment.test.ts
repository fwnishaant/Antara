import { describe, expect, it } from 'vitest';
import { armFor, buildReport, fnv1a } from '@/server/experiment';
import type { ArmTotals, ExperimentConfig } from '@/types';

const exp = (overrides: Partial<ExperimentConfig> = {}): ExperimentConfig => ({
  id: 'exp_1',
  holdoutPercent: 20,
  startedAt: '2026-12-09T00:00:00.000Z',
  ...overrides,
});

const totals = (t: Partial<ArmTotals>): ArmTotals => ({
  sessions: 0,
  converted: 0,
  orders: 0,
  revenue: 0,
  revenueSq: 0,
  ...t,
});

/** revenue and revenueSq for `n` orders with the given mean and sample standard deviation. */
function revenueFor(n: number, mean: number, sd: number) {
  const revenue = n * mean;
  const revenueSq = sd * sd * (n - 1) + (revenue * revenue) / n;
  return { orders: n, revenue, revenueSq };
}

describe('fnv1a', () => {
  it('matches the reference 32-bit FNV-1a values', () => {
    expect(fnv1a('')).toBe(0x811c9dc5);
    expect(fnv1a('a')).toBe(0xe40c292c);
  });
});

describe('armFor', () => {
  it('gives the same arm for the same session every time', () => {
    const first = armFor('sess_stable_1', exp());
    for (let i = 0; i < 100; i++) expect(armFor('sess_stable_1', exp())).toBe(first);
  });

  it('treats a missing session as treatment', () => {
    expect(armFor(undefined, exp({ holdoutPercent: 100 }))).toBe('treatment');
  });

  it('puts nobody in holdout at 0% and everybody at 100%', () => {
    for (let i = 0; i < 1000; i++) {
      expect(armFor(`sess_${i}`, exp({ holdoutPercent: 0 }))).toBe('treatment');
      expect(armFor(`sess_${i}`, exp({ holdoutPercent: 100 }))).toBe('holdout');
    }
  });

  it('holds out about the configured share of sessions', () => {
    let holdout = 0;
    for (let i = 0; i < 10_000; i++) if (armFor(`sess_${i}`, exp()) === 'holdout') holdout++;
    expect(holdout / 10_000).toBeGreaterThan(0.18);
    expect(holdout / 10_000).toBeLessThan(0.22);
  });

  it('reshuffles sessions when the experiment id changes', () => {
    let changed = 0;
    for (let i = 0; i < 1000; i++) {
      if (armFor(`sess_${i}`, exp({ id: 'exp_a', holdoutPercent: 50 })) !== armFor(`sess_${i}`, exp({ id: 'exp_b', holdoutPercent: 50 }))) changed++;
    }
    expect(changed).toBeGreaterThanOrEqual(100);
  });
});

describe('buildReport', () => {
  it('reports conversion lift with a 95% confidence interval', () => {
    const r = buildReport(
      {
        treatment: totals({ sessions: 1000, converted: 50, orders: 50, revenue: 120_000, revenueSq: 120_000 ** 2 / 50 }),
        holdout: totals({ sessions: 1000, converted: 30, orders: 30, revenue: 66_000, revenueSq: 66_000 ** 2 / 30 }),
      },
      exp(),
      false,
    );
    expect(r.conversionLift.diff).toBeCloseTo(0.02, 9);
    expect(r.conversionLift.relative).toBeCloseTo(2 / 3, 4);
    expect(r.conversionLift.ciLow).toBeGreaterThan(0);
    expect(r.conversionLift.significant).toBe(true);
    expect(r.enoughData).toBe(true);
    expect(r.arms.treatment.conversionRate).toBeCloseTo(0.05, 9);
    expect(r.arms.holdout.aov).toBeCloseTo(2200, 6);
    expect(r.includeSimulated).toBe(false);
  });

  it('says there is not enough data below 100 sessions in an arm, but still computes the interval', () => {
    const r = buildReport(
      {
        treatment: totals({ sessions: 99, converted: 20, orders: 20, revenue: 40_000 }),
        holdout: totals({ sessions: 1000, converted: 30, orders: 30, revenue: 60_000 }),
      },
      exp(),
      false,
    );
    expect(r.enoughData).toBe(false);
    expect(typeof r.conversionLift.significant).toBe('boolean');
    expect(r.conversionLift.ciHigh).toBeGreaterThan(r.conversionLift.ciLow);
  });

  it('says there is not enough data below 10 conversions in an arm', () => {
    const r = buildReport(
      { treatment: totals({ sessions: 500, converted: 9, orders: 9 }), holdout: totals({ sessions: 500, converted: 20, orders: 20 }) },
      exp(),
      false,
    );
    expect(r.enoughData).toBe(false);
  });

  it('has no relative lift when the holdout never converted', () => {
    const r = buildReport(
      { treatment: totals({ sessions: 200, converted: 10, orders: 10, revenue: 1000 }), holdout: totals({ sessions: 200 }) },
      exp(),
      false,
    );
    expect(r.conversionLift.relative).toBeNull();
  });

  it('never produces NaN when both arms are empty', () => {
    const r = buildReport({ treatment: totals({}), holdout: totals({}) }, exp(), true);
    const json = JSON.stringify(r);
    expect(json).not.toContain('NaN');
    expect(r.arms.treatment.conversionRate).toBe(0);
    expect(r.arms.holdout.aov).toBe(0);
    expect(r.conversionLift.relative).toBeNull();
    expect(r.aovLift.relative).toBeNull();
    for (const v of [r.conversionLift.diff, r.conversionLift.ciLow, r.conversionLift.ciHigh, r.aovLift.diff, r.aovLift.ciLow, r.aovLift.ciHigh]) {
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('uses a Welch interval for the AOV difference', () => {
    const r = buildReport(
      {
        treatment: totals({ sessions: 1000, converted: 50, ...revenueFor(50, 2600, 800) }),
        holdout: totals({ sessions: 1000, converted: 30, ...revenueFor(30, 2400, 800) }),
      },
      exp(),
      false,
    );
    expect(r.aovLift.diff).toBeCloseTo(200, 6);
    const expectedWidth = 2 * 1.96 * Math.sqrt(800 ** 2 / 50 + 800 ** 2 / 30);
    expect(Math.abs(r.aovLift.ciHigh - r.aovLift.ciLow - expectedWidth)).toBeLessThan(1);
  });
});

describe('final review: conversions without a recorded exposure', () => {
  it('never reports a rate above 100% or NaN when converted sessions exceed exposed ones', () => {
    const arm = { sessions: 2, converted: 5, orders: 5, revenue: 5000, revenueSq: 5_000_000 };
    const r = buildReport({ treatment: arm, holdout: arm }, { id: 'e', holdoutPercent: 20, startedAt: '2026-12-09T00:00:00.000Z' }, false);
    expect(r.arms.treatment.conversionRate).toBeLessThanOrEqual(1);
    expect(r.arms.treatment.sessions).toBe(5);
    for (const v of [r.conversionLift.diff, r.conversionLift.ciLow, r.conversionLift.ciHigh]) expect(Number.isFinite(v)).toBe(true);
  });
});
