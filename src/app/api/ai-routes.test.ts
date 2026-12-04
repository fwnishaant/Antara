import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/lib/db/store';
import { POST as chat } from '@/app/api/ai/chat/route';
import { POST as recommend } from '@/app/api/ai/recommend/route';
import { POST as analyzeIntent } from '@/app/api/ai/analyze-intent/route';
import { POST as growthAction } from '@/app/api/ai/growth-action/route';

const post = (body: unknown) =>
  new Request('http://localhost/api/ai/x', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

beforeEach(() => store.resetDemoData());
afterEach(() => vi.unstubAllEnvs());

describe('AI routes use { data } / { error }', () => {
  it('chat returns { data } on success', async () => {
    const res = await chat(post({ query: 'cheapest product' }) as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.detectedCategory).toBe('CHEAPEST_PRODUCT');
    expect(body.data.decision.source).toBe('rules');
  });

  it('chat returns 400 VALIDATION_FAILED for a missing query', async () => {
    const res = await chat(post({}) as any);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('VALIDATION_FAILED');
  });

  it('chat rejects a 501-character query', async () => {
    const res = await chat(post({ query: 'x'.repeat(501) }) as any);
    expect(res.status).toBe(400);
  });

  it('chat returns 400 INVALID_JSON for a broken body', async () => {
    const res = await chat(post('{not json') as any);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('INVALID_JSON');
  });

  it('recommend returns { data } and defaults to a guest shopper', async () => {
    const res = await recommend(post({ targetCategory: 'Fitness' }) as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.recommendedProducts.length).toBeGreaterThan(0);
    expect(store.getActions()[0].customerId).toBe('guest');
  });

  it('recommend returns 400 for an over-long id', async () => {
    const res = await recommend(post({ currentProductId: 'x'.repeat(65) }) as any);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('VALIDATION_FAILED');
  });

  it('analyze-intent returns 400 VALIDATION_FAILED for bad input', async () => {
    const res = await analyzeIntent(post({ searchQuery: 'x'.repeat(301) }) as any);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('VALIDATION_FAILED');
  });

  it('growth-action returns 400 VALIDATION_FAILED for bad input', async () => {
    const res = await growthAction(post({ lines: [{ productId: 'prod_1', quantity: 0 }] }) as any);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('VALIDATION_FAILED');
  });
});
