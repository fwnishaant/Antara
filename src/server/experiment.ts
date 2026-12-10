import { createHmac } from 'node:crypto';
import { repo } from '@/server/repo';
import type { Arm, ArmTotals, ExperimentConfig, ExperimentReport, ExperimentTotals, LiftEstimate, SampleRatioCheck } from '@/types';

/*
 * The A/B holdout. A session's arm is a pure function of (experiment id, session id), so every
 * server gives the same answer without storing an assignment, and restarting the experiment
 * (new id) reshuffles everyone. Holdout sessions never see AI; the report compares the arms.
 */

/** Below these, the report says "not enough data" instead of calling a result. */
export const MIN_SESSIONS = 100;
export const MIN_CONVERSIONS = 10;

const Z95 = 1.96;

/** Two-sided 95% Student t for df 1 and 2, where the series below is too rough. */
const T95_SMALL = [12.706, 4.303];

/**
 * Two-sided 95% critical value of Student's t with `df` degrees of freedom (df may be fractional,
 * as Welch–Satterthwaite gives). df ≥ 3 uses the Cornish–Fisher series around z (within 0.003 of
 * the table); below 3 it uses the table at the next lower whole df, which errs wide.
 */
export function tCritical95(df: number): number {
  if (!Number.isFinite(df)) return Z95;
  if (df < 3) return T95_SMALL[Math.max(0, Math.floor(df) - 1)];
  const z = Z95;
  const g1 = (z ** 3 + z) / 4;
  const g2 = (5 * z ** 5 + 16 * z ** 3 + 3 * z) / 96;
  const g3 = (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / 384;
  const g4 = (79 * z ** 9 + 776 * z ** 7 + 1482 * z ** 5 - 1920 * z ** 3 - 945 * z) / 92160;
  return z + g1 / df + g2 / df ** 2 + g3 / df ** 3 + g4 / df ** 4;
}

/** Welch–Satterthwaite degrees of freedom from each arm's sample variance and size. */
export function welchDf(var1: number, n1: number, var2: number, n2: number): number {
  const a = n1 >= 2 ? var1 / n1 : 0;
  const b = n2 >= 2 ? var2 / n2 : 0;
  const den = (n1 >= 2 ? a * a / (n1 - 1) : 0) + (n2 >= 2 ? b * b / (n2 - 1) : 0);
  return den > 0 ? (a + b) ** 2 / den : Infinity;
}

/**
 * Key for experiments started after deferred minor #3: with it, a session's arm cannot be worked
 * out from the public experiment id, so nobody can pick session ids to stuff one arm.
 */
function experimentSecret(): string {
  return process.env.EXPERIMENT_SECRET || process.env.CRON_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
}

/** 32-bit FNV-1a: small, fast, well spread, and identical on every server. */
export function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** No session id (dashboard tools, old clients) means treatment: nothing is withheld. */
export function armFor(sessionId: string | undefined, exp: ExperimentConfig, secret = experimentSecret()): Arm {
  if (!sessionId) return 'treatment';
  // An experiment started before keying stays on the plain hash, so its sessions keep their arms.
  const bucket = exp.keyed
    ? createHmac('sha256', secret).update(`${exp.id}:${sessionId}`).digest().readUInt32BE(0) % 100
    : fnv1a(`${exp.id}:${sessionId}`) % 100;
  return bucket < exp.holdoutPercent ? 'holdout' : 'treatment';
}

export async function currentArm(sessionId: string | undefined): Promise<{ arm: Arm; experimentId: string }> {
  const { experiment } = await repo.getSettings();
  return { arm: armFor(sessionId, experiment), experimentId: experiment.id };
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : 0);

/**
 * Mixing scale for the confidence sequence, as a share of the metric's pooled mean. The sequence is
 * tightest (about 3 standard errors) when τ is about 3 standard errors; at 0.5 that happens at a few
 * thousand sessions an arm, the scale this store reaches. Smaller shares are much wider there.
 */
export const SEQ_TAU_SHARE = 0.5;

/**
 * Half-width of an always-valid (1 − alpha) confidence sequence for an estimate with standard error
 * `se`: the normal-mixture boundary of the mixture sequential probability ratio test (Robbins;
 * Johari et al., "Always valid inference", 2017), with mixing standard deviation `tau`. It holds at
 * every read at once, so a merchant can check the report daily and stop the first time it excludes
 * zero without inflating false positives. Null when it is undefined (no variance or no scale).
 */
export function confidenceSequenceHalfWidth(se: number, tau: number, alpha = 0.05): number | null {
  if (!(se > 0) || !(tau > 0) || !Number.isFinite(se) || !Number.isFinite(tau)) return null;
  const V = se * se;
  const t2 = tau * tau;
  const half = Math.sqrt(((V * (V + t2)) / t2) * (2 * Math.log(1 / alpha) + Math.log((V + t2) / V)));
  // Underflow (τ² = 0) or overflow (huge se) must not reach the API as Infinity or NaN.
  return Number.isFinite(half) ? half : null;
}

/**
 * `pooledMean` sets the confidence sequence's mixing scale (SEQ_TAU_SHARE of it). The verdict uses
 * the confidence sequence; the fixed-sample interval is kept for reference.
 */
function lift(treatment: number, holdout: number, se: number, pooledMean: number, critical = Z95): LiftEstimate {
  const diff = treatment - holdout;
  const ciLow = diff - critical * se;
  const ciHigh = diff + critical * se;
  const seqHalf = confidenceSequenceHalfWidth(se, SEQ_TAU_SHARE * Math.abs(pooledMean));
  // With a handful of orders, Student t exceeds the sequence's ~3 se: never show an "always-valid"
  // interval narrower than the fixed-sample one.
  const half = seqHalf === null ? null : Math.max(seqHalf, critical * se);
  const seqLow = half === null ? null : diff - half;
  const seqHigh = half === null ? null : diff + half;
  return {
    diff,
    relative: holdout > 0 ? diff / holdout : null,
    ciLow,
    ciHigh,
    seqLow,
    seqHigh,
    significant: seqLow !== null && seqHigh !== null && (seqLow > 0 || seqHigh < 0),
  };
}

/** Below this p-value the split is called broken. Strict, because the page is checked often. */
export const SRM_P_THRESHOLD = 0.001;
/** Fewer exposed sessions than this (both arms together) and the split is not judged. */
export const SRM_MIN_SESSIONS = 100;

/** Complementary error function, Abramowitz–Stegun 7.1.26 (error below 1.5e-7). */
function erfc(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const r = poly * Math.exp(-x * x);
  return x >= 0 ? r : 2 - r;
}

/** Exposed sessions: a session can convert without a recorded exposure, so it counts as exposed. */
const exposedSessions = (a: ArmTotals) => Math.max(a.sessions, a.converted);

/**
 * Sample-ratio check: a chi-square goodness-of-fit test (1 degree of freedom) of the observed
 * split against the configured holdout share. A mismatch means assignment or exposure logging is
 * broken, so the lift numbers can't be trusted, however significant they look.
 */
export function sampleRatio(totals: ExperimentTotals, holdoutPercent: number): SampleRatioCheck {
  const expectedHoldoutShare = holdoutPercent / 100;
  const t = exposedSessions(totals.treatment);
  const h = exposedSessions(totals.holdout);
  const n = t + h;
  const observedHoldoutShare = n > 0 ? h / n : null;
  if (n < SRM_MIN_SESSIONS || expectedHoldoutShare <= 0 || expectedHoldoutShare >= 1) {
    return { expectedHoldoutShare, observedHoldoutShare, chiSquare: null, pValue: null, mismatch: false };
  }
  const expH = n * expectedHoldoutShare;
  const expT = n - expH;
  const chiSquare = (h - expH) ** 2 / expH + (t - expT) ** 2 / expT;
  const pValue = erfc(Math.sqrt(chiSquare / 2));
  return { expectedHoldoutShare, observedHoldoutShare, chiSquare, pValue, mismatch: pValue < SRM_P_THRESHOLD };
}

/** Sample variance of order totals from their count, sum and sum of squares. */
function orderVariance(a: ArmTotals): number {
  if (a.orders < 2) return 0;
  return Math.max(0, (a.revenueSq - (a.revenue * a.revenue) / a.orders) / (a.orders - 1));
}

export function buildReport(totals: ExperimentTotals, experiment: ExperimentConfig, includeSimulated: boolean): ExperimentReport {
  // A session can convert without a recorded exposure (a tab whose exposure was cached across a
  // restart): count it as exposed, so a rate is never above 100%.
  // The split check uses the same count (exposedSessions), so every number shares one denominator.
  const exposed = (a: ArmTotals): ArmTotals => ({ ...a, sessions: exposedSessions(a) });
  const t = exposed(totals.treatment);
  const h = exposed(totals.holdout);
  const pT = ratio(t.converted, t.sessions);
  const pH = ratio(h.converted, h.sessions);
  const aovT = ratio(t.revenue, t.orders);
  const aovH = ratio(h.revenue, h.orders);

  // Unpooled Wald interval for a difference of two proportions.
  const seConversion = Math.sqrt(ratio(pT * (1 - pT), t.sessions) + ratio(pH * (1 - pH), h.sessions));
  // Welch interval for a difference of two means, with Student t: at ~10 orders an arm, z would
  // make the interval about 7% too narrow.
  const varT = orderVariance(t);
  const varH = orderVariance(h);
  const seAov = Math.sqrt(ratio(varT, t.orders) + ratio(varH, h.orders));
  const tAov = tCritical95(welchDf(varT, t.orders, varH, h.orders));

  // Revenue per session: every exposed session is one observation, non-buyers count as 0 (they
  // add nothing to the sums). Approximation: revenueSq sums per order, so a session with two
  // orders counts its squares twice; exact when each session orders at most once.
  const rpsT = ratio(t.revenue, t.sessions);
  const rpsH = ratio(h.revenue, h.sessions);
  const sessionVariance = (a: ArmTotals) =>
    a.sessions < 2 ? 0 : Math.max(0, (a.revenueSq - (a.revenue * a.revenue) / a.sessions) / (a.sessions - 1));
  const varRpsT = sessionVariance(t);
  const varRpsH = sessionVariance(h);
  const seRps = Math.sqrt(ratio(varRpsT, t.sessions) + ratio(varRpsH, h.sessions));
  const tRps = tCritical95(welchDf(varRpsT, t.sessions, varRpsH, h.sessions));

  return {
    experiment,
    includeSimulated,
    enoughData: [t, h].every((a) => a.sessions >= MIN_SESSIONS && a.converted >= MIN_CONVERSIONS),
    arms: {
      treatment: { ...t, conversionRate: pT, aov: aovT, revenuePerSession: rpsT },
      holdout: { ...h, conversionRate: pH, aov: aovH, revenuePerSession: rpsH },
    },
    conversionLift: lift(pT, pH, seConversion, ratio(t.converted + h.converted, t.sessions + h.sessions)),
    aovLift: lift(aovT, aovH, seAov, ratio(t.revenue + h.revenue, t.orders + h.orders), tAov),
    rpsLift: lift(rpsT, rpsH, seRps, ratio(t.revenue + h.revenue, t.sessions + h.sessions), tRps),
    sampleRatio: sampleRatio(totals, experiment.holdoutPercent),
  };
}

/** True when this shopper session is in the holdout: AI routes then answer `{ arm: 'holdout' }` and do nothing. */
export async function isHoldout(sessionId: string | undefined): Promise<boolean> {
  return (await currentArm(sessionId)).arm === 'holdout';
}

/** The body an AI route returns to a holdout session. */
export const HOLDOUT_ANSWER = { arm: 'holdout' } as const;
