import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { POST as createOrder } from '@/app/api/payments/create-order/route';
import { POST as verify } from '@/app/api/payments/verify/route';
import { POST as simulate } from '@/app/api/payments/simulate/route';
import { POST as webhook } from '@/app/api/webhooks/razorpay/route';
import { POST as recoveryPreview } from '@/app/api/ai/recovery/route';

const DEMO_WEBHOOK_SECRET = 'antara_demo_webhook_secret';
const shopper = { name: 'Asha Verma', email: 'asha@example.com', phone: '9876543210' };

const post = (body: unknown) =>
  new Request('http://localhost/api/x', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

function webhookRequest(rawBody: string, opts: { eventId?: string; signature?: string } = {}) {
  const signature =
    opts.signature ?? crypto.createHmac('sha256', DEMO_WEBHOOK_SECRET).update(rawBody).digest('hex');
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'x-razorpay-signature': signature };
  if (opts.eventId) headers['x-razorpay-event-id'] = opts.eventId;
  return new Request('http://localhost/api/webhooks/razorpay', { method: 'POST', headers, body: rawBody });
}

async function json(res: Response) {
  return (await res.json()) as { data?: any; error?: { code: string; message: string } };
}

async function newCheckout() {
  const res = await createOrder(post({ lines: [{ productId: 'prod_1', quantity: 1 }], customer: shopper }));
  expect(res.status).toBe(200);
  return (await json(res)).data as { orderId: string; razorpayOrderId: string; amountPaise: number };
}

const paymentsFor = async (rzpOrderId: string) => (await repo.getPayments()).filter((p) => p.razorpayOrderId === rzpOrderId);

beforeEach(async () => {
  vi.stubEnv('RAZORPAY_KEY_ID', '');
  vi.stubEnv('RAZORPAY_KEY_SECRET', '');
  vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', '');
  vi.stubEnv('DEMO_MODE', '');
  await repo.resetDemoData();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('POST /api/payments/create-order', () => {
  it('ignores client-sent amounts and charges the server price', async () => {
    const res = await createOrder(
      post({ lines: [{ productId: 'prod_1', quantity: 1, price: 1 }], customer: shopper, amount: 1 })
    );
    const data = (await json(res)).data;
    expect(data.amountPaise).toBe((await repo.getProductById('prod_1'))!.price * 100);
  });

  it('rejects an invalid customer or empty cart', async () => {
    expect((await createOrder(post({ lines: [{ productId: 'prod_1', quantity: 1 }], customer: { ...shopper, phone: '1' } }))).status).toBe(400);
    expect((await createOrder(post({ lines: [], customer: shopper }))).status).toBe(400);
  });

  it('returns PricingError codes as 400s', async () => {
    const res = await createOrder(post({ lines: [{ productId: 'nope', quantity: 1 }], customer: shopper }));
    expect(res.status).toBe(400);
    expect((await json(res)).error!.code).toBe('UNKNOWN_PRODUCT');
  });
});

describe('POST /api/payments/verify', () => {
  it('rejects the old hardcoded demo signature', async () => {
    const { razorpayOrderId } = await newCheckout();
    const res = await verify(
      post({ razorpay_order_id: razorpayOrderId, razorpay_payment_id: 'pay_x', razorpay_signature: 'valid_demo_sig' })
    );
    expect(res.status).toBe(400);
    expect((await json(res)).error!.code).toBe('INVALID_SIGNATURE');
  });

  it('completes the order with a simulator-signed payment', async () => {
    const { orderId, razorpayOrderId } = await newCheckout();
    const sim = (await json(await simulate(post({ outcome: 'success', razorpayOrderId })))).data;
    expect(sim.razorpay_order_id).toBe(razorpayOrderId);
    expect(sim.razorpay_payment_id).toMatch(/^pay_demo_/);

    const res = await verify(post(sim));
    expect(res.status).toBe(200);
    const data = (await json(res)).data;
    expect(data.order.id).toBe(orderId);
    expect(data.order.status).toBe('completed');
    expect(data.alreadyProcessed).toBe(false);
  });

  it('then a webhook for the same payment does not double count', async () => {
    const { razorpayOrderId } = await newCheckout();
    const sim = (await json(await simulate(post({ outcome: 'success', razorpayOrderId })))).data;
    await verify(post(sim));

    const body = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: sim.razorpay_payment_id, order_id: razorpayOrderId, method: 'upi', amount: 1 } } },
    });
    const res = await webhook(webhookRequest(body, { eventId: 'evt_cap_1' }));
    expect(res.status).toBe(200);
    expect(await paymentsFor(razorpayOrderId)).toHaveLength(1);
  });
});

describe('POST /api/payments/simulate', () => {
  it('is forbidden when real-money (rzp_live_) keys are configured', async () => {
    const { razorpayOrderId } = await newCheckout();
    const ordersBefore = (await repo.getOrders()).length;
    vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_live_abc123');
    vi.stubEnv('RAZORPAY_KEY_SECRET', 'live_secret');
    const res = await simulate(post({ outcome: 'success', razorpayOrderId }));
    expect(res.status).toBe(403);
    expect((await json(res)).error!.code).toBe('SIMULATOR_DISABLED');
    expect((await repo.getOrders()).length).toBe(ordersBefore);
  });

  it('refuses a real (non-simulated) Razorpay test order', async () => {
    vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_test_abc123');
    vi.stubEnv('RAZORPAY_KEY_SECRET', 'test_secret');
    const order = await repo.createOrder({
      customerId: 'guest', customerName: 'Real Shopper', items: [], totalAmount: 500, baseAmount: 500,
      aiInfluencedAmount: 0, status: 'pending', paymentMethod: 'Razorpay UPI', isAiAttributed: false,
      razorpayOrderId: 'order_realtest123',
    });
    const res = await simulate(post({ outcome: 'success', razorpayOrderId: order.razorpayOrderId }));
    expect(res.status).toBe(403);
    expect((await json(res)).error!.code).toBe('NOT_SIMULATED');
    const fail = await simulate(post({ outcome: 'failure', razorpayOrderId: order.razorpayOrderId }));
    expect(fail.status).toBe(403);
    expect((await repo.getOrderById(order.id))!.status).toBe('pending');
  });

  it('with test keys, a simulated order is signed by the simulator and verified', async () => {
    vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_test_abc123');
    vi.stubEnv('RAZORPAY_KEY_SECRET', 'test_secret');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { createCheckout } = await import('@/server/payments');
    const checkout = await createCheckout({ lines: [{ productId: 'prod_1', quantity: 1 }], customer: shopper, simulated: true });
    expect(checkout.mode).toBe('demo');
    const sim = (await json(await simulate(post({ outcome: 'success', razorpayOrderId: checkout.razorpayOrderId })))).data;
    const res = await verify(post(sim));
    expect(res.status).toBe(200);
    const order = (await repo.getOrderById(checkout.orderId))!;
    expect(order).toMatchObject({ status: 'completed', simulated: true });
    expect((await paymentsFor(checkout.razorpayOrderId))[0].simulated).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('is forbidden when demo mode is disabled', async () => {
    const { razorpayOrderId } = await newCheckout();
    vi.stubEnv('DEMO_MODE', 'false');
    const res = await simulate(post({ outcome: 'success', razorpayOrderId }));
    expect(res.status).toBe(403);
  });

  it('404s success simulation for an unknown order', async () => {
    const res = await simulate(post({ outcome: 'success', razorpayOrderId: 'order_nope' }));
    expect(res.status).toBe(404);
  });

  it('simulates failure then recovery-link payment', async () => {
    const { orderId, razorpayOrderId } = await newCheckout();
    const failed = (await json(await simulate(post({ outcome: 'failure', razorpayOrderId })))).data;
    expect(failed.order.status).toBe('failed');
    expect(failed.recovery.paymentLinkId).toMatch(/^plink_demo_/);

    const paid = (await json(await simulate(post({ outcome: 'link_paid', paymentLinkId: failed.recovery.paymentLinkId })))).data;
    expect(paid.order.id).toBe(orderId);
    expect(paid.order.status).toBe('recovered');
  });

  it('rejects an unknown outcome', async () => {
    expect((await simulate(post({ outcome: 'refund', razorpayOrderId: 'x' }))).status).toBe(400);
  });
});

describe('POST /api/webhooks/razorpay', () => {
  const capturedBody = (orderId: string, paymentId = 'pay_wh_1') =>
    JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: paymentId, order_id: orderId, method: 'card', amount: 100 } } },
    });

  it('rejects a wrong signature before touching state', async () => {
    const { razorpayOrderId } = await newCheckout();
    const res = await webhook(webhookRequest(capturedBody(razorpayOrderId), { signature: 'a'.repeat(64) }));
    expect(res.status).toBe(400);
    expect((await json(res)).error!.code).toBe('INVALID_SIGNATURE');
    expect((await repo.getOrderByRazorpayOrderId(razorpayOrderId))!.status).toBe('pending');
  });

  it('rejects a missing signature', async () => {
    const req = new Request('http://localhost/api/webhooks/razorpay', { method: 'POST', body: '{}' });
    expect((await webhook(req)).status).toBe(400);
  });

  it('rejects a correctly signed but malformed body', async () => {
    const res = await webhook(webhookRequest('{'));
    expect(res.status).toBe(400);
    expect((await json(res)).error!.code).toBe('INVALID_JSON');
  });

  it('completes an order on payment.captured and ignores a replay of the same event', async () => {
    const { razorpayOrderId } = await newCheckout();
    const body = capturedBody(razorpayOrderId);

    const first = await webhook(webhookRequest(body, { eventId: 'evt_1' }));
    expect(first.status).toBe(200);
    expect((await repo.getOrderByRazorpayOrderId(razorpayOrderId))!.status).toBe('completed');

    const replay = await webhook(webhookRequest(body, { eventId: 'evt_1' }));
    expect(replay.status).toBe(200);
    expect((await json(replay)).data).toEqual({ duplicate: true });
    expect(await paymentsFor(razorpayOrderId)).toHaveLength(1);
  });

  it('dedupes by body hash when no event id header is present', async () => {
    const { razorpayOrderId } = await newCheckout();
    const body = capturedBody(razorpayOrderId);
    await webhook(webhookRequest(body));
    const replay = await webhook(webhookRequest(body));
    expect((await json(replay)).data).toEqual({ duplicate: true });
  });

  it('answers 503 while another server is creating the recovery link, and a later retry finishes it', async () => {
    const { orderId, razorpayOrderId } = await newCheckout();
    await repo.updateOrder(orderId, { status: 'failed', recoveryStatus: 'pending', recoveryClaimedAt: new Date().toISOString() });
    const failedBody = JSON.stringify({
      event: 'payment.failed',
      payload: { payment: { entity: { id: 'pay_busy', order_id: razorpayOrderId } } },
    });
    const busy = await webhook(webhookRequest(failedBody, { eventId: 'evt_busy' }));
    expect(busy.status).toBe(503);
    expect((await json(busy)).error?.code).toBe('RETRY_LATER');

    // The other server crashed: its claim goes stale, and Razorpay's retry of the same event completes the work.
    await repo.updateOrder(orderId, { recoveryClaimedAt: new Date(Date.now() - 10 * 60_000).toISOString() });
    const retry = await webhook(webhookRequest(failedBody, { eventId: 'evt_busy' }));
    expect(retry.status).toBe(200);
    expect((await repo.getOrderById(orderId))!.recoveryStatus).toBe('done');
  });

  it('payment_link.paid for a link whose id was never saved is matched by reference_id', async () => {
    const { orderId } = await newCheckout();
    await repo.updateOrder(orderId, { status: 'failed' });
    const body = JSON.stringify({
      event: 'payment_link.paid',
      payload: {
        payment_link: { entity: { id: 'plink_orphan_wh', reference_id: orderId } },
        payment: { entity: { id: 'pay_orphan_wh' } },
      },
    });
    const res = await webhook(webhookRequest(body, { eventId: 'evt_orphan' }));
    expect(res.status).toBe(200);
    expect(await repo.getOrderById(orderId)).toMatchObject({ status: 'recovered', paymentLinkId: 'plink_orphan_wh' });
  });

  it('handles payment.failed then payment_link.paid', async () => {
    const { orderId, razorpayOrderId } = await newCheckout();
    const failedBody = JSON.stringify({
      event: 'payment.failed',
      payload: {
        payment: {
          entity: { id: 'pay_f', order_id: razorpayOrderId, error_code: 'BAD_REQUEST_ERROR', error_description: 'Declined' },
        },
      },
    });
    expect((await webhook(webhookRequest(failedBody, { eventId: 'evt_f' }))).status).toBe(200);
    const linkId = (await repo.getOrderById(orderId))!.paymentLinkId!;
    expect(linkId).toBeTruthy();

    const paidBody = JSON.stringify({
      event: 'payment_link.paid',
      payload: { payment_link: { entity: { id: linkId } }, payment: { entity: { id: 'pay_link_1' } } },
    });
    expect((await webhook(webhookRequest(paidBody, { eventId: 'evt_p' }))).status).toBe(200);
    expect((await repo.getOrderById(orderId))!.status).toBe('recovered');
  });

  it('acknowledges events for unknown orders without retry loops', async () => {
    const res = await webhook(webhookRequest(capturedBody('order_unknown'), { eventId: 'evt_u' }));
    expect(res.status).toBe(200);
    expect((await json(res)).data).toEqual({ ignored: 'unknown_order' });
  });

  it('acknowledges a late failure for an already-paid order', async () => {
    const { razorpayOrderId } = await newCheckout();
    await webhook(webhookRequest(capturedBody(razorpayOrderId), { eventId: 'evt_ok' }));
    const lateFail = JSON.stringify({
      event: 'payment.failed',
      payload: { payment: { entity: { id: 'pay_late', order_id: razorpayOrderId } } },
    });
    const res = await webhook(webhookRequest(lateFail, { eventId: 'evt_late' }));
    expect(res.status).toBe(200);
    expect((await json(res)).data).toEqual({ ignored: 'already_paid' });
    expect((await repo.getOrderByRazorpayOrderId(razorpayOrderId))!.status).toBe('completed');
  });

  it('acknowledges unrelated event types', async () => {
    const res = await webhook(webhookRequest(JSON.stringify({ event: 'refund.created', payload: {} }), { eventId: 'evt_r' }));
    expect(res.status).toBe(200);
    expect((await json(res)).data).toEqual({ ignored: true });
  });
});

describe('POST /api/ai/recovery (preview)', () => {
  it('requires customerId and cartValue instead of inventing them', async () => {
    const res = await recoveryPreview(post({}) as any);
    expect(res.status).toBe(400);
  });

  it('is disabled when live Razorpay keys are configured', async () => {
    vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_test_abc123');
    vi.stubEnv('RAZORPAY_KEY_SECRET', 'live_secret');
    const res = await recoveryPreview(post({ customerId: 'cust_1042', cartValue: 1000 }) as any);
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('RECOVERY_PREVIEW_DISABLED');
  });

  it('returns a preview in demo mode', async () => {
    const res = await recoveryPreview(post({ customerId: (await repo.getCustomers())[0].id, cartValue: 1000 }) as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.paymentLinkId).toMatch(/^plink_demo_/);
    expect(body.data.decision.source).toBe('rules');
  });
});

describe('Phase 4: create-order puts the order in the shopper session', () => {
  it("stores the session id and the session's arm", async () => {
    await repo.updateSettings({ experiment: { id: 'exp_1', holdoutPercent: 100, startedAt: '2026-12-09T00:00:00.000Z' } });
    const res = await createOrder(post({ lines: [{ productId: 'prod_1', quantity: 1 }], customer: shopper, sessionId: 'sess_route_123' }));
    expect(res.status).toBe(200);
    const order = (await repo.getOrderById((await res.json()).data.orderId))!;
    expect(order.sessionId).toBe('sess_route_123');
    expect(order.arm).toBe('holdout');
  });

  it('rejects a too-short session id', async () => {
    const res = await createOrder(post({ lines: [{ productId: 'prod_1', quantity: 1 }], customer: shopper, sessionId: 'x' }));
    expect(res.status).toBe(400);
  });
});

describe('Phase 3 minor #9: failed payment method', () => {
  it('a failed payment records the method Razorpay reported', async () => {
    const { razorpayOrderId } = await newCheckout();
    const body = JSON.stringify({
      event: 'payment.failed',
      payload: { payment: { entity: { id: 'pay_nb_wh', order_id: razorpayOrderId, method: 'netbanking', error_description: 'Declined' } } },
    });
    expect((await webhook(webhookRequest(body, { eventId: 'evt_nb_fail' }))).status).toBe(200);
    expect((await paymentsFor(razorpayOrderId)).find((p) => p.razorpayPaymentId === 'pay_nb_wh')!.method).toBe('netbanking');
  });
});

describe('final review: simulated failure for a holdout session', () => {
  it('answers recovery: null (the checkout page shows "try again")', async () => {
    await repo.updateSettings({ experiment: { id: 'exp_1', holdoutPercent: 100, startedAt: '2026-12-09T00:00:00.000Z' } });
    const res = await createOrder(post({ lines: [{ productId: 'prod_1', quantity: 1 }], customer: shopper, sessionId: 'sess_holdout_sim' }));
    const { razorpayOrderId } = (await json(res)).data;
    const failed = await simulate(post({ outcome: 'failure', razorpayOrderId }));
    expect(failed.status).toBe(200);
    expect((await json(failed)).data.recovery).toBeNull();
  });
});
