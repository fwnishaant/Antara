import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { RazorpayService } from '@/lib/razorpay';
import {
  createCheckout,
  finalizeCapturedPayment,
  handlePaymentFailed,
  handlePaymentLinkPaid,
} from '@/server/payments';
import { HttpError } from '@/server/http';
import { enableLiveAi, stubGeminiHang } from '@/server/ai/test-helpers';

const shopper = { name: 'Asha Verma', email: 'asha@example.com', phone: '9876543210' };

const paymentsFor = async (rzpOrderId: string) => (await repo.getPayments()).filter((p) => p.razorpayOrderId === rzpOrderId);
const completedEventsFor = async (orderId: string) =>
  (await repo.getEvents()).filter((e) => e.type === 'ORDER_COMPLETED' && e.metadata.orderId === orderId);

async function checkoutOne(quantity = 1) {
  return createCheckout({ lines: [{ productId: 'prod_1', quantity }], customer: shopper });
}

beforeEach(async () => {
  vi.stubEnv('RAZORPAY_KEY_ID', '');
  vi.stubEnv('RAZORPAY_KEY_SECRET', '');
  vi.stubEnv('AI_MODE', 'demo');
  await repo.resetDemoData();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('createCheckout', () => {
  it('prices on the server and stores a pending order for the real customer', async () => {
    const price = (await repo.getProductById('prod_1'))!.price;
    const res = await checkoutOne(2);
    expect(res.amountPaise).toBe(2 * price * 100);
    expect(res.mode).toBe('demo');
    expect(res.currency).toBe('INR');

    const order = (await repo.getOrderById(res.orderId))!;
    expect(order.status).toBe('pending');
    expect(order.totalAmount).toBe(2 * price);
    expect(order.razorpayOrderId).toBe(res.razorpayOrderId);
    expect(order.customerName).toBe('Asha Verma');
    expect((await repo.getCustomerById(order.customerId))?.email).toBe('asha@example.com');
    expect(order.items[0]).toMatchObject({ quantity: 2, unitPrice: price });
  });

  it('records verified bundle attribution on the order', async () => {
    const action = await repo.logAction({
      agentId: 'growth-agent',
      agentName: 'Growth',
      customerId: 'guest',
      customerName: 'Guest',
      title: 't',
      description: 'd',
      reason: 'r',
      confidence: 90,
      actionType: 'bundle_recommendation',
      expectedRevenue: 0,
      attributedRevenue: 0,
      status: 'executed',
      metadata: { productIds: ['prod_1', 'prod_2'], primaryProductId: 'prod_1' },
    });
    const res = await createCheckout({
      lines: [
        { productId: 'prod_1', quantity: 1, bundleActionId: action.id },
        { productId: 'prod_2', quantity: 1, bundleActionId: action.id },
      ],
      customer: shopper,
    });
    const order = (await repo.getOrderById(res.orderId))!;
    expect(order.isAiAttributed).toBe(true);
    expect(order.aiActionId).toBe(action.id);
    expect(order.attributionType).toBe('bundle');
    expect(order.aiInfluencedAmount).toBe(Math.round((await repo.getProductById('prod_2'))!.price * 0.85));
  });
});

describe('finalizeCapturedPayment', () => {
  it('is idempotent: a second confirmation changes nothing', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    const revenueBefore = (await repo.getAnalytics()).totalRevenue;

    const first = await finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_1', method: 'card' });
    const second = await finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_1', method: 'card' });

    expect(first.alreadyProcessed).toBe(false);
    expect(second.alreadyProcessed).toBe(true);
    expect(first.order.status).toBe('completed');
    expect(first.order.paymentMethod).toBe('Razorpay Card');
    expect(await paymentsFor(razorpayOrderId)).toHaveLength(1);
    expect(await completedEventsFor(orderId)).toHaveLength(1);
    expect((await repo.getAnalytics()).totalRevenue).toBe(revenueBefore + first.order.totalAmount);
  });

  it('decrements inventory and credits the customer', async () => {
    const inventoryBefore = (await repo.getProductById('prod_1'))!.inventory;
    const { razorpayOrderId } = await checkoutOne(2);
    const { order } = await finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_2' });
    expect((await repo.getProductById('prod_1'))!.inventory).toBe(inventoryBefore - 2);
    const customer = (await repo.getCustomerById(order.customerId))!;
    expect(customer.ordersCount).toBe(1);
    expect(customer.lifetimeValue).toBe(order.totalAmount);
    expect(customer.averageOrderValue).toBe(order.totalAmount);
  });

  it('marks the bundle action accepted and credits the growth agent', async () => {
    const action = await repo.logAction({
      agentId: 'growth-agent',
      agentName: 'Growth',
      customerId: 'guest',
      customerName: 'Guest',
      title: 't',
      description: 'd',
      reason: 'r',
      confidence: 90,
      actionType: 'bundle_recommendation',
      expectedRevenue: 0,
      attributedRevenue: 0,
      status: 'executed',
      metadata: { productIds: ['prod_1', 'prod_2'], primaryProductId: 'prod_1' },
    });
    const agentRevenueBefore = (await repo.getAgents()).find((a) => a.id === 'growth-agent')!.attributedRevenue;
    const { razorpayOrderId } = await createCheckout({
      lines: [
        { productId: 'prod_1', quantity: 1, bundleActionId: action.id },
        { productId: 'prod_2', quantity: 1, bundleActionId: action.id },
      ],
      customer: shopper,
    });
    const { order } = await finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_3' });

    const updated = (await repo.getActionById(action.id))!;
    expect(updated.status).toBe('accepted');
    expect(updated.attributedRevenue).toBe(order.aiInfluencedAmount);
    expect((await repo.getAgents()).find((a) => a.id === 'growth-agent')!.attributedRevenue).toBe(
      agentRevenueBefore + order.aiInfluencedAmount
    );
  });

  it('404s for an unknown Razorpay order', async () => {
    await expect(finalizeCapturedPayment({ razorpayOrderId: 'order_nope', razorpayPaymentId: 'p' })).rejects.toMatchObject({ status: 404, code: 'ORDER_NOT_FOUND' });
  });

  it('completes an order whose earlier attempt failed and cancels its recovery link', async () => {
    const { razorpayOrderId } = await checkoutOne();
    const failed = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_f' });
    const cancel = vi.spyOn(RazorpayService, 'cancelPaymentLink');

    const { order } = await finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_ok' });
    expect(order.status).toBe('completed');
    expect(cancel).toHaveBeenCalledWith(failed.recovery!.paymentLinkId);
  });
});

describe('handlePaymentFailed', () => {
  it('cancels the new recovery link when a capture lands while the failure is being handled', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    const cancel = vi.spyOn(RazorpayService, 'cancelPaymentLink');

    const failing = handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_f' });
    // The shopper's immediate retry succeeds before the recovery agent has finished.
    await finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_retry_ok' });

    await expect(failing).rejects.toMatchObject({ status: 409, code: 'ALREADY_PAID' });
    const order = (await repo.getOrderById(orderId))!;
    expect(order.status).toBe('completed');
    expect(order.paymentLinkId).toBeUndefined();
    expect(order.recovery).toBeUndefined();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(cancel.mock.calls[0][0]).toMatch(/^plink_/);
  });

  it('marks the order failed and creates one recovery link for the real customer', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    const res = await handlePaymentFailed({
      razorpayOrderId,
      razorpayPaymentId: 'pay_f1',
      errorCode: 'BAD_REQUEST_ERROR',
      errorDescription: 'Bank declined',
    });

    expect(res.order.status).toBe('failed');
    expect(res.recovery!.paymentLinkId).toMatch(/^plink_demo_/);
    expect((await repo.getOrderById(orderId))!.paymentLinkId).toBe(res.recovery!.paymentLinkId);

    const failedEvent = (await repo.getEvents()).find((e) => e.type === 'PAYMENT_FAILED' && e.metadata.orderId === orderId)!;
    expect(failedEvent.customerId).toBe(res.order.customerId);
    expect(failedEvent.customerId).not.toBe('cust_1088');
    expect((await paymentsFor(razorpayOrderId)).filter((p) => p.status === 'failed')).toHaveLength(1);
  });

  it('creates the recovery link even when Gemini hangs, within 3.5 s', async () => {
    await enableLiveAi();
    stubGeminiHang();
    const { orderId, razorpayOrderId } = await checkoutOne();
    const started = Date.now();
    const res = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_hang' });
    expect(Date.now() - started).toBeLessThan(3500);
    expect(res.order.status).toBe('failed');
    expect(res.recovery!.paymentLinkId).toMatch(/^plink_demo_/);
    expect((await repo.getOrderById(orderId))!.paymentLinkId).toBe(res.recovery!.paymentLinkId);
    const action = (await repo.getActions()).find((a) => a.agentId === 'recovery-agent' && a.metadata.orderId === orderId);
    expect(action?.decision?.fallbackReason).toBe('timeout');
    vi.unstubAllGlobals();
  });

  it('returns the existing link on redelivery; a concurrent call never makes a second link', async () => {
    const { razorpayOrderId } = await checkoutOne();
    const [a, b] = await Promise.all([
      handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_f2' }),
      handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_f2' }).catch((e) => e),
    ]);
    // The loser either sees the finished link or is told to retry (the webhook route answers 503).
    if (b instanceof HttpError) expect(b.code).toBe('RECOVERY_IN_PROGRESS');
    else expect(b.recovery.paymentLinkId).toBe(a.recovery!.paymentLinkId);
    const c = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_f2' });
    expect(c.recovery!.paymentLinkId).toBe(a.recovery!.paymentLinkId);
    expect((await repo.getActions()).filter((x) => x.metadata.paymentLinkId === a.recovery!.paymentLinkId)).toHaveLength(1);
  });

  it('refuses to fail an order that is already paid', async () => {
    const { razorpayOrderId } = await checkoutOne();
    await finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_ok' });
    const err = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_late' }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 409, code: 'ALREADY_PAID' });
  });
});

describe('handlePaymentLinkPaid', () => {
  it('recovers the original order once', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    const { recovery } = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_f3' });
    const recoveredBefore = (await repo.getAnalytics()).recoveredRevenue;

    const first = await handlePaymentLinkPaid({ paymentLinkId: recovery!.paymentLinkId, razorpayPaymentId: 'pay_link_1' });
    const second = await handlePaymentLinkPaid({ paymentLinkId: recovery!.paymentLinkId, razorpayPaymentId: 'pay_link_1' });

    expect(first.alreadyProcessed).toBe(false);
    expect(second.alreadyProcessed).toBe(true);
    expect(first.order.id).toBe(orderId);
    expect(first.order).toMatchObject({
      status: 'recovered',
      isAiAttributed: true,
      attributionType: 'recovery',
      paymentMethod: 'Razorpay Payment Link',
    });
    expect(first.order.aiInfluencedAmount).toBe(first.order.totalAmount);
    expect((await repo.getAnalytics()).recoveredRevenue).toBe(recoveredBefore + first.order.totalAmount);
    expect((await paymentsFor(razorpayOrderId)).filter((p) => p.status === 'captured' && p.isRecovery)).toHaveLength(1);
    expect((await repo.getEvents()).filter((e) => e.type === 'AI_RECOVERY_SUCCESS' && e.metadata.orderId === orderId)).toHaveLength(1);

    const recoveryAction = (await repo.getActionById(first.order.aiActionId!))!;
    expect(recoveryAction.actionType).toBe('recovery_link');
    expect(recoveryAction.status).toBe('accepted');
    expect(recoveryAction.attributedRevenue).toBe(first.order.totalAmount);
  });

  it('404s for an unknown payment link', async () => {
    await expect(handlePaymentLinkPaid({ paymentLinkId: 'plink_nope', razorpayPaymentId: 'p' })).rejects.toMatchObject({ status: 404, code: 'ORDER_NOT_FOUND' });
  });
});

describe('atomic lifecycle across server instances', () => {
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

  it('a duplicate captured webhook credits once and records the event', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    const customerId = (await repo.getOrderById(orderId))!.customerId;
    const before = (await repo.getCustomerById(customerId))!.ordersCount;
    const first = await finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_d', webhookEventId: 'evt_dup_cap' });
    const second = await finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_d', webhookEventId: 'evt_dup_cap' });
    expect(first.alreadyProcessed).toBe(false);
    expect(second.alreadyProcessed).toBe(true);
    expect(await repo.hasProcessedWebhookEvent('evt_dup_cap')).toBe(true);
    expect((await paymentsFor(razorpayOrderId)).filter((p) => p.status === 'captured')).toHaveLength(1);
    expect((await repo.getCustomerById(customerId))!.ordersCount).toBe(before + 1);
  });

  it("a captured payment adds to the bundle action's revenue across two orders", async () => {
    const action = (await repo.getActions()).find((a) => a.agentId === 'growth-agent')!;
    const before = action.attributedRevenue;
    let expected = 0;
    for (const id of ['a', 'b']) {
      const { orderId, razorpayOrderId } = await checkoutOne();
      const order = await repo.updateOrder(orderId, { isAiAttributed: true, aiInfluencedAmount: 500, aiActionId: action.id });
      expected += order.aiInfluencedAmount;
      await finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: `pay_add_${id}` });
    }
    expect((await repo.getActionById(action.id))!.attributedRevenue).toBe(before + expected);
  });

  it('a retried failure webhook records one failed payment', async () => {
    const { razorpayOrderId } = await checkoutOne();
    const create = vi.spyOn(RazorpayService, 'createPaymentLink');
    create.mockRejectedValueOnce(new Error('Razorpay 502'));
    await expect(
      handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_r', webhookEventId: 'evt_retry_fail' })
    ).rejects.toThrow();
    const res = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_r', webhookEventId: 'evt_retry_fail' });
    expect(res.recovery!.paymentLinkId).toMatch(/^plink_/);
    expect((await paymentsFor(razorpayOrderId)).filter((p) => p.status === 'failed')).toHaveLength(1);
  });

  it('two simultaneous failure notifications create one link', async () => {
    const { razorpayOrderId } = await checkoutOne();
    const create = vi.spyOn(RazorpayService, 'createPaymentLink');
    const [a, b] = await Promise.all([
      handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_s', webhookEventId: 'evt_sim_a' }),
      handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_s', webhookEventId: 'evt_sim_b' }).catch((e) => e),
    ]);
    expect(create).toHaveBeenCalledTimes(1);
    const second = b instanceof HttpError ? b : null;
    if (second) expect(second.code).toBe('RECOVERY_IN_PROGRESS');
    else expect(b.recovery.paymentLinkId).toBe(a.recovery!.paymentLinkId);
  });

  it('a crash after marking the order failed is healed by the next retry', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    await repo.updateOrder(orderId, { status: 'failed', recoveryStatus: 'pending', recoveryClaimedAt: minutesAgo(3) });
    const res = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_heal' });
    expect(res.recovery!.paymentLinkId).toMatch(/^plink_/);
    expect((await repo.getOrderById(orderId))!).toMatchObject({ recoveryStatus: 'done', paymentLinkId: res.recovery!.paymentLinkId });
  });

  it('a fresh pending claim held by another instance is not duplicated', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    await repo.updateOrder(orderId, { status: 'failed', recoveryStatus: 'pending', recoveryClaimedAt: new Date().toISOString() });
    const create = vi.spyOn(RazorpayService, 'createPaymentLink');
    await expect(handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_busy' })).rejects.toMatchObject({
      status: 409,
      code: 'RECOVERY_IN_PROGRESS',
    });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('final review fixes: money safety', () => {
  it('waits for the recovery-link cancellation before answering (serverless may freeze afterwards)', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_fail_first' });
    expect((await repo.getOrderById(orderId))!.paymentLinkId).toBeTruthy();
    let cancelled = false;
    vi.spyOn(RazorpayService, 'cancelPaymentLink').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 20));
      cancelled = true;
    });
    await finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_retry_paid' });
    expect(cancelled).toBe(true);
  });

  it('a capture landing between the paid-check and saving the link leaves no payable link', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    const cancel = vi.spyOn(RazorpayService, 'cancelPaymentLink').mockResolvedValue();
    const original = repo.updateOrder.bind(repo);
    vi.spyOn(repo, 'updateOrder').mockImplementation(async (id, updates) => {
      if (updates.recoveryStatus === 'done') {
        // The shopper's retry is captured by another server at exactly this moment.
        await original(id, { status: 'completed', razorpayPaymentId: 'pay_race' });
      }
      return original(id, updates);
    });
    await expect(handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_race_fail' })).rejects.toMatchObject({
      code: 'ALREADY_PAID',
    });
    const order = (await repo.getOrderById(orderId))!;
    expect(order.status).toBe('completed');
    expect(order.recovery).toBeUndefined();
    expect(order.paymentLinkId).toBeUndefined();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('a paid recovery link whose id was never saved is matched by its reference id (the order id)', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_lost' });
    // Simulate the crash: the link exists at Razorpay but the order never stored its id.
    await repo.updateOrder(orderId, { paymentLinkId: undefined, recovery: undefined, recoveryStatus: undefined });
    const res = await handlePaymentLinkPaid({
      paymentLinkId: 'plink_orphan_123',
      razorpayPaymentId: 'pay_orphan_paid',
      referenceId: orderId,
    });
    expect(res.alreadyProcessed).toBe(false);
    expect(res.order).toMatchObject({ id: orderId, status: 'recovered', paymentLinkId: 'plink_orphan_123' });
  });
});

describe('Phase 4: holdout experiment on orders', () => {
  const SESSION = 'sess_abcdefgh';
  const setHoldout = (holdoutPercent: number) =>
    repo.updateSettings({ experiment: { id: 'exp_1', holdoutPercent, startedAt: '2026-12-09T00:00:00.000Z' } });
  const checkoutInSession = () =>
    createCheckout({ lines: [{ productId: 'prod_1', quantity: 1 }], customer: shopper, sessionId: SESSION });

  it("checkout stores the shopper's session, experiment and arm on the order", async () => {
    await setHoldout(100);
    const { orderId } = await checkoutInSession();
    const order = (await repo.getOrderById(orderId))!;
    expect(order.sessionId).toBe(SESSION);
    expect(order.experimentId).toBe('exp_1');
    expect(order.arm).toBe('holdout');
  });

  it("events about an order carry the shopper's session id", async () => {
    await setHoldout(0);
    const { orderId, razorpayOrderId } = await checkoutInSession();
    await finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_sess', method: 'upi' });
    const events = (await repo.getEvents()).filter((e) => e.metadata.orderId === orderId);
    const created = events.find((e) => e.type === 'PAYMENT_CREATED')!;
    const completed = events.find((e) => e.type === 'ORDER_COMPLETED')!;
    expect(created.sessionId).toBe(SESSION);
    expect(completed.sessionId).toBe(SESSION);
  });

  it('ORDER_COMPLETED carries experimentId, arm and total', async () => {
    await setHoldout(0);
    const { orderId, razorpayOrderId } = await checkoutInSession();
    const { order } = await finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_meta', method: 'upi' });
    const completed = (await completedEventsFor(orderId))[0];
    expect(completed.metadata).toMatchObject({ experimentId: 'exp_1', arm: 'treatment', sessionId: SESSION, total: order.totalAmount });
  });

  it('an order without a session has no experiment fields', async () => {
    const { orderId } = await checkoutOne();
    const order = (await repo.getOrderById(orderId))!;
    expect(order.arm).toBeUndefined();
    expect(order.experimentId).toBeUndefined();
  });

  it('holdout failure marks recoverySkipped and creates no link', async () => {
    await setHoldout(100);
    const createLink = vi.spyOn(RazorpayService, 'createPaymentLink');
    const { orderId, razorpayOrderId } = await checkoutInSession();
    const res = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_hold', errorDescription: 'Bank declined' });
    expect(createLink).not.toHaveBeenCalled();
    expect(res.recovery).toBeNull();
    const order = (await repo.getOrderById(orderId))!;
    expect(order.status).toBe('failed');
    expect(order.recoverySkipped).toBe('holdout');
    expect(order.paymentLinkId).toBeUndefined();
    expect((await paymentsFor(razorpayOrderId)).filter((p) => p.status === 'failed')).toHaveLength(1);
  });

  it('treatment failure still creates a recovery link', async () => {
    await setHoldout(0);
    const { razorpayOrderId } = await checkoutInSession();
    const res = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_treat' });
    expect(res.recovery?.paymentLinkId).toMatch(/^plink_demo_/);
    expect(res.order.recoverySkipped).toBeUndefined();
  });
});

describe('Phase 3 minors', () => {
  it('releasing a recovery claim leaves a claim another server took over', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    const takenOverAt = new Date(Date.now() + 60_000).toISOString();
    vi.spyOn(RazorpayService, 'createPaymentLink').mockImplementation(async () => {
      // Our claim went stale; another server took it over before we failed.
      await repo.updateOrder(orderId, { recoveryStatus: 'pending', recoveryClaimedAt: takenOverAt });
      throw new HttpError(502, 'RAZORPAY_ERROR', 'Razorpay is down');
    });
    await expect(handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_takeover' })).rejects.toBeDefined();
    const order = (await repo.getOrderById(orderId))!;
    expect(order.recoveryClaimedAt).toBe(takenOverAt);
    expect(order.recoveryStatus).toBe('pending');
  });

  it('releases its own claim when link creation fails', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    vi.spyOn(RazorpayService, 'createPaymentLink').mockRejectedValue(new HttpError(502, 'RAZORPAY_ERROR', 'Razorpay is down'));
    await expect(handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_own_release' })).rejects.toBeDefined();
    const order = (await repo.getOrderById(orderId))!;
    expect(order.recoveryStatus).toBeUndefined();
    expect(order.recoveryClaimedAt).toBeUndefined();
  });

  it('a failed payment records the method Razorpay reported', async () => {
    const { razorpayOrderId } = await checkoutOne();
    await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_nb_fail', method: 'netbanking' });
    expect((await paymentsFor(razorpayOrderId)).find((p) => p.razorpayPaymentId === 'pay_nb_fail')!.method).toBe('netbanking');
  });
});

describe('final review: failures on orders the sweep already handled', () => {
  it('a payment failure on an abandoned holdout order is still recorded', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    await repo.updateOrder(orderId, { recoverySkipped: 'holdout', abandonedAt: new Date().toISOString() });
    const res = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_after_skip' });
    expect(res.recovery).toBeNull();
    expect((await repo.getOrderById(orderId))!.status).toBe('failed');
    expect((await paymentsFor(razorpayOrderId)).some((p) => p.razorpayPaymentId === 'pay_after_skip')).toBe(true);
  });

  it('a payment failure on an order that already has a recovery link is recorded and reuses the link', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    const first = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_first_fail' });
    await repo.updateOrder(orderId, { status: 'pending' });
    const createLink = vi.spyOn(RazorpayService, 'createPaymentLink');
    const again = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_second_fail' });
    expect(again.recovery).toEqual(first.recovery);
    expect(createLink).not.toHaveBeenCalled();
    expect((await repo.getOrderById(orderId))!.status).toBe('failed');
    expect((await paymentsFor(razorpayOrderId)).some((p) => p.razorpayPaymentId === 'pay_second_fail')).toBe(true);
  });
});
