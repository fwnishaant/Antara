import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { RazorpayService } from '@/lib/razorpay';
import { auth } from '@/server/auth';
import { HttpError } from '@/server/http';
import { createCheckout } from '@/server/payments';
import { MAX_SWEEP_ATTEMPTS, SWEEP_BATCH, sweepAbandonedCheckouts } from '@/server/abandoned';
import { GET as cronAbandoned } from '@/app/api/cron/abandoned/route';
import { POST as sweepRoute } from '@/app/api/abandoned/sweep/route';

const SECRET = 'cron-secret-for-tests-1234567890';
const shopper = { name: 'Asha Verma', email: 'asha@example.com', phone: '9876543210' };
const MIN = 60_000;
/** "Now" for the sweep: 31 minutes after the orders were created, past the 30-minute default. */
const later = (minutes = 31) => new Date(Date.now() + minutes * MIN);

const setHoldout = (holdoutPercent: number) =>
  repo.updateSettings({ experiment: { id: 'exp_1', holdoutPercent, startedAt: '2026-12-09T00:00:00.000Z' } });

async function pendingOrder(sessionId = 'sess_abandon_1') {
  const { orderId } = await createCheckout({ lines: [{ productId: 'prod_1', quantity: 1 }], customer: shopper, sessionId });
  return orderId;
}
const eventsFor = async (orderId: string) => (await repo.getEventsAfter(0, 100_000)).filter((e) => e.metadata.orderId === orderId);

beforeEach(async () => {
  vi.stubEnv('RAZORPAY_KEY_ID', '');
  vi.stubEnv('RAZORPAY_KEY_SECRET', '');
  vi.stubEnv('AI_MODE', 'demo');
  vi.stubEnv('CRON_SECRET', SECRET);
  await repo.resetDemoData();
  await setHoldout(0);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('sweepAbandonedCheckouts', () => {
  it('flags a pending order older than abandonAfterMinutes and sends a recovery link (treatment)', async () => {
    const orderId = await pendingOrder();
    const result = await sweepAbandonedCheckouts(later());
    expect(result.recovered).toEqual([orderId]);
    const order = (await repo.getOrderById(orderId))!;
    expect(order.status).toBe('pending');
    expect(order.abandonedAt).toBeDefined();
    expect(order.recovery?.paymentUrl).toBeTruthy();
    const types = (await eventsFor(orderId)).map((e) => e.type);
    expect(types).toContain('CART_ABANDONED');
    expect(types).toContain('AI_RECOVERY_TRIGGERED');
    expect((await eventsFor(orderId)).find((e) => e.type === 'CART_ABANDONED')!.sessionId).toBe('sess_abandon_1');
  });

  it('leaves a pending order younger than the threshold alone', async () => {
    const orderId = await pendingOrder();
    const result = await sweepAbandonedCheckouts(later(29));
    expect(result.checked).toBe(0);
    expect((await repo.getOrderById(orderId))!.abandonedAt).toBeUndefined();
  });

  it('respects a changed abandonAfterMinutes', async () => {
    await repo.updateSettings({ abandonAfterMinutes: 10 });
    const orderId = await pendingOrder();
    expect((await sweepAbandonedCheckouts(later(11))).recovered).toEqual([orderId]);
  });

  it('holdout order is flagged with recoverySkipped and gets no link', async () => {
    await setHoldout(100);
    const createLink = vi.spyOn(RazorpayService, 'createPaymentLink');
    const orderId = await pendingOrder();
    const result = await sweepAbandonedCheckouts(later());
    expect(result.skipped).toEqual([orderId]);
    expect(createLink).not.toHaveBeenCalled();
    const order = (await repo.getOrderById(orderId))!;
    expect(order.abandonedAt).toBeDefined();
    expect(order.recoverySkipped).toBe('holdout');
    expect(order.recovery).toBeUndefined();
    const abandoned = (await eventsFor(orderId)).find((e) => e.type === 'CART_ABANDONED')!;
    expect(abandoned.metadata.recoverySkipped).toBe('holdout');
  });

  it('never touches completed, failed or already-abandoned orders', async () => {
    const done = await pendingOrder('sess_done_1');
    await repo.updateOrder(done, { status: 'completed' });
    const failed = await pendingOrder('sess_fail_1');
    await repo.updateOrder(failed, { status: 'failed' });
    const flagged = await pendingOrder('sess_flag_1');
    await repo.updateOrder(flagged, { abandonedAt: new Date().toISOString() });
    const result = await sweepAbandonedCheckouts(later());
    expect(result.checked).toBe(0);
    expect((await repo.getOrderById(done))!.abandonedAt).toBeUndefined();
  });

  it(`handles at most ${SWEEP_BATCH} orders per run, oldest first`, async () => {
    const ids: string[] = [];
    for (let i = 0; i < SWEEP_BATCH + 5; i++) {
      const id = await pendingOrder(`sess_batch_${String(i).padStart(3, '0')}`);
      // Spread creation times: index 0 is the oldest.
      await repo.updateOrder(id, { createdAt: new Date(Date.now() - (100 - i) * MIN).toISOString() });
      ids.push(id);
    }
    const result = await sweepAbandonedCheckouts(new Date());
    expect(result.checked).toBe(SWEEP_BATCH);
    expect(result.recovered.sort()).toEqual(ids.slice(0, SWEEP_BATCH).sort());
    for (const id of ids.slice(SWEEP_BATCH)) expect((await repo.getOrderById(id))!.abandonedAt).toBeUndefined();
  });

  it('one order failing does not stop the sweep, and it is retried next run', async () => {
    const bad = await pendingOrder('sess_bad_1');
    const good = await pendingOrder('sess_good_1');
    const original = RazorpayService.createPaymentLink.bind(RazorpayService);
    vi.spyOn(RazorpayService, 'createPaymentLink').mockImplementation(async (...args: Parameters<typeof original>) => {
      if (JSON.stringify(args).includes(bad)) throw new HttpError(502, 'RAZORPAY_ERROR', 'Razorpay is down');
      return original(...args);
    });
    const result = await sweepAbandonedCheckouts(later());
    expect(result.recovered).toEqual([good]);
    expect(result.errors).toEqual([{ orderId: bad, code: 'RAZORPAY_ERROR' }]);
    expect((await repo.getOrderById(bad))!.abandonedAt).toBeUndefined();
    expect((await repo.getOrderById(bad))!.recoveryStatus).toBeUndefined();
  });

  it('a capture landing during the sweep leaves no payable link', async () => {
    const orderId = await pendingOrder();
    const cancel = vi.spyOn(RazorpayService, 'cancelPaymentLink').mockResolvedValue();
    const original = repo.updateOrder.bind(repo);
    vi.spyOn(repo, 'updateOrder').mockImplementation(async (id, updates) => {
      if (updates.recoveryStatus === 'done') {
        // The shopper pays the original checkout at exactly this moment.
        await original(id, { status: 'completed', razorpayPaymentId: 'pay_race' });
      }
      return original(id, updates);
    });
    const result = await sweepAbandonedCheckouts(later());
    expect(result.recovered).toEqual([]);
    expect(result.errors).toEqual([{ orderId, code: 'ALREADY_PAID' }]);
    const order = (await repo.getOrderById(orderId))!;
    expect(order.status).toBe('completed');
    expect(order.recovery).toBeUndefined();
    expect(order.paymentLinkId).toBeUndefined();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('running twice does not create a second link', async () => {
    await pendingOrder();
    const createLink = vi.spyOn(RazorpayService, 'createPaymentLink');
    await sweepAbandonedCheckouts(later());
    const second = await sweepAbandonedCheckouts(later());
    expect(second.checked).toBe(0);
    expect(createLink).toHaveBeenCalledTimes(1);
  });
});

describe('sweep routes', () => {
  const cronGet = (authHeader?: string) =>
    new Request('http://localhost/api/cron/abandoned', { headers: authHeader ? { Authorization: authHeader } : {} });

  it('cron/abandoned rejects a missing or wrong secret with 401', async () => {
    for (const h of [undefined, 'Bearer wrong', SECRET]) expect((await cronAbandoned(cronGet(h))).status).toBe(401);
    vi.stubEnv('CRON_SECRET', '');
    expect((await cronAbandoned(cronGet('Bearer '))).status).toBe(401);
  });

  it('cron/abandoned runs the sweep with the right secret', async () => {
    await pendingOrder();
    const res = await cronAbandoned(cronGet(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    const body = (await res.json()).data;
    expect(body).toMatchObject({ checked: 0, recovered: [], skipped: [], errors: [] });
  });

  it('abandoned/sweep needs merchant', async () => {
    vi.spyOn(auth, 'currentRole').mockResolvedValue('viewer');
    const res = await sweepRoute(new Request('http://localhost/api/abandoned/sweep', { method: 'POST' }));
    expect(res.status).toBe(403);
  });

  it('abandoned/sweep runs for a merchant', async () => {
    vi.spyOn(auth, 'currentRole').mockResolvedValue('merchant');
    const res = await sweepRoute(new Request('http://localhost/api/abandoned/sweep', { method: 'POST' }));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toHaveProperty('checked');
  });
});

describe('PATCH /api/settings abandonAfterMinutes', () => {
  const patch = (body: unknown) =>
    new Request('http://localhost/api/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('accepts 5 to 1440 minutes and rejects outside that', async () => {
    vi.spyOn(auth, 'currentRole').mockResolvedValue('merchant');
    const { PATCH } = await import('@/app/api/settings/route');
    expect((await PATCH(patch({ abandonAfterMinutes: 45 }))).status).toBe(200);
    expect((await repo.getSettings()).abandonAfterMinutes).toBe(45);
    expect((await PATCH(patch({ abandonAfterMinutes: 4 }))).status).toBe(400);
    expect((await PATCH(patch({ abandonAfterMinutes: 1441 }))).status).toBe(400);
  });
});

describe('final review fixes', () => {
  it('skips an abandoned order when the same customer paid a later order', async () => {
    const stale = await pendingOrder('sess_dup_1');
    const paid = await pendingOrder('sess_dup_1');
    await repo.updateOrder(paid, { status: 'completed', createdAt: new Date(Date.now() + 1000).toISOString() });
    const createLink = vi.spyOn(RazorpayService, 'createPaymentLink');
    const result = await sweepAbandonedCheckouts(later());
    expect(result.recovered).toEqual([]);
    expect(result.skipped).toEqual([stale]);
    expect(createLink).not.toHaveBeenCalled();
    expect((await repo.getOrderById(stale))!).toMatchObject({ recoverySkipped: 'superseded' });
    expect((await repo.getOrderById(stale))!.abandonedAt).toBeDefined();
  });

  it(`gives up on an order after ${MAX_SWEEP_ATTEMPTS} failed attempts so it stops blocking newer ones`, async () => {
    const bad = await pendingOrder('sess_perm_1');
    vi.spyOn(RazorpayService, 'createPaymentLink').mockRejectedValue(new HttpError(502, 'RAZORPAY_ERROR', 'rejected'));
    for (let i = 0; i < MAX_SWEEP_ATTEMPTS; i++) await sweepAbandonedCheckouts(later());
    const order = (await repo.getOrderById(bad))!;
    expect(order.abandonedAt).toBeDefined();
    expect(order.recoveryAttempts).toBe(MAX_SWEEP_ATTEMPTS);
    expect((await sweepAbandonedCheckouts(later())).checked).toBe(0);
  });

  it('leaves pending orders older than a day alone (no backfill of old checkouts)', async () => {
    const old = await pendingOrder('sess_old_1');
    await repo.updateOrder(old, { createdAt: new Date(Date.now() - 25 * 60 * MIN).toISOString() });
    expect((await sweepAbandonedCheckouts(new Date())).checked).toBe(0);
  });
});
