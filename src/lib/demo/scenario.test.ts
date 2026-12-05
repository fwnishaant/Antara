import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { DemoScenarioRunner } from '@/lib/demo/scenario';
import { POST as runDemo } from '@/app/api/demo/run/route';
import { POST as resetDemoRoute } from '@/app/api/demo/reset/route';

const resetDemo = () => resetDemoRoute();

const post = (body: unknown) =>
  new Request('http://localhost/api/demo/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(async () => {
  vi.stubEnv('RAZORPAY_KEY_ID', '');
  vi.stubEnv('RAZORPAY_KEY_SECRET', '');
  vi.stubEnv('DEMO_MODE', '');
  await repo.resetDemoData();
});
afterEach(() => vi.unstubAllEnvs());

describe('growth scenario', () => {
  it('runs 7 steps through the real checkout and attributes AI revenue', async () => {
    const aiBefore = (await repo.getAnalytics()).aiAttributedRevenue;
    const ordersBefore = (await repo.getOrders()).length;

    const steps = await DemoScenarioRunner.runGrowthDemo();

    expect(steps).toHaveLength(7);
    expect(steps.map((s) => s.stepIndex)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(steps.every((s) => s.status === 'completed')).toBe(true);

    const order = (await repo.getOrders())[0];
    expect((await repo.getOrders()).length).toBe(ordersBefore + 1);
    expect(order.status).toBe('completed');
    expect(order.isAiAttributed).toBe(true);
    expect(order.customerName).toBe('Demo Shopper');
    expect((await repo.getAnalytics()).aiAttributedRevenue).toBe(aiBefore + order.aiInfluencedAmount);
    expect(steps[6].description).toContain(order.orderNumber);
  });

  it('reports each step through onStep', async () => {
    const seen: number[] = [];
    await DemoScenarioRunner.runGrowthDemo({ onStep: (s) => seen.push(s.stepIndex) });
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('still works after the preferred product sells out', async () => {
    await repo.updateProduct('prod_1', { inventory: 0 });
    const steps = await DemoScenarioRunner.runGrowthDemo();
    expect(steps).toHaveLength(7);
    expect((await repo.getOrders())[0].items.some((i) => i.product.id === 'prod_1')).toBe(false);
  });
});

describe('recovery scenario', () => {
  it('runs 5 steps: failure, recovery link, paid link, recovered revenue', async () => {
    const recoveredBefore = (await repo.getAnalytics()).recoveredRevenue;
    const steps = await DemoScenarioRunner.runRecoveryDemo();

    expect(steps).toHaveLength(5);
    const order = (await repo.getOrders())[0];
    expect(order.status).toBe('recovered');
    expect(order.paymentLinkId).toMatch(/^plink_demo_/);
    expect((await repo.getAnalytics()).recoveredRevenue).toBe(recoveredBefore + order.totalAmount);
    expect(steps[2].description).toContain(order.paymentLinkId!);
  });
});

describe('scenarios with Razorpay test keys', () => {
  it('still run on the simulator, never calling Razorpay, and tag their orders simulated', async () => {
    vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_test_abc123');
    vi.stubEnv('RAZORPAY_KEY_SECRET', 'test_secret');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const before = new Set((await repo.getOrders()).map((o) => o.id));
    await DemoScenarioRunner.runGrowthDemo();
    await DemoScenarioRunner.runRecoveryDemo();
    const created = (await repo.getOrders()).filter((o) => !before.has(o.id));
    expect(created.length).toBeGreaterThanOrEqual(2);
    for (const o of created) expect(o.simulated).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('are blocked with real-money (rzp_live_) keys', async () => {
    vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_live_abc123');
    vi.stubEnv('RAZORPAY_KEY_SECRET', 'live_secret');
    const res = await runDemo(post({ scenario: 'growth' }));
    expect(res.status).toBe(403);
  });
});

describe('POST /api/demo/run', () => {
  it('returns the steps of the requested scenario', async () => {
    const res = await runDemo(post({ scenario: 'recovery' }));
    expect(res.status).toBe(200);
    expect((await res.json()).data.steps).toHaveLength(5);
  });

  it('rejects unknown scenarios', async () => {
    expect((await runDemo(post({ scenario: 'x' }))).status).toBe(400);
  });

  it('is forbidden when demo mode is disabled', async () => {
    vi.stubEnv('DEMO_MODE', 'false');
    expect((await runDemo(post({ scenario: 'growth' }))).status).toBe(403);
  });

  it.each(['growth', 'recovery'])('is forbidden with real-money Razorpay keys and creates nothing (%s)', async (scenario) => {
    vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_live_abc123');
    vi.stubEnv('RAZORPAY_KEY_SECRET', 'live_secret');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const ordersBefore = (await repo.getOrders()).length;
    const actionsBefore = (await repo.getActions()).length;

    const res = await runDemo(post({ scenario }));
    vi.unstubAllGlobals();

    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('SIMULATOR_DISABLED');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await repo.getOrders()).toHaveLength(ordersBefore);
    expect(await repo.getActions()).toHaveLength(actionsBefore);
  });
});

describe('POST /api/demo/reset', () => {
  it('resets in demo mode', async () => {
    expect((await resetDemo()).status).toBe(200);
  });

  it('is forbidden with real-money Razorpay keys and keeps real orders', async () => {
    vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_live_abc123');
    vi.stubEnv('RAZORPAY_KEY_SECRET', 'live_secret');
    const live = await repo.createOrder({
      customerId: 'cust_live',
      customerName: 'Live Shopper',
      items: [],
      status: 'pending',
      totalAmount: 100,
      baseAmount: 100,
      aiInfluencedAmount: 0,
    } as never);
    const res = await resetDemo();
    expect(res.status).toBe(403);
    expect(await repo.getOrderById(live.id)).toBeDefined();
  });
});
