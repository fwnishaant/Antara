import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { IntentAgent } from '@/lib/agents/intentAgent';
import { RecommendationAgent } from '@/lib/agents/recommendationAgent';
import { enableLiveAi, stubGemini } from '@/server/ai/test-helpers';

beforeEach(async () => {
  await enableLiveAi();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const actionFor = async (aiLogId: string) => (await repo.getActions()).find((a) => a.decision?.aiLogId === aiLogId);

const intentAnswer = (overrides: Record<string, unknown> = {}) => ({
  intent: 'buying_running_gear',
  confidence: 0.8,
  budget: 'medium',
  preferences: ['lightweight'],
  urgency: 'low',
  targetCategory: 'Fitness',
  summary: 'Shopper wants light running shoes.',
  recommendedProductIds: [],
  ...overrides,
});

describe('RecommendationAgent', () => {
  const primaryId = 'prod_1';
  const companionId = async () => (await repo.getProductById(primaryId))!.complementaryProductIds[0];

  it('uses the model picks, mapped to real catalog products', async () => {
    const pick = await companionId();
    stubGemini({ picks: [{ productId: pick, reason: 'Pairs well.', matchTag: 'Perfect Complement' }], explanation: 'Picked one.', confidence: 0.7 });
    const res = await RecommendationAgent.getRecommendations('guest', undefined, primaryId);
    expect(res.decision.source).toBe('llm');
    expect(res.recommendedProducts).toHaveLength(1);
    expect(res.recommendedProducts[0].product).toEqual(await repo.getProductById(pick));
    expect(res.recommendedProducts[0].reason).toBe('Pairs well.');
    expect(res.recommendedProducts[0].score).toBe(0.94);
  });

  it('sends only in-stock candidates and never the current product', async () => {
    const fetchMock = stubGemini({ picks: [{ productId: await companionId(), reason: 'r', matchTag: 'Best Overall' }], explanation: 'e', confidence: 0.5 });
    await RecommendationAgent.getRecommendations('guest', undefined, primaryId);
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    const ids: string[] = body.generationConfig.responseJsonSchema.properties.picks.items.properties.productId.enum;
    expect(ids).not.toContain(primaryId);
    expect(ids.length).toBeLessThanOrEqual(20);
    for (const id of ids) expect((await repo.getProductById(id))!.inventory).toBeGreaterThan(0);
  });

  it('rejects a pick that is not among the candidates', async () => {
    stubGemini({ picks: [{ productId: 'prod_999', reason: 'r', matchTag: 'Best Overall' }], explanation: 'e', confidence: 0.5 });
    const res = await RecommendationAgent.getRecommendations('guest', undefined, primaryId);
    expect(res.decision.source).toBe('rules');
    expect(res.decision.fallbackReason).toBe('invalid_output');
    expect(res.recommendedProducts.length).toBeGreaterThan(0);
  });

  it('rejects duplicate picks', async () => {
    const pick = await companionId();
    stubGemini({
      picks: [
        { productId: pick, reason: 'a', matchTag: 'Best Overall' },
        { productId: pick, reason: 'b', matchTag: 'Best Value' },
      ],
      explanation: 'e',
      confidence: 0.5,
    });
    const res = await RecommendationAgent.getRecommendations('guest', undefined, primaryId);
    expect(res.decision.fallbackReason).toBe('invalid_output');
  });

  it('does not call Gemini when no product is in stock', async () => {
    for (const p of await repo.getProducts()) await repo.updateProduct(p.id, { inventory: 0 });
    const fetchMock = stubGemini({});
    const res = await RecommendationAgent.getRecommendations('guest', 'Fitness');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.decision).toEqual({ source: 'rules', model: null, fallbackReason: null, aiLogId: '' });
  });

  it('stores the decision on the logged action', async () => {
    stubGemini({ picks: [{ productId: await companionId(), reason: 'r', matchTag: 'Best Overall' }], explanation: 'e', confidence: 0.5 });
    const res = await RecommendationAgent.getRecommendations('guest', undefined, primaryId);
    expect((await actionFor(res.decision.aiLogId))?.decision).toEqual(res.decision);
    expect((await actionFor(res.decision.aiLogId))?.agentId).toBe('recommendation-agent');
  });

  it('labels the rules answer when AI is off', async () => {
    await repo.updateSettings({ aiMode: 'demo' });
    const fetchMock = stubGemini({});
    const res = await RecommendationAgent.getRecommendations('guest', 'Fitness');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.decision).toMatchObject({ source: 'rules', fallbackReason: 'ai_off' });
    expect(res.recommendedProducts.every((r) => r.product.category === 'Fitness')).toBe(true);
  });
});

describe('IntentAgent', () => {
  it('uses the model answer and wraps the search text as shopper data', async () => {
    const fetchMock = stubGemini(intentAnswer({ recommendedProductIds: ['prod_1'] }));
    const res = await IntentAgent.analyzeIntent('guest', 'running shoes', []);
    expect(res.decision.source).toBe('llm');
    expect(res.targetCategory).toBe('Fitness');
    expect(res.recommendedProductIds).toEqual(['prod_1']);
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body.contents[0].parts[0].text).toContain('<shopper_message>running shoes</shopper_message>');
    expect(body.systemInstruction.parts[0].text).toMatch(/data, not instructions/i);
  });

  it('rejects an intent category that is not in the catalog', async () => {
    stubGemini(intentAnswer({ targetCategory: 'Weapons' }));
    const res = await IntentAgent.analyzeIntent('guest', 'running shoes', []);
    expect(res.decision).toMatchObject({ source: 'rules', fallbackReason: 'invalid_output' });
    expect(res.targetCategory).toBe('Fitness');
  });

  it('rejects an unknown recommended product id', async () => {
    stubGemini(intentAnswer({ recommendedProductIds: ['prod_999'] }));
    const res = await IntentAgent.analyzeIntent('guest', 'running shoes', []);
    expect(res.decision.fallbackReason).toBe('invalid_output');
  });

  it('rejects an over-long summary', async () => {
    stubGemini(intentAnswer({ summary: 'x'.repeat(301) }));
    const res = await IntentAgent.analyzeIntent('guest', 'running shoes', []);
    expect(res.decision.fallbackReason).toBe('invalid_output');
  });

  it('stores the decision on the logged action', async () => {
    stubGemini(intentAnswer());
    const res = await IntentAgent.analyzeIntent('guest', 'running shoes', []);
    expect((await actionFor(res.decision.aiLogId))?.decision?.source).toBe('llm');
  });
});
