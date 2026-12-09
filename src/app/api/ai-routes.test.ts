import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { POST as chat } from '@/app/api/ai/chat/route';
import { POST as recommend } from '@/app/api/ai/recommend/route';
import { POST as analyzeIntent } from '@/app/api/ai/analyze-intent/route';
import { POST as growthAction } from '@/app/api/ai/growth-action/route';
import { POST as bundles } from '@/app/api/bundles/route';
import { GET as getAiLog } from '@/app/api/ai/logs/[id]/route';
import { aiLogs, enableLiveAi, jsonResponse } from '@/server/ai/test-helpers';

const post = (body: unknown) =>
  new Request('http://localhost/api/ai/x', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

beforeEach(async () => {
  await repo.resetDemoData();
});
afterEach(() => vi.unstubAllEnvs());

describe('AI routes use { data } / { error }', () => {
  it('chat returns { data } on success', async () => {
    const res = await chat(post({ query: 'cheapest product' }) as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.detectedCategory).toBe('CHEAPEST_PRODUCT');
    expect(body.data.decision.source).toBe('rules');
  });

  it('chat ignores a client customerId, so callers cannot act on another customer', async () => {
    const victim = (await repo.getCustomers())[0];
    const before = { ...(await repo.getCustomerById(victim.id))! };
    const victimActions = async () => (await repo.getActions()).filter((a) => a.customerId === victim.id).length;
    const actionsBefore = await victimActions();
    const res = await chat(post({ query: 'my payment failed for 9999', customerId: victim.id }) as any);
    expect(res.status).toBe(200);
    expect(await repo.getCustomerById(victim.id)).toEqual(before);
    expect(await victimActions()).toBe(actionsBefore);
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
    expect((await repo.getActions())[0].customerId).toBe('guest');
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

describe('GET /api/ai/logs/[id]', () => {
  const get = (id: string) => getAiLog(new Request(`http://localhost/api/ai/logs/${id}`), { params: { id } });

  afterEach(() => vi.unstubAllGlobals());

  it('returns a logged AI call by id', async () => {
    const intent = await (await analyzeIntent(post({ searchQuery: 'running shoes' }) as any)).json();
    const res = await get(intent.data.decision.aiLogId);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toMatchObject({ id: intent.data.decision.aiLogId, task: 'intent', source: 'rules' });
    expect(body.data.prompt).toContain('<shopper_message>running shoes</shopper_message>');
  });

  it('404s for unknown ids', async () => {
    const res = await get('ailog_nope');
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe('NOT_FOUND');
  });

  it('log entries never contain the API key', async () => {
    await enableLiveAi();
    vi.stubEnv('GEMINI_API_KEY', 'test-key-123');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: { message: 'API key test-key-123 not valid' } }, 400))
    );
    const intent = await (await analyzeIntent(post({ searchQuery: 'running shoes' }) as any)).json();
    expect(intent.data.decision.fallbackReason).toBe('http_error');
    const res = await get(intent.data.decision.aiLogId);
    expect(JSON.stringify(await res.json())).not.toContain('test-key-123');
    expect(JSON.stringify(aiLogs())).not.toContain('test-key-123');
  });
});

describe('Phase 4: holdout sessions get no AI', () => {
  const SESSION = 'sess_holdout_test';
  const setHoldout = (holdoutPercent: number) =>
    repo.updateSettings({ experiment: { id: 'exp_1', holdoutPercent, startedAt: '2026-12-09T00:00:00.000Z' } });

  const cases: Array<[string, (req: any) => Promise<Response>, Record<string, unknown>]> = [
    ['/api/bundles', bundles, { productId: 'prod_1', sessionId: SESSION }],
    ['/api/ai/analyze-intent', analyzeIntent, { viewedProductIds: ['prod_1'], sessionId: SESSION }],
    ['/api/ai/growth-action', growthAction, { lines: [{ productId: 'prod_1', quantity: 2 }], sessionId: SESSION }],
    ['/api/ai/chat', chat, { query: 'cheapest product', sessionId: SESSION }],
  ];

  for (const [name, handler, body] of cases) {
    it(`${name} answers { arm: 'holdout' } for a holdout session and runs no agent`, async () => {
      await setHoldout(100);
      const gemini = vi.fn();
      vi.stubGlobal('fetch', gemini);
      const actionsBefore = (await repo.getActions()).length;
      const logsBefore = aiLogs().length;

      const res = await handler(post(body));
      expect(res.status).toBe(200);
      expect((await res.json()).data).toEqual({ arm: 'holdout' });
      expect(gemini).not.toHaveBeenCalled();
      expect((await repo.getActions()).length).toBe(actionsBefore);
      expect(aiLogs().length).toBe(logsBefore);
      vi.unstubAllGlobals();
    });

    it(`${name} still answers normally for a treatment session`, async () => {
      await setHoldout(0);
      const res = await handler(post(body));
      expect(res.status).toBe(200);
      expect((await res.json()).data).not.toEqual({ arm: 'holdout' });
    });
  }

  it('a request without sessionId is treated as treatment even at 100% holdout', async () => {
    await setHoldout(100);
    const res = await chat(post({ query: 'cheapest product' }) as any);
    expect((await res.json()).data.detectedCategory).toBe('CHEAPEST_PRODUCT');
  });
});

describe('Phase 3 minor #3: AI log write', () => {
  it('an AI answer still succeeds when writing its log fails', async () => {
    const { vi } = await import('vitest');
    const logSpy = vi.spyOn(repo, 'logAiCall').mockRejectedValue(new Error('db down'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await analyzeIntent(post({ viewedProductIds: ['prod_1'] }) as any);
    expect(res.status).toBe(200);
    expect((await res.json()).data).toBeTruthy();
    expect(logSpy).toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalled();
    logSpy.mockRestore();
    errSpy.mockRestore();
  });
});
