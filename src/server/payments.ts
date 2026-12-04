import 'server-only';
import crypto from 'crypto';
import { store } from '@/lib/db/store';
import { RazorpayService } from '@/lib/razorpay';
import { RecoveryAgent } from '@/lib/agents/recoveryAgent';
import { RevenueAttributionEngine } from '@/lib/analytics/attribution';
import { HttpError } from '@/server/http';
import { priceCart } from '@/server/pricing';
import { upsertCustomer, type CheckoutCustomer } from '@/server/customers';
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

const pricingDeps = {
  getProduct: (id: string) => store.getProductById(id),
  getAction: (id: string) => store.getActionById(id),
};

function newSessionId() {
  return `sess_${crypto.randomBytes(6).toString('hex')}`;
}

function orderNotFound(): HttpError {
  return new HttpError(404, 'ORDER_NOT_FOUND', 'No order matches this payment');
}

export async function createCheckout(input: { lines: CartLineInput[]; customer: CheckoutCustomer }): Promise<CheckoutResult> {
  const priced = priceCart(input.lines, pricingDeps);
  const customer = upsertCustomer(input.customer);

  // Razorpay first: if it is unavailable no orphan order is left behind.
  const receipt = `rcpt_${crypto.randomBytes(8).toString('hex')}`;
  const rzpOrder = await RazorpayService.createOrder(priced.total, receipt, { customerId: customer.id, receipt });

  const order = store.createOrder({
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

  store.recordEvent({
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

function decrementInventory(order: Order) {
  for (const item of order.items) {
    const product = store.getProductById(item.product.id);
    if (product) store.updateProduct(product.id, { inventory: Math.max(0, product.inventory - item.quantity) });
  }
}

/** Credits the customer's lifetime metrics and the AI action that earned the revenue. */
function creditPaidOrder(order: Order) {
  const attribution = RevenueAttributionEngine.calculateAttribution(order);

  const customer = store.getCustomerById(order.customerId);
  if (customer) {
    const ordersCount = customer.ordersCount + 1;
    const lifetimeValue = customer.lifetimeValue + order.totalAmount;
    store.updateCustomer(customer.id, {
      ordersCount,
      lifetimeValue,
      averageOrderValue: Math.round(lifetimeValue / ordersCount),
      aiAttributedRevenue: customer.aiAttributedRevenue + attribution.aiInfluencedAmount,
      hasFailedPayment: false,
      failedPaymentAmount: undefined,
      lastActive: new Date().toISOString(),
    });
  }

  if (order.aiActionId && attribution.aiInfluencedAmount > 0) {
    store.updateActionStatus(order.aiActionId, 'accepted', attribution.aiInfluencedAmount);
  }

  store.recordEvent({
    type: 'ORDER_COMPLETED',
    customerId: order.customerId,
    customerName: order.customerName,
    sessionId: newSessionId(),
    metadata: { orderId: order.id, orderNumber: order.orderNumber, total: order.totalAmount },
  });
}

export function finalizeCapturedPayment(input: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  method?: string;
}): { order: Order; alreadyProcessed: boolean } {
  const existing = store.getOrderByRazorpayOrderId(input.razorpayOrderId);
  if (!existing) throw orderNotFound();
  if (isPaid(existing)) return { order: existing, alreadyProcessed: true };

  const order = store.updateOrder(existing.id, {
    status: 'completed',
    razorpayPaymentId: input.razorpayPaymentId,
    paymentMethod: (input.method && METHOD_LABELS[input.method]) || existing.paymentMethod,
  });

  store.recordPayment({
    razorpayPaymentId: input.razorpayPaymentId,
    razorpayOrderId: input.razorpayOrderId,
    orderId: order.id,
    customerName: order.customerName,
    amount: order.totalAmount,
    status: 'captured',
    method: input.method ?? 'unknown',
  });
  decrementInventory(order);

  store.recordEvent({
    type: 'PAYMENT_CAPTURED',
    customerId: order.customerId,
    customerName: order.customerName,
    sessionId: newSessionId(),
    metadata: { orderId: order.id, razorpayPaymentId: input.razorpayPaymentId, amount: order.totalAmount },
  });
  creditPaidOrder(order);

  // A retry succeeded after a failure: the recovery link must not be payable any more.
  if (order.paymentLinkId) void RazorpayService.cancelPaymentLink(order.paymentLinkId);

  return { order, alreadyProcessed: false };
}

// Guards against two simultaneous failure notifications creating two recovery links.
const recoveriesInFlight = new Map<string, Promise<{ order: Order; recovery: RecoveryInfo }>>();

export async function handlePaymentFailed(input: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  errorCode?: string;
  errorDescription?: string;
}): Promise<{ order: Order; recovery: RecoveryInfo }> {
  const existing = store.getOrderByRazorpayOrderId(input.razorpayOrderId);
  if (!existing) throw orderNotFound();
  if (isPaid(existing)) throw new HttpError(409, 'ALREADY_PAID', 'This order has already been paid');
  if (existing.recovery) return { order: existing, recovery: existing.recovery };

  const inFlight = recoveriesInFlight.get(existing.id);
  if (inFlight) return inFlight;

  const work = (async () => {
    const reason = input.errorDescription ?? 'Payment failed at the bank or gateway';
    const order = store.updateOrder(existing.id, { status: 'failed' });

    store.recordPayment({
      razorpayPaymentId: input.razorpayPaymentId,
      razorpayOrderId: input.razorpayOrderId,
      orderId: order.id,
      customerName: order.customerName,
      amount: order.totalAmount,
      status: 'failed',
      method: 'unknown',
      errorCode: input.errorCode,
      errorDescription: reason,
    });

    store.recordEvent({
      type: 'PAYMENT_FAILED',
      customerId: order.customerId,
      customerName: order.customerName,
      sessionId: newSessionId(),
      metadata: { orderId: order.id, razorpayPaymentId: input.razorpayPaymentId, amount: order.totalAmount, reason },
    });

    // Short AI budget: Razorpay retries webhooks that answer slowly, and the link must not wait on Gemini.
    const agent = await RecoveryAgent.analyzeRecoveryOpportunity(order.customerId, order.totalAmount, reason, {
      orderId: order.id,
      timeoutMs: 3000,
      maxAttempts: 1,
    });

    // The shopper may have retried and paid while the agent was working: never leave a
    // payable recovery link on a paid order (it could charge them twice).
    const current = store.getOrderById(order.id);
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

    const updated = store.updateOrder(order.id, {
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

export function handlePaymentLinkPaid(input: {
  paymentLinkId: string;
  razorpayPaymentId: string;
}): { order: Order; alreadyProcessed: boolean } {
  const existing = store.getOrderByPaymentLinkId(input.paymentLinkId);
  if (!existing) throw orderNotFound();
  if (isPaid(existing)) return { order: existing, alreadyProcessed: true };

  const order = store.updateOrder(existing.id, {
    status: 'recovered',
    razorpayPaymentId: input.razorpayPaymentId,
    paymentMethod: 'Razorpay Payment Link',
    isAiAttributed: true,
    attributionType: 'recovery',
    aiInfluencedAmount: existing.totalAmount,
    baseAmount: 0,
    aiActionId: existing.recoveryActionId ?? existing.aiActionId,
  });

  store.recordPayment({
    razorpayPaymentId: input.razorpayPaymentId,
    razorpayOrderId: order.razorpayOrderId ?? input.paymentLinkId,
    orderId: order.id,
    customerName: order.customerName,
    amount: order.totalAmount,
    status: 'captured',
    method: 'payment_link',
    isRecovery: true,
  });
  decrementInventory(order);

  store.recordEvent({
    type: 'AI_RECOVERY_SUCCESS',
    customerId: order.customerId,
    customerName: order.customerName,
    sessionId: newSessionId(),
    metadata: { orderId: order.id, paymentLinkId: input.paymentLinkId, amount: order.totalAmount },
  });
  creditPaidOrder(order);

  return { order, alreadyProcessed: false };
}
