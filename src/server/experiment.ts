import { createHmac } from 'node:crypto';
import { repo } from '@/server/repo';
import type { Arm, ArmTotals, ExperimentConfig, ExperimentReport, ExperimentTotals, LiftEstimate } from '@/types';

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

function lift(treatment: number, holdout: number, se: number, critical = Z95): LiftEstimate {
  const diff = treatment - holdout;
  const ciLow = diff - critical * se;
  const ciHigh = diff + critical * se;
  return {
    diff,
    relative: holdout > 0 ? diff / holdout : null,
    ciLow,
    ciHigh,
    significant: se > 0 && (ciLow > 0 || ciHigh < 0),
  };
}

/** Sample variance of order totals from their count, sum and sum of squares. */
function orderVariance(a: ArmTotals): number {
  if (a.orders < 2) return 0;
  return Math.max(0, (a.revenueSq - (a.revenue * a.revenue) / a.orders) / (a.orders - 1));
}

export function buildReport(totals: ExperimentTotals, experiment: ExperimentConfig, includeSimulated: boolean): ExperimentReport {
  // A session can convert without a recorded exposure (a tab whose exposure was cached across a
  // restart): count it as exposed, so a rate is never above 100%.
  const exposed = (a: ArmTotals): ArmTotals => ({ ...a, sessions: Math.max(a.sessions, a.converted) });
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

  return {
    experiment,
    includeSimulated,
    enoughData: [t, h].every((a) => a.sessions >= MIN_SESSIONS && a.converted >= MIN_CONVERSIONS),
    arms: {
      treatment: { ...t, conversionRate: pT, aov: aovT },
      holdout: { ...h, conversionRate: pH, aov: aovH },
    },
    conversionLift: lift(pT, pH, seConversion),
    aovLift: lift(aovT, aovH, seAov, tAov),
  };
}

/** True when this shopper session is in the holdout: AI routes then answer `{ arm: 'holdout' }` and do nothing. */
export async function isHoldout(sessionId: string | undefined): Promise<boolean> {
  return (await currentArm(sessionId)).arm === 'holdout';
}

/** The body an AI route returns to a holdout session. */
export const HOLDOUT_ANSWER = { arm: 'holdout' } as const;
