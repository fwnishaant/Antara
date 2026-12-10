import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { RazorpayService } from '@/lib/razorpay';
import { createCheckout, finalizeCapturedPayment } from '@/server/payments';
import { RECONCILE_BATCH, reconcilePayments } from '@/server/reconcile';

const shopper = { name: 'Asha Verma', email: 'asha@example.com', phone: '9876543210' };
const MIN = 60_000;
const later = (minutes: number) => new Date(Date.now() + minutes * MIN);

/** A pending order that went through real Razorpay (not the simulator). */
async function realPendingOrder(sessionId = 'sess_rec_1') {
  const { orderId } = await createCheckout({ lines: [{ productId: 'prod_1', quantity: 1 }], customer: shopper, sessionId });
  const order = await repo.updateOrder(orderId, { simulated: false });
  return order;
}

const useTestKeys = () => {
  vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_test_reconcile');
  vi.stubEnv('RAZORPAY_KEY_SECRET', 'secret_reconcile');
};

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

describe('reconcilePayments', () => {
  it('does nothing without Razorpay keys', async () => {
    await realPendingOrder();
    expect(await reconcilePayments(later(20))).toEqual({ checked: 0, repaired: 0, untouched: 0, errors: 0, skippedReason: 'no_razorpay_keys' });
  });

  it('completes a pending order Razorpay says was captured, through the normal payment path', async () => {
    const order = await realPendingOrder();
    useTestKeys();
    const fetchPayments = vi.spyOn(RazorpayService, 'fetchOrderPayments').mockResolvedValue([{ id: 'pay_missed', status: 'captured', method: 'upi' }]);
    const result = await reconcilePayments(later(20));
    expect(fetchPayments).toHaveBeenCalledWith(order.razorpayOrderId);
    expect(result).toMatchObject({ checked: 1, repaired: 1, untouched: 0, errors: 0 });
    const after = (await repo.getOrderById(order.id))!;
    expect(after.status).toBe('completed');
    expect(after.razorpayPaymentId).toBe('pay_missed');
    const captured = (await repo.getEventsAfter(0, 100_000)).find((e) => e.type === 'PAYMENT_CAPTURED' && e.metadata.orderId === order.id);
    expect(captured?.metadata.reconciled).toBe(true);
  });

  it('skips orders younger than 15 minutes, older than 7 days, and simulated ones', async () => {
    const young = await realPendingOrder('sess_young');
    const { orderId: simulatedId } = await createCheckout({ lines: [{ productId: 'prod_1', quantity: 1 }], customer: shopper, sessionId: 'sess_sim' });
    useTestKeys();
    const fetchPayments = vi.spyOn(RazorpayService, 'fetchOrderPayments').mockResolvedValue([{ id: 'p', status: 'captured' }]);
    expect((await reconcilePayments(later(5))).checked).toBe(0);
    expect((await reconcilePayments(later(8 * 24 * 60))).checked).toBe(0);
    const r = await reconcilePayments(later(20));
    expect(r.checked).toBe(1);
    expect(fetchPayments).toHaveBeenCalledTimes(1);
    expect((await repo.getOrderById(simulatedId))!.status).toBe('pending');
    expect((await repo.getOrderById(young.id))!.status).toBe('completed');
  });

  it('leaves a pending order with only a failed payment alone and never creates a recovery link', async () => {
    const order = await realPendingOrder();
    useTestKeys();
    vi.spyOn(RazorpayService, 'fetchOrderPayments').mockResolvedValue([{ id: 'pay_f', status: 'failed' }]);
    const link = vi.spyOn(RazorpayService, 'createPaymentLink');
    expect(await reconcilePayments(later(20))).toMatchObject({ checked: 1, repaired: 0, untouched: 1 });
    expect((await repo.getOrderById(order.id))!.status).toBe('pending');
    expect(link).not.toHaveBeenCalled();
  });

  it('recovers a failed order whose payment link Razorpay says was paid', async () => {
    const order = await realPendingOrder();
    await repo.updateOrder(order.id, { status: 'failed', paymentLinkId: 'plink_rec_1' });
    useTestKeys();
    vi.spyOn(RazorpayService, 'fetchOrderPayments').mockResolvedValue([]);
    vi.spyOn(RazorpayService, 'fetchPaymentLink').mockResolvedValue({ status: 'paid', paymentId: 'pay_link_1' });
    expect(await reconcilePayments(later(20))).toMatchObject({ checked: 1, repaired: 1 });
    const after = (await repo.getOrderById(order.id))!;
    expect(after.status).toBe('recovered');
    const success = (await repo.getEventsAfter(0, 100_000)).find((e) => e.type === 'AI_RECOVERY_SUCCESS' && e.metadata.orderId === order.id);
    expect(success?.metadata.reconciled).toBe(true);
  });

  it('counts a webhook and reconciliation fixing the same order at once only once', async () => {
    const order = await realPendingOrder();
    useTestKeys();
    vi.spyOn(RazorpayService, 'fetchOrderPayments').mockResolvedValue([{ id: 'pay_race', status: 'captured' }]);
    vi.spyOn(RazorpayService, 'cancelPaymentLink').mockResolvedValue();
    const customerBefore = (await repo.getCustomers()).find((c) => c.id === order.customerId)!;
    const [, result] = await Promise.all([
      finalizeCapturedPayment({ razorpayOrderId: order.razorpayOrderId!, razorpayPaymentId: 'pay_race', webhookEventId: 'evt_race' }),
      reconcilePayments(later(20)),
    ]);
    const customerAfter = (await repo.getCustomers()).find((c) => c.id === order.customerId)!;
    expect(customerAfter.ordersCount).toBe(customerBefore.ordersCount + 1);
    expect(result.repaired + result.untouched).toBe(result.checked);
    const captured = (await repo.getEventsAfter(0, 100_000)).filter((e) => e.type === 'PAYMENT_CAPTURED' && e.metadata.orderId === order.id);
    expect(captured).toHaveLength(1);
  });

  it('counts a Razorpay error on one order and still checks the rest', async () => {
    const first = await realPendingOrder('sess_a');
    await realPendingOrder('sess_b');
    useTestKeys();
    vi.spyOn(RazorpayService, 'fetchOrderPayments').mockImplementation(async (id) => {
      if (id === first.razorpayOrderId) throw new Error('timeout');
      return [{ id: 'pay_b', status: 'captured' }];
    });
    expect(await reconcilePayments(later(20))).toMatchObject({ checked: 2, repaired: 1, errors: 1 });
  });

  it(`checks at most ${RECONCILE_BATCH} orders a run, oldest first`, async () => {
    for (let i = 0; i < RECONCILE_BATCH + 5; i++) await realPendingOrder(`sess_batch_${i}`);
    useTestKeys();
    const fetchPayments = vi.spyOn(RazorpayService, 'fetchOrderPayments').mockResolvedValue([]);
    const r = await reconcilePayments(later(20));
    expect(r.checked).toBe(RECONCILE_BATCH);
    expect(fetchPayments).toHaveBeenCalledTimes(RECONCILE_BATCH);
  });

  it('asks the store only for unpaid orders from the last 7 days, never the whole order list', async () => {
    await realPendingOrder('sess_query');
    useTestKeys();
    vi.spyOn(RazorpayService, 'fetchOrderPayments').mockResolvedValue([]);
    const all = vi.spyOn(repo, 'getOrders');
    const filtered = vi.spyOn(repo, 'getOrdersByStatus');
    const now = later(20);
    await reconcilePayments(now);
    expect(all).not.toHaveBeenCalled();
    expect(filtered).toHaveBeenCalledWith(['pending', 'failed'], new Date(now.getTime() - 7 * 24 * 60 * MIN).toISOString());
  });
});
