import { armFor } from '@/server/experiment';
import type { NewEvent } from '@/server/repo/types';
import type { Arm, ExperimentConfig } from '@/types';

/*
 * Synthetic shoppers for the demo, so the Experiment page has something to show on a site with
 * almost no real traffic. Every event is marked `simulated: true`; the report leaves them out
 * unless the viewer switches "Include simulated traffic" on, and labels the numbers when it does.
 * The rates below are assumptions for the demo, not measurements.
 */

export const SIMULATED_SESSIONS_PER_RUN = 200;
const CONVERSION_RATE: Record<Arm, number> = { treatment: 0.045, holdout: 0.035 };
const AOV_MEAN = 2400;
const AOV_SD = 800;
const MIN_ORDER = 299;

/** A normal draw (Box–Muller) from two uniform draws. */
function normal(rand: () => number, mean: number, sd: number): number {
  const u = Math.max(rand(), Number.EPSILON);
  const v = rand();
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function generateSyntheticTraffic(exp: ExperimentConfig, sessions: number, rand: () => number = Math.random): NewEvent[] {
  const events: NewEvent[] = [];
  for (let i = 0; i < sessions; i++) {
    const sessionId = `sess_sim_${Math.floor(rand() * 36 ** 8).toString(36).padStart(8, '0')}${i.toString(36)}`;
    const arm = armFor(sessionId, exp);
    const base = { experimentId: exp.id, arm, simulated: true };
    events.push({ type: 'EXPERIMENT_EXPOSED', customerId: 'guest', sessionId, metadata: base });
    if (rand() < CONVERSION_RATE[arm]) {
      const total = Math.max(MIN_ORDER, Math.round(normal(rand, AOV_MEAN, AOV_SD)));
      events.push({
        type: 'ORDER_COMPLETED',
        customerId: 'guest',
        customerName: 'Simulated shopper',
        sessionId,
        metadata: { ...base, sessionId, total, orderId: `sim_${sessionId}` },
      });
    }
  }
  return events;
}
