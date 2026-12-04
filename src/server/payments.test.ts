import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/lib/db/store';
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

const paymentsFor = (rzpOrderId: string) => store.getPayments().filter((p) => p.razorpayOrderId === rzpOrderId);
const completedEventsFor = (orderId: string) =>
  store.getEvents().filter((e) => e.type === 'ORDER_COMPLETED' && e.metadata.orderId === orderId);

async function checkoutOne(quantity = 1) {
  return createCheckout({ lines: [{ productId: 'prod_1', quantity }], customer: shopper });
}

beforeEach(() => {
  vi.stubEnv('RAZORPAY_KEY_ID', '');
  vi.stubEnv('RAZORPAY_KEY_SECRET', '');
  vi.stubEnv('AI_MODE', 'demo');
  store.resetDemoData();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('createCheckout', () => {
  it('prices on the server and stores a pending order for the real customer', async () => {
    const price = store.getProductById('prod_1')!.price;
    const res = await checkoutOne(2);
    expect(res.amountPaise).toBe(2 * price * 100);
    expect(res.mode).toBe('demo');
    expect(res.currency).toBe('INR');

    const order = store.getOrderById(res.orderId)!;
    expect(order.status).toBe('pending');
    expect(order.totalAmount).toBe(2 * price);
    expect(order.razorpayOrderId).toBe(res.razorpayOrderId);
    expect(order.customerName).toBe('Asha Verma');
    expect(store.getCustomerById(order.customerId)?.email).toBe('asha@example.com');
    expect(order.items[0]).toMatchObject({ quantity: 2, unitPrice: price });
  });

  it('records verified bundle attribution on the order', async () => {
    const action = store.logAction({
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
    const order = store.getOrderById(res.orderId)!;
    expect(order.isAiAttributed).toBe(true);
    expect(order.aiActionId).toBe(action.id);
    expect(order.attributionType).toBe('bundle');
    expect(order.aiInfluencedAmount).toBe(Math.round(store.getProductById('prod_2')!.price * 0.85));
  });
});

describe('finalizeCapturedPayment', () => {
  it('is idempotent: a second confirmation changes nothing', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    const revenueBefore = store.getAnalytics().totalRevenue;

    const first = finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_1', method: 'card' });
    const second = finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_1', method: 'card' });

    expect(first.alreadyProcessed).toBe(false);
    expect(second.alreadyProcessed).toBe(true);
    expect(first.order.status).toBe('completed');
    expect(first.order.paymentMethod).toBe('Razorpay Card');
    expect(paymentsFor(razorpayOrderId)).toHaveLength(1);
    expect(completedEventsFor(orderId)).toHaveLength(1);
    expect(store.getAnalytics().totalRevenue).toBe(revenueBefore + first.order.totalAmount);
  });

  it('decrements inventory and credits the customer', async () => {
    const inventoryBefore = store.getProductById('prod_1')!.inventory;
    const { razorpayOrderId } = await checkoutOne(2);
    const { order } = finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_2' });
    expect(store.getProductById('prod_1')!.inventory).toBe(inventoryBefore - 2);
    const customer = store.getCustomerById(order.customerId)!;
    expect(customer.ordersCount).toBe(1);
    expect(customer.lifetimeValue).toBe(order.totalAmount);
    expect(customer.averageOrderValue).toBe(order.totalAmount);
  });

  it('marks the bundle action accepted and credits the growth agent', async () => {
    const action = store.logAction({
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
    const agentRevenueBefore = store.getAgents().find((a) => a.id === 'growth-agent')!.attributedRevenue;
    const { razorpayOrderId } = await createCheckout({
      lines: [
        { productId: 'prod_1', quantity: 1, bundleActionId: action.id },
        { productId: 'prod_2', quantity: 1, bundleActionId: action.id },
      ],
      customer: shopper,
    });
    const { order } = finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_3' });

    const updated = store.getActionById(action.id)!;
    expect(updated.status).toBe('accepted');
    expect(updated.attributedRevenue).toBe(order.aiInfluencedAmount);
    expect(store.getAgents().find((a) => a.id === 'growth-agent')!.attributedRevenue).toBe(
      agentRevenueBefore + order.aiInfluencedAmount
    );
  });

  it('404s for an unknown Razorpay order', () => {
    expect(() => finalizeCapturedPayment({ razorpayOrderId: 'order_nope', razorpayPaymentId: 'p' })).toThrow(
      expect.objectContaining({ status: 404, code: 'ORDER_NOT_FOUND' })
    );
  });

  it('completes an order whose earlier attempt failed and cancels its recovery link', async () => {
    const { razorpayOrderId } = await checkoutOne();
    const failed = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_f' });
    const cancel = vi.spyOn(RazorpayService, 'cancelPaymentLink');

    const { order } = finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_ok' });
    expect(order.status).toBe('completed');
    expect(cancel).toHaveBeenCalledWith(failed.recovery.paymentLinkId);
  });
});

describe('handlePaymentFailed', () => {
  it('cancels the new recovery link when a capture lands while the failure is being handled', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    const cancel = vi.spyOn(RazorpayService, 'cancelPaymentLink');

    const failing = handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_f' });
    // The shopper's immediate retry succeeds before the recovery agent has finished.
    finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_retry_ok' });

    await expect(failing).rejects.toMatchObject({ status: 409, code: 'ALREADY_PAID' });
    const order = store.getOrderById(orderId)!;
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
    expect(res.recovery.paymentLinkId).toMatch(/^plink_demo_/);
    expect(store.getOrderById(orderId)!.paymentLinkId).toBe(res.recovery.paymentLinkId);

    const failedEvent = store.getEvents().find((e) => e.type === 'PAYMENT_FAILED' && e.metadata.orderId === orderId)!;
    expect(failedEvent.customerId).toBe(res.order.customerId);
    expect(failedEvent.customerId).not.toBe('cust_1088');
    expect(paymentsFor(razorpayOrderId).filter((p) => p.status === 'failed')).toHaveLength(1);
  });

  it('creates the recovery link even when Gemini hangs, within 3.5 s', async () => {
    enableLiveAi();
    stubGeminiHang();
    const { orderId, razorpayOrderId } = await checkoutOne();
    const started = Date.now();
    const res = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_hang' });
    expect(Date.now() - started).toBeLessThan(3500);
    expect(res.order.status).toBe('failed');
    expect(res.recovery.paymentLinkId).toMatch(/^plink_demo_/);
    expect(store.getOrderById(orderId)!.paymentLinkId).toBe(res.recovery.paymentLinkId);
    const action = store.getActions().find((a) => a.agentId === 'recovery-agent' && a.metadata.orderId === orderId);
    expect(action?.decision?.fallbackReason).toBe('timeout');
    vi.unstubAllGlobals();
  });

  it('returns the existing link on redelivery, including concurrent calls', async () => {
    const { razorpayOrderId } = await checkoutOne();
    const [a, b] = await Promise.all([
      handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_f2' }),
      handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_f2' }),
    ]);
    const c = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_f2' });
    expect(b.recovery.paymentLinkId).toBe(a.recovery.paymentLinkId);
    expect(c.recovery.paymentLinkId).toBe(a.recovery.paymentLinkId);
    expect(store.getActions().filter((x) => x.metadata.paymentLinkId === a.recovery.paymentLinkId)).toHaveLength(1);
  });

  it('refuses to fail an order that is already paid', async () => {
    const { razorpayOrderId } = await checkoutOne();
    finalizeCapturedPayment({ razorpayOrderId, razorpayPaymentId: 'pay_ok' });
    const err = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_late' }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 409, code: 'ALREADY_PAID' });
  });
});

describe('handlePaymentLinkPaid', () => {
  it('recovers the original order once', async () => {
    const { orderId, razorpayOrderId } = await checkoutOne();
    const { recovery } = await handlePaymentFailed({ razorpayOrderId, razorpayPaymentId: 'pay_f3' });
    const recoveredBefore = store.getAnalytics().recoveredRevenue;

    const first = handlePaymentLinkPaid({ paymentLinkId: recovery.paymentLinkId, razorpayPaymentId: 'pay_link_1' });
    const second = handlePaymentLinkPaid({ paymentLinkId: recovery.paymentLinkId, razorpayPaymentId: 'pay_link_1' });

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
    expect(store.getAnalytics().recoveredRevenue).toBe(recoveredBefore + first.order.totalAmount);
    expect(paymentsFor(razorpayOrderId).filter((p) => p.status === 'captured' && p.isRecovery)).toHaveLength(1);
    expect(store.getEvents().filter((e) => e.type === 'AI_RECOVERY_SUCCESS' && e.metadata.orderId === orderId)).toHaveLength(1);

    const recoveryAction = store.getActionById(first.order.aiActionId!)!;
    expect(recoveryAction.actionType).toBe('recovery_link');
    expect(recoveryAction.status).toBe('accepted');
    expect(recoveryAction.attributedRevenue).toBe(first.order.totalAmount);
  });

  it('404s for an unknown payment link', () => {
    expect(() => handlePaymentLinkPaid({ paymentLinkId: 'plink_nope', razorpayPaymentId: 'p' })).toThrow(
      expect.objectContaining({ status: 404, code: 'ORDER_NOT_FOUND' })
    );
  });
});
