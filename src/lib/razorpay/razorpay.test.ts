import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RAZORPAY_GET_TIMEOUT_MS, RazorpayService } from '@/lib/razorpay';

const hmac = (secret: string, data: string) => crypto.createHmac('sha256', secret).update(data).digest('hex');

function demoEnv() {
  vi.stubEnv('RAZORPAY_KEY_ID', '');
  vi.stubEnv('RAZORPAY_KEY_SECRET', '');
  vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', '');
  vi.stubEnv('DEMO_MODE', '');
  vi.stubEnv('NODE_ENV', 'test');
}

function liveEnv() {
  vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_test_abc123');
  vi.stubEnv('RAZORPAY_KEY_SECRET', 'live_secret');
  vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', 'hook_secret');
}

beforeEach(demoEnv);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('mode detection', () => {
  it('is demo with no keys', () => {
    expect(RazorpayService.getMode()).toBe('demo');
  });

  it('is demo for placeholder keys containing "demo"', () => {
    vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_test_antara_demo_key');
    vi.stubEnv('RAZORPAY_KEY_SECRET', 'x');
    expect(RazorpayService.getMode()).toBe('demo');
  });

  it('is live for real test keys', () => {
    liveEnv();
    expect(RazorpayService.getMode()).toBe('live');
    expect(RazorpayService.getPublicKeyId()).toBe('rzp_test_abc123');
  });
});

describe('payment signature verification', () => {
  it('rejects a fake signature in demo mode (no bypass)', () => {
    expect(RazorpayService.verifySignature('o', 'p', 'valid_demo_sig')).toBe(false);
  });

  it('accepts a simulator signature in demo mode', () => {
    expect(RazorpayService.verifySignature('o', 'p', RazorpayService.signForSimulation('o', 'p'))).toBe(true);
  });

  it('rejects a simulator signature for a different payment', () => {
    expect(RazorpayService.verifySignature('o', 'p2', RazorpayService.signForSimulation('o', 'p'))).toBe(false);
  });

  it('returns false (no throw) for wrong-length or non-hex signatures', () => {
    expect(RazorpayService.verifySignature('o', 'p', 'abc')).toBe(false);
    expect(RazorpayService.verifySignature('o', 'p', 'z'.repeat(64))).toBe(false);
  });

  it('verifies real HMACs with the live key secret', () => {
    liveEnv();
    expect(RazorpayService.verifySignature('o', 'p', hmac('live_secret', 'o|p'))).toBe(true);
    expect(RazorpayService.verifySignature('o', 'p', hmac('other', 'o|p'))).toBe(false);
  });
});

describe('webhook signature verification', () => {
  it('accepts the correct signature and rejects others', () => {
    liveEnv();
    const body = '{"event":"payment.captured"}';
    expect(RazorpayService.verifyWebhookSignature(body, hmac('hook_secret', body))).toBe(true);
    expect(RazorpayService.verifyWebhookSignature(body, hmac('hook_secret', body + ' '))).toBe(false);
    expect(RazorpayService.verifyWebhookSignature(body, '')).toBe(false);
  });

  it('rejects everything in live mode when no webhook secret is configured', () => {
    liveEnv();
    vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', '');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const body = '{}';
    expect(RazorpayService.verifyWebhookSignature(body, hmac('antara_demo_webhook_secret', body))).toBe(false);
    warn.mockRestore();
  });

  it('signs demo webhooks with the demo secret', () => {
    const body = '{}';
    expect(RazorpayService.verifyWebhookSignature(body, hmac('antara_demo_webhook_secret', body))).toBe(true);
  });
});

describe('one demo rule (DEMO_MODE unset = demo on, also in production)', () => {
  it('signs simulated payments in a production build with no keys and no DEMO_MODE', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(RazorpayService.signForSimulation('o', 'p')).toBe(hmac('antara_demo_key_secret', 'o|p'));
    const body = '{}';
    expect(RazorpayService.verifyWebhookSignature(body, hmac('antara_demo_webhook_secret', body))).toBe(true);
  });

  it('answers 503 PAYMENTS_NOT_CONFIGURED when DEMO_MODE=false and no keys are set', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DEMO_MODE', 'false');
    expect(() => RazorpayService.signForSimulation('o', 'p')).toThrow(
      expect.objectContaining({ status: 503, code: 'PAYMENTS_NOT_CONFIGURED' })
    );
  });
});

describe('.env.example', () => {
  it('stays in demo mode when copied unchanged', () => {
    const text = readFileSync(path.resolve(__dirname, '../../../.env.example'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m) vi.stubEnv(m[1], m[2]);
    }
    expect(RazorpayService.getMode()).toBe('demo');
  });
});

describe('simulator', () => {
  it('is disabled next to real-money (rzp_live_) keys', () => {
    liveEnv();
    vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_live_abc123');
    expect(() => RazorpayService.signForSimulation('o', 'p')).toThrow(
      expect.objectContaining({ status: 403, code: 'SIMULATOR_DISABLED' })
    );
  });
});

describe('createOrder', () => {
  it('returns a simulated order in demo mode without calling the network', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const order = await RazorpayService.createOrder(1558, 'rcpt_1', { orderId: 'ord_1' });
    expect(order.id).toMatch(/^order_demo_/);
    expect(order.amount).toBe(155800);
    expect(order.mode).toBe('demo');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('throws RAZORPAY_UNAVAILABLE instead of faking an order when live API fails', async () => {
    liveEnv();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(RazorpayService.createOrder(100, 'r')).rejects.toMatchObject({
      status: 502,
      code: 'RAZORPAY_UNAVAILABLE',
    });
    warn.mockRestore();
  });

  it('sends amount in paise with basic auth in live mode', async () => {
    liveEnv();
    const fetchSpy = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: 'order_live_1', amount: 10000, currency: 'INR', status: 'created' }), {
          status: 200,
        })
    );
    vi.stubGlobal('fetch', fetchSpy);
    const order = await RazorpayService.createOrder(100, 'r');
    expect(order.id).toBe('order_live_1');
    expect(order.mode).toBe('live');
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.razorpay.com/v1/orders');
    expect(JSON.parse(init.body as string).amount).toBe(10000);
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from('rzp_test_abc123:live_secret').toString('base64')}`
    );
  });
});

describe('createPaymentLink', () => {
  it('returns a simulated link in demo mode', async () => {
    const link = await RazorpayService.createPaymentLink({
      amountRupees: 500,
      customer: { name: 'A', email: 'a@b.com', contact: '9876543210' },
      description: 'Recovery',
      referenceId: 'ord_1',
      notes: { orderId: 'ord_1' },
    });
    expect(link.id).toMatch(/^plink_demo_/);
    expect(link.short_url).toContain(link.id);
    expect(link.mode).toBe('demo');
  });

  it('throws RAZORPAY_UNAVAILABLE when the live API fails', async () => {
    liveEnv();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      RazorpayService.createPaymentLink({
        amountRupees: 500,
        customer: { name: 'A', email: 'a@b.com', contact: '9876543210' },
        description: 'Recovery',
        referenceId: 'ord_1',
      })
    ).rejects.toMatchObject({ status: 502, code: 'RAZORPAY_UNAVAILABLE' });
    err.mockRestore();
  });
});

describe('cancelPaymentLink', () => {
  it('is a no-op in demo mode', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await RazorpayService.cancelPaymentLink('plink_demo_1');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('calls the cancel endpoint in live mode', async () => {
    liveEnv();
    const fetchSpy = vi.fn(async () => new Response('{"status":"cancelled"}', { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    await RazorpayService.cancelPaymentLink('plink_live_1');
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.razorpay.com/v1/payment_links/plink_live_1/cancel');
    expect(init.method).toBe('POST');
  });

  it('logs instead of throwing when cancellation fails', async () => {
    liveEnv();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 400 })));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(RazorpayService.cancelPaymentLink('plink_live_1')).resolves.toBeUndefined();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe('production guard', () => {
  it('refuses to use the demo secret in production when DEMO_MODE=false', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DEMO_MODE', 'false');
    expect(() => RazorpayService.verifySignature('o', 'p', 'a'.repeat(64))).toThrow(
      expect.objectContaining({ status: 503, code: 'PAYMENTS_NOT_CONFIGURED' })
    );
  });

  it('allows the demo secret in production when DEMO_MODE=true', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DEMO_MODE', 'true');
    expect(RazorpayService.verifySignature('o', 'p', RazorpayService.signForSimulation('o', 'p'))).toBe(true);
  });
});

describe('createPaymentLink after a crash', () => {
  it('reuses the existing link when Razorpay already has one for this reference id', async () => {
    liveEnv();
    const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/payment_links') && init?.method === 'POST') {
        return new Response(JSON.stringify({ error: { description: 'reference_id already exists' } }), { status: 400 });
      }
      if (u.includes('/payment_links?reference_id=ord_crashed')) {
        return new Response(
          JSON.stringify({ payment_links: [{ id: 'plink_existing', short_url: 'https://rzp.io/i/x', status: 'created', customer: {} }] }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const link = await RazorpayService.createPaymentLink({
      amountRupees: 500,
      customer: { name: 'A' },
      description: 'd',
      referenceId: 'ord_crashed',
    });
    expect(link).toMatchObject({ id: 'plink_existing', short_url: 'https://rzp.io/i/x', mode: 'live' });
    vi.unstubAllGlobals();
  });
});

describe('reconciliation reads', () => {
  it('gives up on a Razorpay call that never answers, as a 502', async () => {
    liveEnv();
    vi.useFakeTimers();
    const fetchMock = vi.fn((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      const call = RazorpayService.fetchOrderPayments('order_hung');
      const outcome = expect(call).rejects.toMatchObject({ status: 502, code: 'RAZORPAY_UNAVAILABLE' });
      await vi.advanceTimersByTimeAsync(RAZORPAY_GET_TIMEOUT_MS + 1);
      await outcome;
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('takes the captured payment of a paid link, not an earlier failed attempt', async () => {
    liveEnv();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      status: 'paid',
      payments: [
        { payment_id: 'pay_failed_first', status: 'failed' },
        { payment_id: 'pay_captured', status: 'captured' },
      ],
    }), { status: 200 })));
    expect(await RazorpayService.fetchPaymentLink('plink_x')).toEqual({ status: 'paid', paymentId: 'pay_captured' });
  });

  it('reports no payment id when a link has no captured payment', async () => {
    liveEnv();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      status: 'paid', payments: [{ payment_id: 'pay_failed', status: 'failed' }],
    }), { status: 200 })));
    expect((await RazorpayService.fetchPaymentLink('plink_y')).paymentId).toBeNull();
  });
});
