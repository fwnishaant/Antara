import 'server-only';
import { z } from 'zod';
import { repo } from '@/server/repo';
import { metaOf, runDecision } from '@/server/ai/decision';
import { getAiStatus } from '@/server/ai/mode';
import type { DecisionMeta } from '@/server/ai/types';

export interface AnalystInsightOutput {
  conversionChangeText: string;
  topPerformingProducts: string[];
  topPerformingOffers: string[];
  totalAiAttributedRevenue: number;
  aiContributionPercentage: number;
  highestIntentSegments: string[];
  recommendedMerchantActions: string[];
  dataDrivenExplanation: string;
  confidence: number;
}

export type AnalystInsightResult = AnalystInsightOutput & { decision: DecisionMeta };

const CACHE_MS = 5 * 60_000;
const cache = globalThis as unknown as {
  __antaraAnalyst?: { key: string; at: number; value: AnalystInsightResult };
  /** The insight being computed right now, shared by callers that arrive meanwhile (one Gemini call). */
  __antaraAnalystPending?: { key: string; promise: Promise<AnalystInsightResult> };
};

export function resetAnalystCache(): void {
  cache.__antaraAnalyst = undefined;
  cache.__antaraAnalystPending = undefined;
}

type Facts = Awaited<ReturnType<typeof computeFacts>>;

/** Only the wording is the model's: every number and ranking below is computed from the store. */
const analystSchema = z
  .object({
    recommendedMerchantActions: z.array(z.string().min(1).max(160)).min(1).max(3),
    dataDrivenExplanation: z.string().min(1).max(500),
    conversionChangeText: z.string().min(1).max(160),
    confidence: z.number().min(0).max(1),
  })
  .strict();

const analystJsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    recommendedMerchantActions: {
      type: 'array',
      minItems: 1,
      maxItems: 3,
      items: { type: 'string', maxLength: 160 },
      description: 'concrete next steps for the merchant, grounded in the numbers given',
    },
    dataDrivenExplanation: { type: 'string', maxLength: 500, description: 'what the numbers say, citing them' },
    conversionChangeText: { type: 'string', maxLength: 160 },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: ['recommendedMerchantActions', 'dataDrivenExplanation', 'conversionChangeText', 'confidence'],
};

async function computeFacts() {
  const analytics = await repo.getAnalytics();
  const paid = (await repo.getOrders()).filter((o) => o.status === 'completed' || o.status === 'recovered');

  const units = new Map<string, { name: string; units: number }>();
  for (const order of paid) {
    for (const item of order.items) {
      const entry = units.get(item.product.id) ?? { name: item.product.name, units: 0 };
      entry.units += item.quantity;
      units.set(item.product.id, entry);
    }
  }
  const topProducts = Array.from(units.values())
    .sort((a, b) => b.units - a.units)
    .slice(0, 3);

  const topOffers = (await repo.getActions())
    .filter((a) => a.attributedRevenue > 0)
    .sort((a, b) => b.attributedRevenue - a.attributedRevenue)
    .slice(0, 3);

  const segments = (await repo.getSegments())
    .slice()
    .sort((a, b) => b.totalRevenue - a.totalRevenue)
    .slice(0, 2)
    .map((s) => s.name);

  return { analytics, paidOrders: paid.length, topProducts, topOffers, segments };
}

export class AnalystAgent {
  /** Cached for 5 minutes, or until orders, revenue or the AI switch change. */
  public static async analyzeMerchantPerformance(opts: { deadlineAt?: number } = {}): Promise<AnalystInsightResult> {
    const facts = await computeFacts();
    const { analytics } = facts;
    const key = `${(await repo.getOrders()).length}:${analytics.totalRevenue}:${(await getAiStatus()).live}`;
    const hit = cache.__antaraAnalyst;
    if (hit && hit.key === key && Date.now() - hit.at < CACHE_MS) return hit.value;

    const pending = cache.__antaraAnalystPending;
    if (pending && pending.key === key) return pending.promise;
    const promise = AnalystAgent.compute(facts, key, opts);
    cache.__antaraAnalystPending = { key, promise };
    try {
      return await promise;
    } finally {
      if (cache.__antaraAnalystPending?.promise === promise) cache.__antaraAnalystPending = undefined;
    }
  }

  private static async compute(facts: Facts, key: string, opts: { deadlineAt?: number }): Promise<AnalystInsightResult> {
    const { analytics } = facts;
    const computed = {
      topPerformingProducts: facts.topProducts.map((p) => p.name),
      topPerformingOffers: facts.topOffers.map((a) => a.title),
      totalAiAttributedRevenue: analytics.aiAttributedRevenue,
      aiContributionPercentage: analytics.aiRevenueContributionPercentage,
      highestIntentSegments: facts.segments,
    };

    const result = await runDecision({
      task: 'analyst',
      systemPrompt:
        'You are the ANTARA Growth Analyst for an Indian online store. Explain the store metrics below to the ' +
        'merchant and suggest up to 3 concrete next steps. Use only the numbers given; do not invent figures. ' +
        'Answer only with JSON that matches the response schema.',
      prompt: [
        `Total revenue: ₹${analytics.totalRevenue} across ${analytics.totalOrders} orders (${facts.paidOrders} paid).`,
        `Average order value: ₹${analytics.averageOrderValue}. Conversion rate: ${analytics.conversionRate}%.`,
        `AI-attributed revenue: ₹${analytics.aiAttributedRevenue} (${analytics.aiRevenueContributionPercentage}% of revenue).`,
        `Recovered revenue from failed payments: ₹${analytics.recoveredRevenue}.`,
        `Top products by units sold: ${facts.topProducts.map((p) => `${p.name} (${p.units})`).join(', ') || 'none yet'}.`,
        `Top AI actions by attributed revenue: ${facts.topOffers.map((a) => `${a.title} (₹${a.attributedRevenue})`).join(', ') || 'none yet'}.`,
        `Highest-revenue customer segments: ${facts.segments.join(', ') || 'none'}.`,
      ].join('\n'),
      schema: analystSchema,
      jsonSchema: analystJsonSchema,
      fallback: () => ({
        conversionChangeText: `Current checkout conversion rate is ${analytics.conversionRate}% across ${analytics.totalOrders} total orders.`,
        recommendedMerchantActions: [
          facts.topProducts[0] ? `Keep ${facts.topProducts[0].name} in stock: it is the best seller.` : 'Drive first sales with a launch bundle.',
          'Keep payment-link recovery on for failed checkouts.',
        ],
        dataDrivenExplanation: `${analytics.aiRevenueContributionPercentage}% of revenue (₹${analytics.aiAttributedRevenue.toLocaleString('en-IN')}) came from AI-influenced orders, and ₹${analytics.recoveredRevenue.toLocaleString('en-IN')} was recovered from failed payments.`,
        confidence: 0.9,
      }),
      deadlineAt: opts.deadlineAt,
    });

    const value: AnalystInsightResult = { ...result.data, ...computed, decision: metaOf(result) };
    // A rules answer caused by a passing problem (timeout, outage, busy minute) is not kept for 5 minutes.
    const transient = ['timeout', 'http_error', 'network_error', 'budget_exceeded'].includes(result.fallbackReason ?? '');
    if (!transient) cache.__antaraAnalyst = { key, at: Date.now(), value };
    return value;
  }
}
