import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { auth } from '@/server/auth';
import * as cronRoute from '@/app/api/cron/reconcile/route';
import * as buttonRoute from '@/app/api/reconcile/route';

const SECRET = 'cron-secret-for-tests-1234567890';
const cronGet = (authHeader?: string) =>
  new Request('http://localhost/api/cron/reconcile', { headers: authHeader ? { Authorization: authHeader } : {} });
const buttonPost = () => new Request('http://localhost/api/reconcile', { method: 'POST' });

beforeEach(async () => {
  vi.stubEnv('RAZORPAY_KEY_ID', '');
  vi.stubEnv('RAZORPAY_KEY_SECRET', '');
  vi.stubEnv('CRON_SECRET', SECRET);
  await repo.resetDemoData();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('reconciliation routes', () => {
  it('cron/reconcile rejects a missing or wrong secret with 401', async () => {
    for (const h of [undefined, 'Bearer wrong', SECRET]) expect((await cronRoute.GET(cronGet(h))).status).toBe(401);
  });

  it('cron/reconcile runs with the right secret', async () => {
    const res = await cronRoute.GET(cronGet(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ checked: 0, skippedReason: 'no_razorpay_keys' });
  });

  it('reconcile button needs merchant', async () => {
    vi.spyOn(auth, 'currentRole').mockResolvedValue('viewer');
    expect((await buttonRoute.POST(buttonPost())).status).toBe(403);
  });

  it('reconcile button runs for a merchant', async () => {
    vi.spyOn(auth, 'currentRole').mockResolvedValue('merchant');
    const res = await buttonRoute.POST(buttonPost());
    expect(res.status).toBe(200);
    expect((await res.json()).data).toHaveProperty('checked');
  });

  it.each([
    ['cron', cronRoute],
    ['button', buttonRoute],
  ])('%s route sets maxDuration to 60 s', (_name, mod) => {
    expect((mod as { maxDuration?: number }).maxDuration).toBe(60);
  });
});
