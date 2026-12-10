import 'server-only';
import crypto from 'crypto';
import { isDemoEnabled } from '@/server/env';
import { HttpError } from '@/server/http';

export interface RazorpayOrderResponse {
  id: string;
  entity: 'order';
  amount: number; // paise
  amount_paid: number;
  amount_due: number;
  currency: 'INR';
  receipt: string;
  status: 'created' | 'attempted' | 'paid';
  attempts: number;
  notes: Record<string, string>;
  created_at: number;
  mode: 'live' | 'demo';
}

export interface RazorpayPaymentLinkResponse {
  id: string;
  short_url: string;
  status: 'created' | 'paid' | 'expired';
  amount: number; // rupees
  customer: { name: string; email?: string; contact?: string };
  mode: 'live' | 'demo';
}

export interface CreatePaymentLinkInput {
  amountRupees: number;
  customer: { name: string; email?: string; contact?: string };
  description: string;
  /** Our order id; Razorpay stores it so the link can be matched back to the order. */
  referenceId: string;
  notes?: Record<string, string>;
}

// Publicly known secrets used only when no real keys are configured (demo mode).
const DEMO_KEY_ID = 'rzp_test_antara_demo_key';
const DEMO_KEY_SECRET = 'antara_demo_key_secret';
const DEMO_WEBHOOK_SECRET = 'antara_demo_webhook_secret';
const API_BASE = 'https://api.razorpay.com/v1';

const randomId = () => crypto.randomBytes(6).toString('hex');

/** Constant-time comparison of two hex digests; false for any malformed input. */
function safeEqualHex(expectedHex: string, receivedHex: string): boolean {
  if (typeof receivedHex !== 'string' || !/^[0-9a-f]+$/i.test(receivedHex)) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const received = Buffer.from(receivedHex, 'hex');
  if (expected.length !== received.length) return false;
  return crypto.timingSafeEqual(expected, received);
}

function paymentsNotConfigured(): HttpError {
  return new HttpError(503, 'PAYMENTS_NOT_CONFIGURED', 'Razorpay keys are not configured and demo mode is disabled');
}

/** Per-call limit for reconciliation reads: 20 orders a run must fit in the 60 s function limit. */
export const RAZORPAY_GET_TIMEOUT_MS = 2_500;

export class RazorpayService {
  /** `live` only when real Razorpay keys are configured; otherwise the built-in simulator is used. */
  public static getMode(): 'live' | 'demo' {
    const key = process.env.RAZORPAY_KEY_ID;
    const secret = process.env.RAZORPAY_KEY_SECRET;
    const looksReal = !!key && (key.startsWith('rzp_test_') || key.startsWith('rzp_live_')) && !key.includes('demo');
    return looksReal && !!secret ? 'live' : 'demo';
  }

  /** Real-money keys (rzp_live_). Demo tools are never allowed next to them. Test keys (rzp_test_) are fine. */
  public static isRealMoney(): boolean {
    return this.getMode() === 'live' && !!process.env.RAZORPAY_KEY_ID?.startsWith('rzp_live_');
  }

  /** The simulator's secret: only for orders the simulator created, and never next to real-money keys. */
  private static getSimulatorSecret(): string {
    // No keys and demo off: payments simply are not configured (same answer as before Phase 3).
    if (!isDemoEnabled() && this.getMode() === 'demo') throw paymentsNotConfigured();
    if (!isDemoEnabled() || this.isRealMoney()) {
      throw new HttpError(403, 'SIMULATOR_DISABLED', 'The payment simulator is disabled on this deployment');
    }
    return DEMO_KEY_SECRET;
  }

  public static getPublicKeyId(): string {
    return this.getMode() === 'live' ? (process.env.RAZORPAY_KEY_ID as string) : DEMO_KEY_ID;
  }

  private static getKeySecret(): string {
    if (this.getMode() === 'live') return process.env.RAZORPAY_KEY_SECRET as string;
    if (!isDemoEnabled()) throw paymentsNotConfigured();
    return DEMO_KEY_SECRET;
  }

  /** Returns null when webhooks cannot be verified safely (live keys but no webhook secret). */
  private static getWebhookSecret(): string | null {
    const configured = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (configured) return configured;
    if (this.getMode() === 'live') {
      console.warn('[razorpay] RAZORPAY_WEBHOOK_SECRET is not set; rejecting all webhooks');
      return null;
    }
    if (!isDemoEnabled()) throw paymentsNotConfigured();
    return DEMO_WEBHOOK_SECRET;
  }

  private static authHeader(): string {
    return `Basic ${Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64')}`;
  }

  private static async postToRazorpay<T>(path: string, body: unknown): Promise<T> {
    try {
      const res = await fetch(`${API_BASE}${path}`, {
        method: 'POST',
        headers: { Authorization: this.authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        console.error(`[razorpay] ${path} failed with status ${res.status}: ${await res.text().catch(() => '')}`);
        throw new HttpError(502, 'RAZORPAY_UNAVAILABLE', 'Payment provider is unavailable, please try again');
      }
      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof HttpError) throw err;
      console.error(`[razorpay] ${path} request error`, err);
      throw new HttpError(502, 'RAZORPAY_UNAVAILABLE', 'Payment provider is unavailable, please try again');
    }
  }

  public static async createOrder(
    amountRupees: number,
    receipt: string,
    notes: Record<string, string> = {},
    opts: { simulated?: boolean } = {}
  ): Promise<RazorpayOrderResponse> {
    const amountPaise = Math.round(amountRupees * 100);
    if (opts.simulated) this.getSimulatorSecret(); // throws when the simulator is not allowed

    if (this.getMode() === 'live' && !opts.simulated) {
      const order = await this.postToRazorpay<Omit<RazorpayOrderResponse, 'mode'>>('/orders', {
        amount: amountPaise,
        currency: 'INR',
        receipt,
        notes,
      });
      return { ...order, mode: 'live' };
    }

    return {
      id: `order_demo_${randomId()}`,
      entity: 'order',
      amount: amountPaise,
      amount_paid: 0,
      amount_due: amountPaise,
      currency: 'INR',
      receipt,
      status: 'created',
      attempts: 0,
      notes,
      created_at: Math.floor(Date.now() / 1000),
      mode: 'demo',
    };
  }

  public static async createPaymentLink(input: CreatePaymentLinkInput & { simulated?: boolean }): Promise<RazorpayPaymentLinkResponse> {
    if (input.simulated) this.getSimulatorSecret();
    if (this.getMode() === 'live' && !input.simulated) {
      type LinkBody = { id: string; short_url: string; status: RazorpayPaymentLinkResponse['status']; customer: RazorpayPaymentLinkResponse['customer'] };
      // Razorpay refuses a second link with the same reference id. If a server crashed after
      // creating the link but before saving it, the retry finds and reuses that link instead.
      const link = await this.postToRazorpay<LinkBody>(
        '/payment_links',
        {
          amount: Math.round(input.amountRupees * 100),
          currency: 'INR',
          accept_partial: false,
          description: input.description,
          reference_id: input.referenceId,
          customer: input.customer,
          notify: { sms: true, email: true },
          reminder_enable: true,
          notes: input.notes ?? {},
        }
      ).catch(async (err) => {
        const existing = await this.findOpenPaymentLink(input.referenceId);
        if (!existing) throw err;
        return existing as LinkBody;
      });
      return {
        id: link.id,
        short_url: link.short_url,
        status: link.status,
        amount: input.amountRupees,
        customer: link.customer,
        mode: 'live',
      };
    }

    const id = `plink_demo_${randomId()}`;
    return {
      id,
      short_url: `https://rzp.io/l/${id}`,
      status: 'created',
      amount: input.amountRupees,
      customer: input.customer,
      mode: 'demo',
    };
  }

  private static async getFromRazorpay<T>(path: string): Promise<T> {
    // A hung call must count as one failed order, not stall the whole reconciliation run.
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), RAZORPAY_GET_TIMEOUT_MS);
    try {
      const res = await fetch(`${API_BASE}${path}`, { headers: { Authorization: this.authHeader() }, signal: abort.signal });
      if (!res.ok) {
        console.error(`[razorpay] GET ${path} failed with status ${res.status}`);
        throw new HttpError(502, 'RAZORPAY_UNAVAILABLE', 'Payment provider is unavailable, please try again');
      }
      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof HttpError) throw err;
      console.error(`[razorpay] GET ${path} request error`, err);
      throw new HttpError(502, 'RAZORPAY_UNAVAILABLE', 'Payment provider is unavailable, please try again');
    } finally {
      clearTimeout(timer);
    }
  }

  /** The payments Razorpay has for one of its orders (used by reconciliation). Throws on API errors. */
  public static async fetchOrderPayments(orderId: string): Promise<Array<{ id: string; status: string; method?: string }>> {
    const body = await this.getFromRazorpay<{ items?: Array<{ id: string; status: string; method?: string }> }>(
      `/orders/${encodeURIComponent(orderId)}/payments`,
    );
    return (body.items ?? []).map((p) => ({ id: p.id, status: p.status, method: p.method }));
  }

  /** A payment link's status and the payment that paid it, if any (used by reconciliation). Throws on API errors. */
  public static async fetchPaymentLink(id: string): Promise<{ status: string; paymentId: string | null }> {
    const body = await this.getFromRazorpay<{ status: string; payments?: Array<{ payment_id: string; status?: string }> | null }>(
      `/payment_links/${encodeURIComponent(id)}`,
    );
    // A link can list failed attempts before the payment that paid it.
    const captured = (body.payments ?? []).find((p) => p.status === 'captured');
    return { status: body.status, paymentId: captured?.payment_id ?? null };
  }

  /** An unpaid link Razorpay already has for this reference id, or null. Best effort, never throws. */
  private static async findOpenPaymentLink(referenceId: string): Promise<{ id: string; short_url: string; status: RazorpayPaymentLinkResponse['status']; customer: RazorpayPaymentLinkResponse['customer'] } | null> {
    try {
      const res = await fetch(`${API_BASE}/payment_links?reference_id=${encodeURIComponent(referenceId)}`, {
        headers: { Authorization: this.authHeader() },
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { payment_links?: Array<{ id: string; short_url: string; status: RazorpayPaymentLinkResponse['status']; customer: RazorpayPaymentLinkResponse['customer'] }> };
      return body.payment_links?.find((l) => l.status === 'created') ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Cancels an unpaid recovery link (e.g. the shopper retried and paid normally), so they
   * cannot be charged twice. Best effort: failures are logged, never thrown.
   */
  public static async cancelPaymentLink(paymentLinkId: string): Promise<void> {
    if (this.getMode() !== 'live' || paymentLinkId.startsWith('plink_demo_')) return;
    try {
      await this.postToRazorpay(`/payment_links/${encodeURIComponent(paymentLinkId)}/cancel`, {});
    } catch (err) {
      console.error(`[razorpay] could not cancel payment link ${paymentLinkId}`, err);
    }
  }

  /** Checks Razorpay's checkout signature: HMAC_SHA256(order_id|payment_id, key_secret). Never skipped. */
  public static verifySignature(orderId: string, paymentId: string, signature: string, opts: { simulated?: boolean } = {}): boolean {
    const secret = opts.simulated ? this.getSimulatorSecret() : this.getKeySecret();
    const expected = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
    return safeEqualHex(expected, signature);
  }

  /** Checks the `x-razorpay-signature` header: HMAC_SHA256(raw body, webhook secret). Never skipped. */
  public static verifyWebhookSignature(rawBody: string, signature: string): boolean {
    const secret = this.getWebhookSecret();
    if (!secret) return false;
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    return safeEqualHex(expected, signature);
  }

  /**
   * Simulator only: produces the signature Razorpay would have produced for a simulated order,
   * so it goes through exactly the same verification code as a real one.
   */
  public static signForSimulation(orderId: string, paymentId: string): string {
    return crypto.createHmac('sha256', this.getSimulatorSecret()).update(`${orderId}|${paymentId}`).digest('hex');
  }
}
