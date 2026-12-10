import { describe, expect, it } from 'vitest';
import { armFor, buildReport, confidenceSequenceHalfWidth, fnv1a, sampleRatio, tCritical95, welchDf } from '@/server/experiment';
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
    // z ≈ 2.3: the fixed interval excludes zero, but an always-valid one needs about 3 standard
    // errors, so the verdict waits for more data. That is the price of reading the page anytime.
    expect(r.conversionLift.significant).toBe(false);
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
    // Welch–Satterthwaite df here is about 61.2, so the critical value is t ≈ 1.9995, not z = 1.96.
    const expectedWidth = 2 * 1.9995 * Math.sqrt(800 ** 2 / 50 + 800 ** 2 / 30);
    expect(Math.abs(r.aovLift.ciHigh - r.aovLift.ciLow - expectedWidth)).toBeLessThan(1);
  });

  it('widens the AOV interval with Student t when each arm has only ~10 orders (deferred minor #6)', () => {
    const r = buildReport(
      {
        treatment: totals({ sessions: 200, converted: 10, ...revenueFor(10, 2600, 800) }),
        holdout: totals({ sessions: 200, converted: 10, ...revenueFor(10, 2400, 800) }),
      },
      exp(),
      false,
    );
    const se = Math.sqrt(800 ** 2 / 10 + 800 ** 2 / 10);
    // df = 18 here; t(18) = 2.101.
    expect((r.aovLift.ciHigh - r.aovLift.ciLow) / (2 * se)).toBeCloseTo(2.101, 2);
  });
});

describe('tCritical95', () => {
  it('matches the two-sided 95% Student t table', () => {
    for (const [df, t] of [[1, 12.706], [2, 4.303], [3, 3.182], [5, 2.571], [10, 2.228], [18, 2.101], [30, 2.042], [120, 1.98]] as const) {
      expect(tCritical95(df)).toBeCloseTo(t, 2);
    }
  });

  it('tends to z = 1.96 for large or unknown df, and is never below it', () => {
    expect(tCritical95(Infinity)).toBe(1.96);
    expect(tCritical95(Number.NaN)).toBe(1.96);
    expect(tCritical95(1e6)).toBeCloseTo(1.96, 3);
    for (let df = 1; df < 500; df += 0.5) expect(tCritical95(df)).toBeGreaterThanOrEqual(1.96);
  });

  it('is conservative below 1 df', () => {
    expect(tCritical95(0.5)).toBe(tCritical95(1));
  });
});

describe('welchDf', () => {
  it('is n1 + n2 - 2 for equal variances and sizes', () => {
    expect(welchDf(100, 10, 100, 10)).toBeCloseTo(18, 9);
  });

  it('is Infinity when no arm has two orders (the interval is then not used)', () => {
    expect(welchDf(0, 1, 0, 1)).toBe(Infinity);
    expect(welchDf(0, 0, 0, 0)).toBe(Infinity);
  });
});

describe('keyed arms (deferred minor #3)', () => {
  it('cannot be computed from the public experiment id alone', () => {
    let differs = 0;
    for (let i = 0; i < 1000; i++) {
      const s = `sess_${i}`;
      if (armFor(s, exp({ holdoutPercent: 50, keyed: true }), 'secret-a') !== armFor(s, exp({ holdoutPercent: 50 }))) differs++;
    }
    expect(differs).toBeGreaterThanOrEqual(100);
  });

  it('depends on the server secret, and is stable for one secret', () => {
    let differs = 0;
    for (let i = 0; i < 1000; i++) {
      const s = `sess_${i}`;
      const e = exp({ holdoutPercent: 50, keyed: true });
      expect(armFor(s, e, 'secret-a')).toBe(armFor(s, e, 'secret-a'));
      if (armFor(s, e, 'secret-a') !== armFor(s, e, 'secret-b')) differs++;
    }
    expect(differs).toBeGreaterThanOrEqual(100);
  });

  it('still holds out about the configured share', () => {
    let holdout = 0;
    for (let i = 0; i < 10_000; i++) if (armFor(`sess_${i}`, exp({ keyed: true }), 'secret-a') === 'holdout') holdout++;
    expect(holdout / 10_000).toBeGreaterThan(0.18);
    expect(holdout / 10_000).toBeLessThan(0.22);
  });

  it('leaves an unkeyed (pre-existing) experiment on the old hash, so a running test is not reshuffled', () => {
    for (let i = 0; i < 200; i++) {
      const s = `sess_${i}`;
      const old = fnv1a(`exp_1:${s}`) % 100 < 20 ? 'holdout' : 'treatment';
      expect(armFor(s, exp(), 'secret-a')).toBe(old);
    }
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

describe('sampleRatio', () => {
  const arm = (sessions: number) => totals({ sessions });
  it('passes an 80/20 split that matches a 20% holdout', () => {
    const r = sampleRatio({ treatment: arm(800), holdout: arm(200) }, 20);
    expect(r.mismatch).toBe(false);
    expect(r.observedHoldoutShare).toBeCloseTo(0.2);
    expect(r.pValue).toBeCloseTo(1, 5);
  });
  it('flags 75/25 against a 20% holdout at 1,000 sessions', () => {
    const r = sampleRatio({ treatment: arm(750), holdout: arm(250) }, 20);
    expect(r.chiSquare).toBeCloseTo(15.625, 3); // 50²/800 + 50²/200
    expect(r.pValue!).toBeLessThan(0.001);
    expect(r.mismatch).toBe(true);
  });
  it('does not flag a small wobble (78/22 at 1,000 sessions)', () => {
    const r = sampleRatio({ treatment: arm(780), holdout: arm(220) }, 20);
    expect(r.pValue!).toBeGreaterThan(0.05);
    expect(r.mismatch).toBe(false);
  });
  it('does not judge below 100 sessions or with a 0% holdout', () => {
    expect(sampleRatio({ treatment: arm(60), holdout: arm(30) }, 20)).toMatchObject({ mismatch: false, pValue: null });
    expect(sampleRatio({ treatment: arm(1000), holdout: arm(0) }, 0)).toMatchObject({ mismatch: false, pValue: null });
    expect(sampleRatio({ treatment: arm(0), holdout: arm(0) }, 20)).toMatchObject({ mismatch: false, pValue: null, observedHoldoutShare: null });
  });
  it('is part of the report', () => {
    const r = buildReport({ treatment: arm(750), holdout: arm(250) }, exp(), true);
    expect(r.sampleRatio.mismatch).toBe(true);
    expect(r.sampleRatio.expectedHoldoutShare).toBe(0.2);
  });
});

describe('revenue per session', () => {
  it('reports revenue / sessions per arm and a Welch interval for the difference', () => {
    // treatment: 100 sessions, 10 orders of 1,000 → 100/session; holdout: 100 sessions, 5 orders of 1,000 → 50/session
    const t = totals({ sessions: 100, converted: 10, orders: 10, revenue: 10_000, revenueSq: 10 * 1_000_000 });
    const h = totals({ sessions: 100, converted: 5, orders: 5, revenue: 5_000, revenueSq: 5 * 1_000_000 });
    const r = buildReport({ treatment: t, holdout: h }, exp({ holdoutPercent: 50 }), false);
    expect(r.arms.treatment.revenuePerSession).toBe(100);
    expect(r.arms.holdout.revenuePerSession).toBe(50);
    expect(r.rpsLift.diff).toBe(50);
    expect(r.rpsLift.ciLow).toBeLessThan(50);
    expect(r.rpsLift.ciHigh).toBeGreaterThan(50);
  });
  it('is zero with no sessions, without NaN', () => {
    const r = buildReport({ treatment: totals({}), holdout: totals({}) }, exp(), false);
    expect(r.arms.treatment.revenuePerSession).toBe(0);
    expect(Number.isNaN(r.rpsLift.ciLow)).toBe(false);
  });
});

describe('one session denominator', () => {
  it('uses the same exposed-session count for the split check, conversion and revenue per session', () => {
    // Treatment has more conversions than recorded exposures (a cached exposure across a restart).
    const r = buildReport(
      {
        treatment: totals({ sessions: 300, converted: 420, orders: 420, revenue: 420_000, revenueSq: 420_000_000 }),
        holdout: totals({ sessions: 100, converted: 10, orders: 10, revenue: 10_000, revenueSq: 10_000_000 }),
      },
      exp(),
      true,
    );
    const t = r.arms.treatment.sessions;
    const h = r.arms.holdout.sessions;
    expect(t).toBe(420);
    expect(r.arms.treatment.revenuePerSession).toBeCloseTo(420_000 / t);
    expect(r.sampleRatio.observedHoldoutShare).toBeCloseTo(h / (t + h));
  });
});

describe('always-valid confidence sequence', () => {
  it('matches the normal-mixture closed form', () => {
    // se = 0.01, τ = 0.005: V = 1e-4, τ² = 2.5e-5
    const V = 1e-4;
    const t2 = 2.5e-5;
    const expected = Math.sqrt(((V * (V + t2)) / t2) * (2 * Math.log(1 / 0.05) + Math.log((V + t2) / V)));
    expect(expected).toBeCloseTo(0.05574, 4);
    expect(confidenceSequenceHalfWidth(0.01, 0.005)).toBeCloseTo(expected, 10);
  });

  it('is undefined without a standard error or a mixing scale', () => {
    expect(confidenceSequenceHalfWidth(0, 0.01)).toBeNull();
    expect(confidenceSequenceHalfWidth(0.01, 0)).toBeNull();
  });

  it('shrinks as the estimate gets more precise', () => {
    const w = [0.04, 0.02, 0.01, 0.005].map((se) => confidenceSequenceHalfWidth(se, 0.01)!);
    for (let i = 1; i < w.length; i++) expect(w[i]).toBeLessThan(w[i - 1]);
  });

  it('always contains the fixed-sample interval, and the verdict comes from the sequence', () => {
    const r = buildReport(
      {
        treatment: totals({ sessions: 2000, converted: 260, orders: 260, revenue: 260_000, revenueSq: 300_000_000 }),
        holdout: totals({ sessions: 500, converted: 50, orders: 50, revenue: 50_000, revenueSq: 60_000_000 }),
      },
      exp(),
      true,
    );
    for (const l of [r.conversionLift, r.aovLift, r.rpsLift]) {
      expect(l.seqLow!).toBeLessThanOrEqual(l.ciLow);
      expect(l.seqHigh!).toBeGreaterThanOrEqual(l.ciHigh);
      expect(l.significant).toBe(l.seqLow! > 0 || l.seqHigh! < 0);
    }
  });

  it('gives no sequence and no verdict for empty arms', () => {
    const r = buildReport({ treatment: totals({}), holdout: totals({}) }, exp(), true);
    for (const l of [r.conversionLift, r.aovLift, r.rpsLift]) {
      expect(l.seqLow).toBeNull();
      expect(l.seqHigh).toBeNull();
      expect(l.significant).toBe(false);
    }
  });

  it('keeps the false-positive rate at 5% under peeking, where the fixed interval does not (A/A)', () => {
    let seed = 12345;
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const RUNS = 400;
    const LOOKS = 20;
    const PER_LOOK = 50;
    const P = 0.1;
    let fixedFalse = 0;
    let seqFalse = 0;
    for (let run = 0; run < RUNS; run++) {
      const conv = { treatment: 0, holdout: 0 };
      let fixedHit = false;
      let seqHit = false;
      for (let look = 1; look <= LOOKS; look++) {
        for (let i = 0; i < PER_LOOK; i++) {
          if (rand() < P) conv.treatment++;
          if (rand() < P) conv.holdout++;
        }
        const n = look * PER_LOOK;
        const arm = (c: number) => totals({ sessions: n, converted: c, orders: c, revenue: c * 1000, revenueSq: c * 1_000_000 });
        const l = buildReport({ treatment: arm(conv.treatment), holdout: arm(conv.holdout) }, exp(), true).conversionLift;
        if (l.ciLow > 0 || l.ciHigh < 0) fixedHit = true;
        if (l.significant) seqHit = true;
      }
      if (fixedHit) fixedFalse++;
      if (seqHit) seqFalse++;
    }
    console.log(`[peeking] A/A false positives over ${RUNS} runs × ${LOOKS} looks: fixed ${fixedFalse}, sequence ${seqFalse}`);
    expect(fixedFalse / RUNS).toBeGreaterThan(0.1);
    expect(seqFalse / RUNS).toBeLessThanOrEqual(0.05);
  });

  it('calls the same lift once there is enough evidence (4x the sessions)', () => {
    const r = buildReport(
      {
        treatment: totals({ sessions: 4000, converted: 200, orders: 200, revenue: 480_000, revenueSq: 480_000 ** 2 / 200 }),
        holdout: totals({ sessions: 4000, converted: 120, orders: 120, revenue: 264_000, revenueSq: 264_000 ** 2 / 120 }),
      },
      exp(),
      false,
    );
    expect(r.conversionLift.seqLow!).toBeGreaterThan(0);
    expect(r.conversionLift.significant).toBe(true);
  });

  it('still finds a real effect under peeking (10% vs 15%, power above 80%)', () => {
    let seed = 777;
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const RUNS = 200;
    let found = 0;
    for (let run = 0; run < RUNS; run++) {
      const conv = { treatment: 0, holdout: 0 };
      for (let look = 1; look <= 20; look++) {
        for (let i = 0; i < 100; i++) {
          if (rand() < 0.15) conv.treatment++;
          if (rand() < 0.1) conv.holdout++;
        }
        const n = look * 100;
        const arm = (c: number) => totals({ sessions: n, converted: c, orders: c, revenue: c * 1000, revenueSq: c * 1_000_000 });
        if (buildReport({ treatment: arm(conv.treatment), holdout: arm(conv.holdout) }, exp(), true).conversionLift.significant) {
          found++;
          break;
        }
      }
    }
    console.log(`[peeking] power at 10% vs 15%, 2000 sessions an arm: ${found}/${RUNS}`);
    expect(found / RUNS).toBeGreaterThan(0.8);
  });
});

describe('Phase 7 minors', () => {
  it('never gives an always-valid interval narrower than the fixed one, even with a handful of orders', () => {
    // 2 and 3 orders an arm: Welch df is tiny, so the t critical value is above 3
    const r = buildReport(
      {
        treatment: totals({ sessions: 200, converted: 3, orders: 3, revenue: 6000, revenueSq: 1000 ** 2 + 2000 ** 2 + 3000 ** 2 }),
        holdout: totals({ sessions: 200, converted: 2, orders: 2, revenue: 3000, revenueSq: 1000 ** 2 + 2000 ** 2 }),
      },
      exp(),
      true,
    );
    for (const l of [r.conversionLift, r.aovLift, r.rpsLift]) {
      if (l.seqLow === null || l.seqHigh === null) continue;
      expect(l.seqLow).toBeLessThanOrEqual(l.ciLow);
      expect(l.seqHigh).toBeGreaterThanOrEqual(l.ciHigh);
    }
    expect(r.aovLift.seqLow).not.toBeNull();
  });

  it('returns null rather than Infinity when the mixing scale underflows', () => {
    expect(confidenceSequenceHalfWidth(0.01, 1e-200)).toBeNull();
    expect(confidenceSequenceHalfWidth(1e200, 1)).toBeNull();
  });

  it('keeps order-value and revenue-per-session false positives at 5% under peeking (A/A)', () => {
    let seed = 4242;
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const RUNS = 300;
    let aovFalse = 0;
    let rpsFalse = 0;
    for (let run = 0; run < RUNS; run++) {
      const arms = { treatment: totals({}), holdout: totals({}) };
      let aovHit = false;
      let rpsHit = false;
      for (let look = 1; look <= 20; look++) {
        for (const a of [arms.treatment, arms.holdout]) {
          for (let i = 0; i < 100; i++) {
            a.sessions++;
            if (rand() < 0.1) {
              const total = 500 + 3000 * rand() * rand(); // skewed order values
              a.converted++;
              a.orders++;
              a.revenue += total;
              a.revenueSq += total * total;
            }
          }
        }
        const r = buildReport({ treatment: { ...arms.treatment }, holdout: { ...arms.holdout } }, exp(), true);
        if (r.aovLift.significant) aovHit = true;
        if (r.rpsLift.significant) rpsHit = true;
      }
      if (aovHit) aovFalse++;
      if (rpsHit) rpsFalse++;
    }
    console.log(`[peeking] A/A order value ${aovFalse}/${RUNS}, revenue per session ${rpsFalse}/${RUNS}`);
    expect(aovFalse / RUNS).toBeLessThanOrEqual(0.05);
    expect(rpsFalse / RUNS).toBeLessThanOrEqual(0.05);
  });
});
