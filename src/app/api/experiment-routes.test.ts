import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { auth } from '@/server/auth';
import { armFor } from '@/server/experiment';
import { generateSyntheticTraffic } from '@/server/experiment-traffic';
import { GET as getReport } from '@/app/api/experiment/route';
import { POST as exposure } from '@/app/api/experiment/exposure/route';
import { POST as restart } from '@/app/api/experiment/restart/route';
import { POST as traffic } from '@/app/api/demo/experiment-traffic/route';
import type { ExperimentReport } from '@/types';

const request = (url: string, method = 'GET', body?: unknown) =>
  new Request(`http://localhost${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.1.0.${Math.floor(Math.random() * 250)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const report = async (includeSimulated: boolean): Promise<ExperimentReport> => {
  const res = await getReport(request(`/api/experiment?includeSimulated=${includeSimulated}`));
  expect(res.status).toBe(200);
  return (await res.json()).data;
};

beforeEach(async () => {
  vi.stubEnv('RAZORPAY_KEY_ID', '');
  vi.stubEnv('RAZORPAY_KEY_SECRET', '');
  vi.stubEnv('DEMO_MODE', 'true');
  vi.spyOn(auth, 'currentRole').mockResolvedValue('merchant');
  await repo.resetDemoData();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('POST /api/experiment/exposure', () => {
  it('returns the same arm as armFor and records one EXPERIMENT_EXPOSED', async () => {
    const { experiment } = await repo.getSettings();
    const res = await exposure(request('/api/experiment/exposure', 'POST', { sessionId: 'sess_exposure_1' }));
    expect(res.status).toBe(200);
    const body = (await res.json()).data;
    expect(body).toEqual({ arm: armFor('sess_exposure_1', experiment), experimentId: experiment.id });
    const exposures = (await repo.getEventsAfter(0, 10_000)).filter((e) => e.type === 'EXPERIMENT_EXPOSED' && e.sessionId === 'sess_exposure_1');
    expect(exposures).toHaveLength(1);
    expect(exposures[0].metadata).toEqual({ experimentId: experiment.id, arm: body.arm });
  });

  it('rejects a short sessionId with 400', async () => {
    const res = await exposure(request('/api/experiment/exposure', 'POST', { sessionId: 'short' }));
    expect(res.status).toBe(400);
  });

  it('needs no sign-in (shoppers call it)', async () => {
    vi.spyOn(auth, 'currentRole').mockResolvedValue(null);
    const res = await exposure(request('/api/experiment/exposure', 'POST', { sessionId: 'sess_anonymous_1' }));
    expect(res.status).toBe(200);
  });
});

describe('GET /api/experiment', () => {
  it('excludes simulated traffic by default and includes it on request', async () => {
    const res = await traffic(request('/api/demo/experiment-traffic', 'POST'));
    expect(res.status).toBe(200);
    expect((await res.json()).data.inserted).toBeGreaterThan(200);

    const real = await report(false);
    expect(real.arms.treatment.sessions + real.arms.holdout.sessions).toBe(0);
    expect(real.includeSimulated).toBe(false);

    const withSim = await report(true);
    expect(withSim.arms.treatment.sessions + withSim.arms.holdout.sessions).toBe(200);
    expect(withSim.includeSimulated).toBe(true);
  });

  it('needs a signed-in viewer', async () => {
    vi.spyOn(auth, 'currentRole').mockResolvedValue(null);
    expect((await getReport(request('/api/experiment'))).status).toBe(401);
  });
});

describe('POST /api/experiment/restart', () => {
  it('needs merchant', async () => {
    vi.spyOn(auth, 'currentRole').mockResolvedValue('viewer');
    expect((await restart(request('/api/experiment/restart', 'POST', { holdoutPercent: 30 }))).status).toBe(403);
  });

  it('rejects holdoutPercent 51 and a fraction', async () => {
    expect((await restart(request('/api/experiment/restart', 'POST', { holdoutPercent: 51 }))).status).toBe(400);
    expect((await restart(request('/api/experiment/restart', 'POST', { holdoutPercent: 12.5 }))).status).toBe(400);
  });

  it('starts fresh numbers under a new experiment id', async () => {
    await traffic(request('/api/demo/experiment-traffic', 'POST'));
    const before = (await repo.getSettings()).experiment;
    const res = await restart(request('/api/experiment/restart', 'POST', { holdoutPercent: 30 }));
    expect(res.status).toBe(200);
    const after: ExperimentReport = (await res.json()).data;
    expect(after.experiment.id).not.toBe(before.id);
    expect(after.experiment.holdoutPercent).toBe(30);
    expect((await repo.getSettings()).experiment.id).toBe(after.experiment.id);
    const withSim = await report(true);
    expect(withSim.arms.treatment.sessions + withSim.arms.holdout.sessions).toBe(0);
  });
});

describe('POST /api/demo/experiment-traffic', () => {
  it('is refused when demo tools are disabled', async () => {
    vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_live_abc123');
    vi.stubEnv('RAZORPAY_KEY_SECRET', 'secret');
    const res = await traffic(request('/api/demo/experiment-traffic', 'POST'));
    expect(res.status).toBe(403);
  });

  it('needs merchant', async () => {
    vi.spyOn(auth, 'currentRole').mockResolvedValue('viewer');
    expect((await traffic(request('/api/demo/experiment-traffic', 'POST'))).status).toBe(403);
  });
});

describe('generateSyntheticTraffic', () => {
  it('marks every event simulated and splits arms by armFor', () => {
    let seed = 42;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const exp = { id: 'exp_gen', holdoutPercent: 50, startedAt: '2026-12-09T00:00:00.000Z' };
    const events = generateSyntheticTraffic(exp, 300, rand);
    const exposures = events.filter((e) => e.type === 'EXPERIMENT_EXPOSED');
    expect(exposures).toHaveLength(300);
    for (const e of events) {
      expect(e.metadata.simulated).toBe(true);
      expect(e.metadata.experimentId).toBe('exp_gen');
      expect(e.sessionId.startsWith('sess_sim_')).toBe(true);
      expect(e.metadata.arm).toBe(armFor(e.sessionId, exp));
    }
    const conversions = events.filter((e) => e.type === 'ORDER_COMPLETED');
    expect(conversions.length).toBeGreaterThan(0);
    for (const c of conversions) expect(c.metadata.total).toBeGreaterThan(0);
  });
});
