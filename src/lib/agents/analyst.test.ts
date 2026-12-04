import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/lib/db/store';
import { AnalystAgent, resetAnalystCache } from '@/lib/agents/analystAgent';
import { GET as getOverview } from '@/app/api/analytics/overview/route';
import { GET as getInsights } from '@/app/api/analytics/insights/route';
import { enableLiveAi, stubGemini } from '@/server/ai/test-helpers';

const answer = {
  recommendedMerchantActions: ['Restock the best seller.'],
  dataDrivenExplanation: 'Revenue is concentrated in a few products.',
  conversionChangeText: 'Conversion is steady.',
  confidence: 0.6,
};

function addCompletedOrder(productId: string, quantity: number) {
  const product = store.getProductById(productId)!;
  store.createOrder({
    customerId: 'guest',
    customerName: 'Test Buyer',
    items: [{ product, quantity, unitPrice: product.price }],
    totalAmount: product.price * quantity,
    baseAmount: product.price * quantity,
    aiInfluencedAmount: 0,
    status: 'completed',
    paymentMethod: 'Razorpay UPI',
  } as Parameters<typeof store.createOrder>[0]);
  store.recalculateAnalytics();
}

beforeEach(() => {
  enableLiveAi();
  resetAnalystCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Analyst insights', () => {
  it('overview never calls Gemini', async () => {
    const fetchMock = stubGemini(answer);
    for (let i = 0; i < 3; i++) {
      const res = await getOverview();
      expect(res.status).toBe(200);
      expect((await res.json()).data.analytics.totalRevenue).toBe(store.getAnalytics().totalRevenue);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('insights are cached until orders change', async () => {
    const fetchMock = stubGemini(answer);
    const first = await (await getInsights()).json();
    await getInsights();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first.data.decision.source).toBe('llm');
    expect(first.data.recommendedMerchantActions).toEqual(['Restock the best seller.']);

    addCompletedOrder('prod_2', 1);
    await getInsights();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('top products come from completed orders, not catalog order', async () => {
    store.updateSettings({ aiMode: 'demo' });
    const lastProduct = store.getProducts()[store.getProducts().length - 1];
    addCompletedOrder(lastProduct.id, 50);
    const res = await AnalystAgent.analyzeMerchantPerformance();
    expect(res.topPerformingProducts[0]).toBe(lastProduct.name);
  });

  it('totals always come from the store, not the model', async () => {
    stubGemini(answer);
    const res = await AnalystAgent.analyzeMerchantPerformance();
    expect(res.totalAiAttributedRevenue).toBe(store.getAnalytics().aiAttributedRevenue);
    expect(res.aiContributionPercentage).toBe(store.getAnalytics().aiRevenueContributionPercentage);
  });

  it('rejects a model answer that tries to supply totals', async () => {
    stubGemini({ ...answer, totalAiAttributedRevenue: 99999999 });
    const res = await AnalystAgent.analyzeMerchantPerformance();
    expect(res.decision.fallbackReason).toBe('invalid_output');
    expect(res.totalAiAttributedRevenue).toBe(store.getAnalytics().aiAttributedRevenue);
  });
});
