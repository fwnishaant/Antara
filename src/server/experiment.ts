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
export function armFor(sessionId: string | undefined, exp: ExperimentConfig): Arm {
  if (!sessionId) return 'treatment';
  return fnv1a(`${exp.id}:${sessionId}`) % 100 < exp.holdoutPercent ? 'holdout' : 'treatment';
}

export async function currentArm(sessionId: string | undefined): Promise<{ arm: Arm; experimentId: string }> {
  const { experiment } = await repo.getSettings();
  return { arm: armFor(sessionId, experiment), experimentId: experiment.id };
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : 0);

function lift(treatment: number, holdout: number, se: number): LiftEstimate {
  const diff = treatment - holdout;
  const ciLow = diff - Z95 * se;
  const ciHigh = diff + Z95 * se;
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
  // Welch interval for a difference of two means.
  const seAov = Math.sqrt(ratio(orderVariance(t), t.orders) + ratio(orderVariance(h), h.orders));

  return {
    experiment,
    includeSimulated,
    enoughData: [t, h].every((a) => a.sessions >= MIN_SESSIONS && a.converted >= MIN_CONVERSIONS),
    arms: {
      treatment: { ...t, conversionRate: pT, aov: aovT },
      holdout: { ...h, conversionRate: pH, aov: aovH },
    },
    conversionLift: lift(pT, pH, seConversion),
    aovLift: lift(aovT, aovH, seAov),
  };
}

/** True when this shopper session is in the holdout: AI routes then answer `{ arm: 'holdout' }` and do nothing. */
export async function isHoldout(sessionId: string | undefined): Promise<boolean> {
  return (await currentArm(sessionId)).arm === 'holdout';
}

/** The body an AI route returns to a holdout session. */
export const HOLDOUT_ANSWER = { arm: 'holdout' } as const;
