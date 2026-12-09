import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { clientIp, enforceRateLimit, RATE_LIMITS } from '@/server/rate-limit';
import { HttpError } from '@/server/http';
import { POST as chat } from '@/app/api/ai/chat/route';
import { POST as webhook } from '@/app/api/webhooks/razorpay/route';

const from = (ip?: string, init: RequestInit = {}) =>
  new Request('http://localhost/api/x', {
    method: 'POST',
    ...init,
    headers: { 'Content-Type': 'application/json', ...(ip ? { 'x-forwarded-for': ip } : {}), ...(init.headers ?? {}) },
  });

beforeEach(async () => {
  // Pin the clock mid-window so a minute boundary can never split a test's calls.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T10:00:20Z'));
  vi.stubEnv('GEMINI_API_KEY', '');
  await repo.resetDemoData();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('enforceRateLimit', () => {
  it('the 11th AI call in a minute is 429 with Retry-After', async () => {
    expect(RATE_LIMITS.ai).toBe(10);
    for (let i = 0; i < 10; i++) await enforceRateLimit(from('1.1.1.1'), 'ai');
    const err = await enforceRateLimit(from('1.1.1.1'), 'ai').catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    expect(err.headers['Retry-After']).toBe('40');
  });

  it('different IPs have separate limits', async () => {
    for (let i = 0; i < RATE_LIMITS.ai; i++) await enforceRateLimit(from('2.2.2.2'), 'ai');
    await expect(enforceRateLimit(from('3.3.3.3'), 'ai')).resolves.toBeUndefined();
  });

  it('groups are separate', async () => {
    for (let i = 0; i < RATE_LIMITS.ai; i++) await enforceRateLimit(from('4.4.4.4'), 'ai');
    await expect(enforceRateLimit(from('4.4.4.4'), 'checkout')).resolves.toBeUndefined();
  });

  it('uses the first x-forwarded-for address, or "unknown"', () => {
    expect(clientIp(from('9.9.9.9, 10.0.0.1'))).toBe('9.9.9.9');
    expect(clientIp(from())).toBe('unknown');
  });

  it('has the agreed limits per minute', () => {
    expect(RATE_LIMITS).toEqual({ ai: 10, checkout: 20, scenario: 5, auth: 10, public: 60, exposure: 20 });
  });
});

describe('rate limits on routes', () => {
  it('chat answers 429 RATE_LIMITED after 10 quick messages', async () => {
    const send = () => chat(from('5.5.5.5', { body: JSON.stringify({ query: 'cheapest product' }) }));
    for (let i = 0; i < 10; i++) expect((await send()).status).toBe(200);
    const limited = await send();
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBe('40');
    expect((await limited.json()).error.code).toBe('RATE_LIMITED');
  });

  it('the Razorpay webhook is never rate limited', async () => {
    for (let i = 0; i < 70; i++) {
      const res = await webhook(from('6.6.6.6', { body: '{}', headers: { 'x-razorpay-signature': 'bad' } }));
      expect(res.status).not.toBe(429);
    }
  });
});
