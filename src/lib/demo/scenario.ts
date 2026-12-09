import 'server-only';
import crypto from 'crypto';
import { repo } from '@/server/repo';
import { IntentAgent } from '@/lib/agents/intentAgent';
import { RecommendationAgent } from '@/lib/agents/recommendationAgent';
import { RazorpayService } from '@/lib/razorpay';
import { formatINR } from '@/lib/utils';
import { proposeBundle } from '@/server/bundles';
import { upsertCustomer } from '@/server/customers';
import {
  createCheckout,
  finalizeCapturedPayment,
  handlePaymentFailed,
  handlePaymentLinkPaid,
} from '@/server/payments';
import type { Product } from '@/types';

export interface ScenarioStep {
  stepIndex: number;
  totalSteps: number;
  title: string;
  agentName?: string;
  description: string;
  status: 'running' | 'completed' | 'failed';
  delayMs: number;
  data?: Record<string, unknown>;
}

interface RunOptions {
  /** Pause between steps (server runs use 0; the page replays steps with its own timing). */
  delayMs?: number;
  onStep?: (step: ScenarioStep) => void;
}

export const DEMO_CUSTOMER = { name: 'Demo Shopper', email: 'demo.shopper@example.com', phone: '9876543210' };

const demoSession = () => `sess_demo_${crypto.randomBytes(6).toString('hex')}`;
const demoPaymentId = () => `pay_demo_${crypto.randomBytes(7).toString('hex')}`;

/** The preferred product if it is in stock, otherwise the first in-stock product (optionally in a category). */
async function pickInStock(preferredId: string, category?: Product['category']): Promise<Product> {
  const preferred = await repo.getProductById(preferredId);
  if (preferred && preferred.inventory > 0) return preferred;
  const products = (await repo.getProducts()).filter((p) => p.inventory > 0);
  const fallback = products.find((p) => !category || p.category === category) ?? products[0];
  if (!fallback) throw new Error('Demo needs at least one product in stock. Reset demo data to restock.');
  return fallback;
}

/**
 * Guided demos that drive the same services real shoppers use: logged bundle actions,
 * server pricing, a signed (simulated) Razorpay payment and the payment lifecycle.
 * Every number shown in a step comes from what actually happened.
 */
export class DemoScenarioRunner {
  private static async emit(steps: ScenarioStep[], step: Omit<ScenarioStep, 'status'>, opts: RunOptions) {
    const full: ScenarioStep = { ...step, status: 'completed' };
    steps.push(full);
    opts.onStep?.(full);
    if (opts.delayMs) await new Promise((res) => setTimeout(res, opts.delayMs));
  }

  public static async runGrowthDemo(opts: RunOptions = {}): Promise<ScenarioStep[]> {
    const steps: ScenarioStep[] = [];
    const totalSteps = 7;
    const delayMs = opts.delayMs ?? 0;
    const sessionId = demoSession();
    const customer = await upsertCustomer(DEMO_CUSTOMER);
    const query = 'wireless noise cancelling headphones under 5000';

    // 1. Intent
    const intent = await IntentAgent.analyzeIntent(customer.id, query);
    await repo.recordEvent({ type: 'SEARCH_PERFORMED', customerId: customer.id, customerName: customer.name, sessionId, metadata: { query } });
    await this.emit(steps, { stepIndex: 1, totalSteps, title: 'Customer Intent Discovery', agentName: 'Intent Intelligence Agent', description: `Shopper searched "${query}". ${intent.summary}`, delayMs }, opts);

    // 2. Recommendation
    const primary = await pickInStock('prod_1', 'Electronics');
    await RecommendationAgent.getRecommendations(customer.id, primary.category, primary.id);
    await this.emit(steps, { stepIndex: 2, totalSteps, title: 'Catalog Recommendation Selection', agentName: 'Commerce Recommendation Agent', description: `Recommended ${primary.name} (${formatINR(primary.price)}).`, delayMs }, opts);

    // 3. Add to cart
    await repo.recordEvent({ type: 'PRODUCT_ADDED_TO_CART', customerId: customer.id, customerName: customer.name, sessionId, metadata: { productId: primary.id } });
    await this.emit(steps, { stepIndex: 3, totalSteps, title: 'Item Added to Shopping Cart', agentName: 'Storefront', description: `${primary.name} added to cart.`, delayMs }, opts);

    // 4. Bundle offer (logged action that checkout can verify)
    const bundle = await proposeBundle({ productId: primary.id, sessionId, customerId: customer.id });
    await repo.recordEvent({ type: 'AI_BUNDLE_ACCEPTED', customerId: customer.id, customerName: customer.name, sessionId, metadata: { actionId: bundle.actionId } });
    await this.emit(steps, {
      stepIndex: 4, totalSteps, title: 'Dynamic Bundle Cross-Sell Accepted', agentName: 'Revenue Growth Agent',
      description: `Offered ${bundle.companions.map((p) => p.name).join(' + ')} as a bundle: ${formatINR(bundle.bundlePrice)} instead of ${formatINR(bundle.totalBefore)}.`,
      delayMs,
    }, opts);

    // 5. Razorpay order (server-priced)
    const checkout = await createCheckout({
      lines: [bundle.primary, ...bundle.companions].map((p) => ({ productId: p.id, quantity: 1, bundleActionId: bundle.actionId })),
      customer: DEMO_CUSTOMER,
      simulated: true,
    });
    await this.emit(steps, { stepIndex: 5, totalSteps, title: 'Razorpay Order Created', agentName: 'Payment Service', description: `Server-priced Razorpay order ${checkout.razorpayOrderId} for ${formatINR(checkout.amountPaise / 100)}.`, delayMs }, opts);

    // 6. Signed payment, verified exactly like a real Razorpay callback
    const paymentId = demoPaymentId();
    const signature = RazorpayService.signForSimulation(checkout.razorpayOrderId, paymentId);
    if (!RazorpayService.verifySignature(checkout.razorpayOrderId, paymentId, signature, { simulated: true })) {
      throw new Error('Demo payment signature failed verification');
    }
    const { order } = await finalizeCapturedPayment({ razorpayOrderId: checkout.razorpayOrderId, razorpayPaymentId: paymentId, method: 'upi' });
    await this.emit(steps, { stepIndex: 6, totalSteps, title: 'Payment Verified & Captured', agentName: 'Payment Verification', description: `HMAC signature verified. Order ${order.orderNumber} is COMPLETED.`, delayMs }, opts);

    // 7. Attribution
    await this.emit(steps, {
      stepIndex: 7, totalSteps, title: 'AI Revenue Attributed', agentName: 'Autonomous Growth Analyst',
      description: `${formatINR(order.aiInfluencedAmount)} of ${formatINR(order.totalAmount)} on order ${order.orderNumber} attributed to the Growth Agent's bundle.`,
      delayMs,
      data: { orderId: order.id, aiInfluencedAmount: order.aiInfluencedAmount },
    }, opts);

    return steps;
  }

  public static async runRecoveryDemo(opts: RunOptions = {}): Promise<ScenarioStep[]> {
    const steps: ScenarioStep[] = [];
    const totalSteps = 5;
    const delayMs = opts.delayMs ?? 0;
    const product = await pickInStock('prod_5');

    const checkout = await createCheckout({ lines: [{ productId: product.id, quantity: 1 }], customer: DEMO_CUSTOMER, simulated: true });
    const failed = await handlePaymentFailed({
      razorpayOrderId: checkout.razorpayOrderId,
      razorpayPaymentId: demoPaymentId(),
      errorCode: 'GATEWAY_ERROR',
      errorDescription: 'Bank UPI timeout (simulated)',
    });
    // The demo checkout has no shopper session, so it is never in the holdout and always gets a link.
    const recovery = failed.recovery;
    if (!recovery) throw new Error('Demo recovery expected a payment link');

    await this.emit(steps, { stepIndex: 1, totalSteps, title: 'Payment Failure Detected', agentName: 'Payment Service', description: `${failed.order.customerName}'s ${formatINR(failed.order.totalAmount)} payment for ${product.name} failed: bank UPI timeout.`, delayMs }, opts);
    await this.emit(steps, { stepIndex: 2, totalSteps, title: 'High-Intent Recovery Signal', agentName: 'Revenue Recovery Agent', description: `Intent score ${recovery.intentScore}%. Starting the payment-link recovery workflow.`, delayMs }, opts);
    await this.emit(steps, { stepIndex: 3, totalSteps, title: 'Razorpay Payment Link Created', agentName: 'Revenue Recovery Agent', description: `Payment link ${recovery.paymentLinkId} created for order ${failed.order.orderNumber}. Offer: ${recovery.incentiveOffer}.`, delayMs }, opts);

    const { order } = await handlePaymentLinkPaid({ paymentLinkId: recovery.paymentLinkId, razorpayPaymentId: demoPaymentId() });
    await this.emit(steps, { stepIndex: 4, totalSteps, title: 'Payment Link Paid', agentName: 'Payment Verification', description: `Shopper paid ${formatINR(order.totalAmount)} through the link. Order ${order.orderNumber} is RECOVERED.`, delayMs }, opts);
    await this.emit(steps, {
      stepIndex: 5, totalSteps, title: 'Recovered Revenue Recorded', agentName: 'Autonomous Growth Analyst',
      description: `${formatINR(order.totalAmount)} added to Recovered Revenue and credited to the Recovery Agent.`,
      delayMs,
      data: { orderId: order.id, recoveredAmount: order.totalAmount },
    }, opts);

    return steps;
  }
}
