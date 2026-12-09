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
import { currentArm } from '@/server/experiment';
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

/** The simulator's public key id (checkout UI shows it only for simulated orders). */
const DEMO_PUBLIC_KEY_ID = 'rzp_test_antara_demo_key';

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

/** Events about an order belong to the shopper's browser session when we know it. */
function sessionOf(order: Pick<Order, 'sessionId'>) {
  return order.sessionId ?? newSessionId();
}

/** The experiment fields an ORDER_COMPLETED event carries, so conversions can be counted per arm. */
function experimentMetadata(order: Order): Record<string, string> {
  if (!order.experimentId || !order.arm || !order.sessionId) return {};
  return { experimentId: order.experimentId, arm: order.arm, sessionId: order.sessionId };
}

function orderNotFound(): HttpError {
  return new HttpError(404, 'ORDER_NOT_FOUND', 'No order matches this payment');
}

/**
 * Prices the cart on the server and opens a Razorpay order. `simulated` (demo scenarios) uses the
 * built-in simulator even when Razorpay test keys are set; without real keys every order is simulated.
 */
export async function createCheckout(input: {
  lines: CartLineInput[];
  customer: CheckoutCustomer;
  simulated?: boolean;
  /** The shopper's browser session: puts the order in their experiment arm. */
  sessionId?: string;
}): Promise<CheckoutResult> {
  const simulated = input.simulated === true || RazorpayService.getMode() === 'demo';
  const priced = priceCart(input.lines, await loadPricingDeps(input.lines));
  const customer = await upsertCustomer(input.customer);
  const experiment = input.sessionId ? { sessionId: input.sessionId, ...(await currentArm(input.sessionId)) } : {};

  // Razorpay first: if it is unavailable no orphan order is left behind.
  const receipt = `rcpt_${crypto.randomBytes(8).toString('hex')}`;
  const rzpOrder = await RazorpayService.createOrder(priced.total, receipt, { customerId: customer.id, receipt }, { simulated });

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
    simulated,
    isAiAttributed: priced.aiInfluencedAmount > 0,
    aiActionId: priced.aiActionId,
    attributionType: priced.aiInfluencedAmount > 0 ? 'bundle' : undefined,
    ...experiment,
  });

  await repo.recordEvent({
    type: 'PAYMENT_CREATED',
    customerId: customer.id,
    customerName: customer.name,
    sessionId: sessionOf(order),
    metadata: { orderId: order.id, razorpayOrderId: rzpOrder.id, amount: priced.total },
  });

  return {
    orderId: order.id,
    razorpayOrderId: rzpOrder.id,
    amountPaise: rzpOrder.amount,
    currency: 'INR',
    keyId: simulated ? DEMO_PUBLIC_KEY_ID : RazorpayService.getPublicKeyId(),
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
        sessionId: sessionOf(order),
        metadata: { orderId: order.id, orderNumber: order.orderNumber, total: order.totalAmount, ...experimentMetadata(order) },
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
  webhookEventId?: string;
  /** 'reconcile': found by the reconciliation job (a missed webhook); marked on the event. */
  source?: 'reconcile';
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
    webhookEventId: input.webhookEventId,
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
        sessionId: sessionOf(existing),
        metadata: {
          orderId: existing.id,
          razorpayPaymentId: input.razorpayPaymentId,
          amount: existing.totalAmount,
          ...(input.source === 'reconcile' ? { reconciled: true } : {}),
        },
      }
    ),
  });
  if (!result.applied) return { order: result.order, alreadyProcessed: true };

  // A retry succeeded after a failure: the recovery link must not be payable any more.
  // Awaited: on serverless the function may be frozen as soon as it answers.
  if (result.order.paymentLinkId) await RazorpayService.cancelPaymentLink(result.order.paymentLinkId);

  return { order: result.order, alreadyProcessed: false };
}

/** A recovery claim older than this is treated as abandoned (its server crashed) and may be taken over. */
export const RECOVERY_STALE_MS = 120_000;

/**
 * A failed payment, in two steps:
 *  1. one atomic write: the order is marked failed and the failed payment and event are recorded
 *     (with the webhook event id, so a retried webhook never records them twice);
 *  2. the recovery link: claimed in the database first, so across all servers exactly one caller
 *     creates it. A crash between the steps is healed by the next retry once the claim is stale.
 */
export async function handlePaymentFailed(input: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  errorCode?: string;
  errorDescription?: string;
  /** Razorpay's payment method (upi, card, netbanking, …) when the webhook reports it. */
  method?: string;
  webhookEventId?: string;
}): Promise<{ order: Order; recovery: RecoveryInfo | null }> {
  const existing = await repo.getOrderByRazorpayOrderId(input.razorpayOrderId);
  if (!existing) throw orderNotFound();
  if (isPaid(existing)) throw new HttpError(409, 'ALREADY_PAID', 'This order has already been paid');

  const reason = input.errorDescription ?? 'Payment failed at the bank or gateway';
  // Step 1 runs once per failure: skipped when an interrupted recovery is being resumed.
  if (existing.recoveryStatus !== 'pending') {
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
        method: input.method ?? 'unknown',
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
          sessionId: sessionOf(existing),
          metadata: { orderId: existing.id, razorpayPaymentId: input.razorpayPaymentId, amount: existing.totalAmount, reason },
        },
      ],
      webhookEventId: input.webhookEventId,
    });
    if (!failed.applied && !failed.duplicate) throw new HttpError(409, 'ALREADY_PAID', 'This order has already been paid');
    // A link already exists (an earlier failure, or the abandoned sweep): this failure is recorded
    // above and the same link stands.
    if (failed.order.recovery) return { order: failed.order, recovery: failed.order.recovery };
    if (failed.order.recoverySkipped) return { order: failed.order, recovery: null };
  } else if (existing.recovery) {
    return { order: existing, recovery: existing.recovery };
  }

  // Holdout shoppers never see AI, the Recovery Agent included: that is the experiment's control.
  if (existing.arm === 'holdout') {
    const order = await repo.updateOrder(existing.id, { recoverySkipped: 'holdout' });
    return { order, recovery: null };
  }

  return createRecoveryLink(existing, reason);
}

/**
 * Step 2 of a failed payment, and the abandoned-checkout sweep: the Recovery Agent's payment link.
 * Claimed in the database first, so across all servers exactly one caller creates it; a link that
 * could charge an already-paid order is cancelled before answering.
 */
export async function createRecoveryLink(existing: Order, reason: string): Promise<{ order: Order; recovery: RecoveryInfo }> {
  const claimedAt = await repo.claimRecovery(existing.id, RECOVERY_STALE_MS);
  if (!claimedAt) {
    const current = await repo.getOrderById(existing.id);
    if (current?.recovery) return { order: current, recovery: current.recovery };
    throw new HttpError(409, 'RECOVERY_IN_PROGRESS', 'Another server is creating the recovery link for this order');
  }
  try {
    const order = (await repo.getOrderById(existing.id))!;

    // Short AI budget: Razorpay retries webhooks that answer slowly, and the link must not wait on Gemini.
    const agent = await RecoveryAgent.analyzeRecoveryOpportunity(order.customerId, order.totalAmount, reason, {
      orderId: order.id,
      timeoutMs: 3000,
      maxAttempts: 1,
      simulated: order.simulated,
    });

    // The shopper may have retried and paid while the agent was working: never leave a
    // payable recovery link on a paid order (it could charge them twice).
    const current = await repo.getOrderById(order.id);
    if (!current || isPaid(current)) {
      await RazorpayService.cancelPaymentLink(agent.paymentLinkId);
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
      recoveryStatus: 'done',
    });
    // A capture may have landed between the check above and this write; it could not see the
    // link to cancel it, so cancel it here and take the link off the paid order.
    if (isPaid(updated)) {
      await RazorpayService.cancelPaymentLink(recovery.paymentLinkId);
      await repo.updateOrder(order.id, { paymentLinkId: undefined, recovery: undefined, recoveryActionId: undefined });
      throw new HttpError(409, 'ALREADY_PAID', 'This order has already been paid');
    }
    return { order: updated, recovery };
  } catch (err) {
    // Release our claim so the next webhook retry can try again straight away; a claim another
    // server has taken over since is left alone.
    await repo.releaseRecovery(existing.id, claimedAt).catch(() => undefined);
    throw err;
  }
}

export async function handlePaymentLinkPaid(input: {
  paymentLinkId: string;
  razorpayPaymentId: string;
  webhookEventId?: string;
  /** The link's reference id from Razorpay (our order id): finds the order if the link id was never saved. */
  referenceId?: string;
  /** 'reconcile': found by the reconciliation job (a missed webhook); marked on the event. */
  source?: 'reconcile';
}): Promise<{ order: Order; alreadyProcessed: boolean }> {
  const existing =
    (await repo.getOrderByPaymentLinkId(input.paymentLinkId)) ??
    (input.referenceId ? await repo.getOrderById(input.referenceId) : undefined);
  if (!existing) throw orderNotFound();
  if (isPaid(existing)) return { order: existing, alreadyProcessed: true };

  const orderPatch: Partial<Order> = {
    status: 'recovered',
    paymentLinkId: input.paymentLinkId,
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
    webhookEventId: input.webhookEventId,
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
        sessionId: sessionOf(existing),
        metadata: {
          orderId: existing.id,
          paymentLinkId: input.paymentLinkId,
          amount: existing.totalAmount,
          ...(input.source === 'reconcile' ? { reconciled: true } : {}),
        },
      }
    ),
  });
  return { order: result.order, alreadyProcessed: !result.applied };
}
