import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/lib/db/store';
import { GrowthAgent } from '@/lib/agents/growthAgent';
import { RecoveryAgent, RECOVERY_INCENTIVES } from '@/lib/agents/recoveryAgent';
import { enableLiveAi, stubGemini } from '@/server/ai/test-helpers';
import type { CartItem } from '@/types';

beforeEach(() => enableLiveAi());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const cartOf = (...ids: string[]): CartItem[] => ids.map((id) => ({ product: store.getProductById(id)!, quantity: 1 }));
const companionOf = (id: string) =>
  store.getProductById(id)!.complementaryProductIds.find((c) => (store.getProductById(c)?.inventory ?? 0) > 0)!;
const growthAnswer = (overrides: Record<string, unknown> = {}) => ({
  action: 'recommend_bundle',
  companionIds: [companionOf('prod_1')],
  reasoning: 'These go together.',
  confidence: 0.7,
  ...overrides,
});

describe('GrowthAgent', () => {
  it('uses the model choice but computes every number on the server', async () => {
    stubGemini(growthAnswer());
    const res = await GrowthAgent.evaluateGrowthIntervention('guest', cartOf('prod_1'));
    const companion = store.getProductById(companionOf('prod_1'))!;
    expect(res.decision.source).toBe('llm');
    expect(res.action).toBe('recommend_bundle');
    expect(res.recommendedProducts).toEqual([companion]);
    expect(res.expectedAdditionalRevenue).toBe(Math.round(companion.price * 0.85));
    expect(res.bundleDiscountPrice).toBe(store.getProductById('prod_1')!.price + Math.round(companion.price * 0.85));
    expect(res.reasoning).toBe('These go together.');
  });

  it('never lets the model set the revenue or price numbers', async () => {
    stubGemini(growthAnswer({ expectedAdditionalRevenue: 999999, bundleDiscountPrice: 1 }));
    const res = await GrowthAgent.evaluateGrowthIntervention('guest', cartOf('prod_1'));
    expect(res.decision).toMatchObject({ source: 'rules', fallbackReason: 'invalid_output' });
    expect(res.expectedAdditionalRevenue).toBe(
      res.recommendedProducts.reduce((sum, p) => sum + Math.round(p.price * 0.85), 0)
    );
  });

  it('rejects a companion already in the cart', async () => {
    const companion = companionOf('prod_1');
    stubGemini(growthAnswer({ companionIds: [companion] }));
    const res = await GrowthAgent.evaluateGrowthIntervention('guest', cartOf('prod_1', companion));
    expect(res.decision.fallbackReason).toBe('invalid_output');
  });

  it('builds the action title on the server, never from model text', async () => {
    stubGemini(growthAnswer({ action: 'suggest_upsell' }));
    const res = await GrowthAgent.evaluateGrowthIntervention('guest', cartOf('prod_1'));
    expect(res.decision.source).toBe('llm');
    expect(res.actionTitle).toBe(`Suggest Upsell (+₹${res.expectedAdditionalRevenue.toLocaleString('en-IN')} AOV)`);
  });

  it('rejects a model answer that writes its own title', async () => {
    stubGemini(growthAnswer({ actionTitle: 'Bundle (+₹99,999 AOV)' }));
    const res = await GrowthAgent.evaluateGrowthIntervention('guest', cartOf('prod_1'));
    expect(res.decision.fallbackReason).toBe('invalid_output');
    expect(res.actionTitle).not.toContain('99,999');
  });

  it('does not call Gemini when no companion is in stock', async () => {
    for (const p of store.getProducts()) if (p.id !== 'prod_1') store.updateProduct(p.id, { inventory: 0 });
    const fetchMock = stubGemini(growthAnswer());
    const res = await GrowthAgent.evaluateGrowthIntervention('guest', cartOf('prod_1'));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.action).toBe('nudge_checkout');
    expect(res.decision).toEqual({ source: 'rules', model: null, fallbackReason: null, aiLogId: '' });
  });

  it('suggests nothing for a non-bundle action', async () => {
    stubGemini(growthAnswer({ action: 'nudge_checkout', companionIds: [] }));
    const res = await GrowthAgent.evaluateGrowthIntervention('guest', cartOf('prod_1'));
    expect(res.action).toBe('nudge_checkout');
    expect(res.recommendedProducts).toEqual([]);
    expect(res.expectedAdditionalRevenue).toBe(0);
  });

  it('answers no_action for an empty cart without calling Gemini', async () => {
    const fetchMock = stubGemini(growthAnswer());
    const res = await GrowthAgent.evaluateGrowthIntervention('guest', []);
    expect(res.action).toBe('no_action');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stores the decision on the logged action', async () => {
    stubGemini(growthAnswer());
    const res = await GrowthAgent.evaluateGrowthIntervention('guest', cartOf('prod_1'));
    const action = store.getActions().find((a) => a.decision?.aiLogId === res.decision.aiLogId);
    expect(action?.agentId).toBe('growth-agent');
  });
});

describe('RecoveryAgent', () => {
  const recoveryAnswer = (overrides: Record<string, unknown> = {}) => ({
    reasoning: 'Bank declined; a fresh link usually works.',
    recommendedAction: 'Send a payment link',
    incentiveOffer: RECOVERY_INCENTIVES[1],
    confidence: 0.6,
    ...overrides,
  });

  it('uses the model wording, keeps the link and numbers from the server', async () => {
    stubGemini(recoveryAnswer());
    const res = await RecoveryAgent.analyzeRecoveryOpportunity('guest', 2500, 'Bank declined');
    expect(res.decision.source).toBe('llm');
    expect(res.reasoning).toBe('Bank declined; a fresh link usually works.');
    expect(res.incentiveOffer).toBe(RECOVERY_INCENTIVES[1]);
    expect(res.cartValue).toBe(2500);
    expect(res.paymentLinkId).toMatch(/^plink_/);
  });

  it('rejects an incentive outside RECOVERY_INCENTIVES', async () => {
    stubGemini(recoveryAnswer({ incentiveOffer: '90% off everything' }));
    const res = await RecoveryAgent.analyzeRecoveryOpportunity('guest', 2500, 'Bank declined');
    expect(res.decision.fallbackReason).toBe('invalid_output');
    expect(RECOVERY_INCENTIVES).toContain(res.incentiveOffer);
  });

  it('rejects a model-supplied payment URL', async () => {
    stubGemini(recoveryAnswer({ paymentUrl: 'https://evil.example' }));
    const res = await RecoveryAgent.analyzeRecoveryOpportunity('guest', 2500, 'Bank declined');
    expect(res.decision.fallbackReason).toBe('invalid_output');
    expect(res.paymentUrl).not.toContain('evil');
  });
});
