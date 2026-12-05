import 'server-only';
import crypto from 'crypto';
import { repo } from '@/server/repo';
import { RazorpayService } from '@/lib/razorpay';
import { RecoveryAgent } from '@/lib/agents/recoveryAgent';
import { RevenueAttributionEngine } from '@/lib/analytics/attribution';
import { HttpError } from '@/server/http';
import { priceCart } from '@/server/pricing';
import { loadPricingDeps } from '@/server/pricing-deps';
import { upsertCustomer, type CheckoutCustomer } from '@/server/customers';
import type { NewEvent, NewPayment, PaymentTransition } from '@/server/repo/types';
import type { CartLineInput, Order } from '@/types';

/*
 * Order payment lifecycle (one place, used by the checkout callback, webhooks and the demo):
 *
 *   pending ──captured──▶ completed
 *      │                      ▲
 *      └──failed──▶ failed ───┘ (retry succeeded; recovery link cancelled)
 *                     │
 *                     └──recovery link paid──▶ recovered
 *
 * Every transition is idempotent: repeating it returns the current order unchanged.
 */

export interface CheckoutResult {
  orderId: string;
  razorpayOrderId: string;
  amountPaise: number;
  currency: 'INR';
  keyId: string;
  mode: 'live' | 'demo';
  customer: CheckoutCustomer;
}

export interface RecoveryInfo {
  paymentLinkId: string;
  paymentUrl: string;
  incentiveOffer: string;
  intentScore: number;
}

const PAID_STATUSES: Order['status'][] = ['completed', 'recovered'];
const isPaid = (order: Order) => PAID_STATUSES.includes(order.status);

const METHOD_LABELS: Record<string, Order['paymentMethod']> = {
  upi: 'Razorpay UPI',
  card: 'Razorpay Card',
  netbanking: 'Razorpay NetBanking',
};

function newSessionId() {
  return `sess_${crypto.randomBytes(6).toString('hex')}`;
}

function orderNotFound(): HttpError {
  return new HttpError(404, 'ORDER_NOT_FOUND', 'No order matches this payment');
}

export async function createCheckout(input: { lines: CartLineInput[]; customer: CheckoutCustomer }): Promise<CheckoutResult> {
  const priced = priceCart(input.lines, await loadPricingDeps(input.lines));
  const customer = await upsertCustomer(input.customer);

  // Razorpay first: if it is unavailable no orphan order is left behind.
  const receipt = `rcpt_${crypto.randomBytes(8).toString('hex')}`;
  const rzpOrder = await RazorpayService.createOrder(priced.total, receipt, { customerId: customer.id, receipt });

  const order = await repo.createOrder({
    customerId: customer.id,
    customerName: customer.name,
    items: priced.lines.map((l) => ({ product: l.product, quantity: l.quantity, unitPrice: l.unitPrice })),
    totalAmount: priced.total,
    baseAmount: priced.baseAmount,
    aiInfluencedAmount: priced.aiInfluencedAmount,
    status: 'pending',
    paymentMethod: 'Razorpay UPI',
    razorpayOrderId: rzpOrder.id,
    isAiAttributed: priced.aiInfluencedAmount > 0,
    aiActionId: priced.aiActionId,
    attributionType: priced.aiInfluencedAmount > 0 ? 'bundle' : undefined,
  });

  await repo.recordEvent({
    type: 'PAYMENT_CREATED',
    customerId: customer.id,
    customerName: customer.name,
    sessionId: newSessionId(),
    metadata: { orderId: order.id, razorpayOrderId: rzpOrder.id, amount: priced.total },
  });

  return {
    orderId: order.id,
    razorpayOrderId: rzpOrder.id,
    amountPaise: rzpOrder.amount,
    currency: 'INR',
    keyId: RazorpayService.getPublicKeyId(),
    mode: rzpOrder.mode,
    customer: input.customer,
  };
}

/** Everything a paid order changes besides itself: stock, events, the customer's metrics and the AI credit. */
function paidOrderEffects(order: Order, payment: NewPayment, capturedEvent: NewEvent): Omit<PaymentTransition, 'orderId' | 'fromStatuses' | 'orderPatch'> {
  const attribution = RevenueAttributionEngine.calculateAttribution(order);
  return {
    payment,
    inventory: order.items.map((item) => ({ productId: item.product.id, quantity: item.quantity })),
    events: [
      capturedEvent,
      {
        type: 'ORDER_COMPLETED',
        customerId: order.customerId,
        customerName: order.customerName,
        sessionId: newSessionId(),
        metadata: { orderId: order.id, orderNumber: order.orderNumber, total: order.totalAmount },
      },
    ],
    customerCredit: { customerId: order.customerId, amount: order.totalAmount, aiAmount: attribution.aiInfluencedAmount },
    actionCredit:
      order.aiActionId && attribution.aiInfluencedAmount > 0
        ? { actionId: order.aiActionId, amount: attribution.aiInfluencedAmount }
        : undefined,
  };
}

export async function finalizeCapturedPayment(input: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  method?: string;
}): Promise<{ order: Order; alreadyProcessed: boolean }> {
  const existing = await repo.getOrderByRazorpayOrderId(input.razorpayOrderId);
  if (!existing) throw orderNotFound();
  if (isPaid(existing)) return { order: existing, alreadyProcessed: true };

  const orderPatch: Partial<Order> = {
    status: 'completed',
    razorpayPaymentId: input.razorpayPaymentId,
    paymentMethod: (input.method && METHOD_LABELS[input.method]) || existing.paymentMethod,
  };
  const paid: Order = { ...existing, ...orderPatch };
  const result = await repo.applyPaymentTransition({
    orderId: existing.id,
    fromStatuses: ['pending', 'processing', 'failed'],
    orderPatch,
    ...paidOrderEffects(
      paid,
      {
        razorpayPaymentId: input.razorpayPaymentId,
        razorpayOrderId: input.razorpayOrderId,
        orderId: existing.id,
        customerName: existing.customerName,
        amount: existing.totalAmount,
        status: 'captured',
        method: input.method ?? 'unknown',
        simulated: existing.simulated,
      },
      {
        type: 'PAYMENT_CAPTURED',
        customerId: existing.customerId,
        customerName: existing.customerName,
        sessionId: newSessionId(),
        metadata: { orderId: existing.id, razorpayPaymentId: input.razorpayPaymentId, amount: existing.totalAmount },
      }
    ),
  });
  if (!result.applied) return { order: result.order, alreadyProcessed: true };

  // A retry succeeded after a failure: the recovery link must not be payable any more.
  if (result.order.paymentLinkId) void RazorpayService.cancelPaymentLink(result.order.paymentLinkId);

  return { order: result.order, alreadyProcessed: false };
}

// Guards against two simultaneous failure notifications creating two recovery links.
const recoveriesInFlight = new Map<string, Promise<{ order: Order; recovery: RecoveryInfo }>>();

export async function handlePaymentFailed(input: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  errorCode?: string;
  errorDescription?: string;
}): Promise<{ order: Order; recovery: RecoveryInfo }> {
  const existing = await repo.getOrderByRazorpayOrderId(input.razorpayOrderId);
  if (!existing) throw orderNotFound();
  if (isPaid(existing)) throw new HttpError(409, 'ALREADY_PAID', 'This order has already been paid');
  if (existing.recovery) return { order: existing, recovery: existing.recovery };

  const inFlight = recoveriesInFlight.get(existing.id);
  if (inFlight) return inFlight;

  const work = (async () => {
    const reason = input.errorDescription ?? 'Payment failed at the bank or gateway';
    const failed = await repo.applyPaymentTransition({
      orderId: existing.id,
      fromStatuses: ['pending', 'processing', 'failed'],
      orderPatch: { status: 'failed' },
      payment: {
        razorpayPaymentId: input.razorpayPaymentId,
        razorpayOrderId: input.razorpayOrderId,
        orderId: existing.id,
        customerName: existing.customerName,
        amount: existing.totalAmount,
        status: 'failed',
        method: 'unknown',
        errorCode: input.errorCode,
        errorDescription: reason,
        simulated: existing.simulated,
      },
      inventory: [],
      events: [
        {
          type: 'PAYMENT_FAILED',
          customerId: existing.customerId,
          customerName: existing.customerName,
          sessionId: newSessionId(),
          metadata: { orderId: existing.id, razorpayPaymentId: input.razorpayPaymentId, amount: existing.totalAmount, reason },
        },
      ],
    });
    if (!failed.applied) throw new HttpError(409, 'ALREADY_PAID', 'This order has already been paid');
    const order = failed.order;

    // Short AI budget: Razorpay retries webhooks that answer slowly, and the link must not wait on Gemini.
    const agent = await RecoveryAgent.analyzeRecoveryOpportunity(order.customerId, order.totalAmount, reason, {
      orderId: order.id,
      timeoutMs: 3000,
      maxAttempts: 1,
    });

    // The shopper may have retried and paid while the agent was working: never leave a
    // payable recovery link on a paid order (it could charge them twice).
    const current = await repo.getOrderById(order.id);
    if (!current || isPaid(current)) {
      void RazorpayService.cancelPaymentLink(agent.paymentLinkId);
      throw new HttpError(409, 'ALREADY_PAID', 'This order has already been paid');
    }

    const recovery: RecoveryInfo = {
      paymentLinkId: agent.paymentLinkId,
      paymentUrl: agent.paymentUrl,
      incentiveOffer: agent.incentiveOffer,
      intentScore: agent.intentScore,
    };

    const updated = await repo.updateOrder(order.id, {
      paymentLinkId: recovery.paymentLinkId,
      recovery,
      // The recovery action, not the original bundle, is what will earn this order if the link is paid.
      recoveryActionId: agent.actionId,
    });
    return { order: updated, recovery };
  })();

  recoveriesInFlight.set(existing.id, work);
  try {
    return await work;
  } finally {
    recoveriesInFlight.delete(existing.id);
  }
}

export async function handlePaymentLinkPaid(input: {
  paymentLinkId: string;
  razorpayPaymentId: string;
}): Promise<{ order: Order; alreadyProcessed: boolean }> {
  const existing = await repo.getOrderByPaymentLinkId(input.paymentLinkId);
  if (!existing) throw orderNotFound();
  if (isPaid(existing)) return { order: existing, alreadyProcessed: true };

  const orderPatch: Partial<Order> = {
    status: 'recovered',
    razorpayPaymentId: input.razorpayPaymentId,
    paymentMethod: 'Razorpay Payment Link',
    isAiAttributed: true,
    attributionType: 'recovery',
    aiInfluencedAmount: existing.totalAmount,
    baseAmount: 0,
    aiActionId: existing.recoveryActionId ?? existing.aiActionId,
  };
  const paid: Order = { ...existing, ...orderPatch };
  const result = await repo.applyPaymentTransition({
    orderId: existing.id,
    fromStatuses: ['failed', 'pending', 'processing'],
    orderPatch,
    ...paidOrderEffects(
      paid,
      {
        razorpayPaymentId: input.razorpayPaymentId,
        razorpayOrderId: existing.razorpayOrderId ?? input.paymentLinkId,
        orderId: existing.id,
        customerName: existing.customerName,
        amount: existing.totalAmount,
        status: 'captured',
        method: 'payment_link',
        isRecovery: true,
        simulated: existing.simulated,
      },
      {
        type: 'AI_RECOVERY_SUCCESS',
        customerId: existing.customerId,
        customerName: existing.customerName,
        sessionId: newSessionId(),
        metadata: { orderId: existing.id, paymentLinkId: input.paymentLinkId, amount: existing.totalAmount },
      }
    ),
  });
  return { order: result.order, alreadyProcessed: !result.applied };
}
