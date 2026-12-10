import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { initialSettings, SEEDED_ORDERS } from '@/lib/db/data';
import { GET as cronReset } from '@/app/api/cron/reset/route';

const SECRET = 'cron-secret-for-tests-1234567890';
const get = (auth?: string) =>
  new Request('http://localhost/api/cron/reset', { headers: auth ? { Authorization: auth } : {} });

async function dirty() {
  await repo.createOrder({
    customerId: 'guest', customerName: 'Late Night Buyer', items: [], totalAmount: 100, baseAmount: 100,
    aiInfluencedAmount: 0, status: 'pending', paymentMethod: 'Razorpay UPI', isAiAttributed: false,
  });
  await repo.updateSettings({ merchantName: 'Changed by a test' });
}

beforeEach(async () => {
  vi.stubEnv('CRON_SECRET', SECRET);
  await repo.resetDemoData();
});
afterEach(() => vi.unstubAllEnvs());

describe('GET /api/cron/reset', () => {
  it('rejects a missing or wrong secret and changes nothing', async () => {
    await dirty();
    const orders = (await repo.getOrders()).length;
    for (const auth of [undefined, 'Bearer wrong', `Basic ${SECRET}`, SECRET]) {
      const res = await cronReset(get(auth));
      expect(res.status).toBe(401);
      expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    }
    expect((await repo.getOrders()).length).toBe(orders);
  });

  it('rejects every request when CRON_SECRET is not set', async () => {
    vi.stubEnv('CRON_SECRET', '');
    expect((await cronReset(get('Bearer '))).status).toBe(401);
    expect((await cronReset(get('Bearer undefined'))).status).toBe(401);
  });

  it('puts the seed data back with the right secret', async () => {
    await dirty();
    const res = await cronReset(get(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ reset: true });
    expect((await repo.getOrders()).length).toBe(SEEDED_ORDERS.length);
    expect(await repo.getSettings()).toEqual(initialSettings());
  });

  it('in live mode (DEMO_MODE=false) keeps the store and only purges old data', async () => {
    vi.stubEnv('DEMO_MODE', 'false');
    await dirty();
    const orders = (await repo.getOrders()).length;
    const reset = vi.spyOn(repo, 'resetDemoData');
    const res = await cronReset(get(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(reset).not.toHaveBeenCalled();
    reset.mockRestore();
    expect(data).toEqual({
      purged: {
        simulatedEvents: expect.any(Number),
        oldEvents: expect.any(Number),
        webhookIds: expect.any(Number),
        rateLimitWindows: expect.any(Number),
      },
    });
    expect((await repo.getOrders()).length).toBe(orders);
    expect((await repo.getSettings()).merchantName).toBe('Changed by a test');
  });
});
