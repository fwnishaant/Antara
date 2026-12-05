import 'server-only';
import { z } from 'zod';
import { CommerceTools } from '@/lib/tools';
import { repo } from '@/server/repo';
import { metaOf, runDecision } from '@/server/ai/decision';
import { enumValues, shopperMessage, unique, UNTRUSTED_INPUT_RULE } from '@/server/ai/prompt';
import type { DecisionMeta } from '@/server/ai/types';
import type { Product } from '@/types';

export interface IntentAnalysisOutput {
  intent: string;
  confidence: number;
  budget: 'low' | 'medium' | 'high';
  preferences: string[];
  urgency: 'low' | 'medium' | 'high';
  targetCategory: string;
  summary: string;
  recommendedProductIds: string[];
}

export type IntentAnalysisResult = IntentAnalysisOutput & { decision: DecisionMeta };

const LEVELS = ['low', 'medium', 'high'] as const;

function intentContract(categories: string[], productIds: string[]) {
  const schema = z
    .object({
      intent: z.string().min(1).max(60),
      confidence: z.number().min(0).max(1),
      budget: z.enum(LEVELS),
      preferences: z.array(z.string().min(1).max(40)).max(5),
      urgency: z.enum(LEVELS),
      targetCategory: z.enum(enumValues(categories)),
      summary: z.string().min(1).max(300),
      recommendedProductIds: z.array(z.enum(enumValues(productIds))).max(3).refine(unique, 'duplicate product ids'),
    })
    .strict();

  const jsonSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      intent: { type: 'string', maxLength: 60, description: 'snake_case label, e.g. buying_running_gear' },
      confidence: { type: 'number', minimum: 0, maximum: 1 },
      budget: { type: 'string', enum: [...LEVELS] },
      preferences: { type: 'array', maxItems: 5, items: { type: 'string', maxLength: 40 } },
      urgency: { type: 'string', enum: [...LEVELS] },
      targetCategory: { type: 'string', enum: categories },
      summary: { type: 'string', maxLength: 300, description: 'one or two sentences, at most 300 characters' },
      recommendedProductIds: { type: 'array', maxItems: 3, items: { type: 'string', enum: productIds } },
    },
    required: ['intent', 'confidence', 'budget', 'preferences', 'urgency', 'targetCategory', 'summary', 'recommendedProductIds'],
  };
  return { schema, jsonSchema };
}

/** The original keyword rules, kept as the fallback answer. */
function intentByRules(queryStr: string, products: Product[]): IntentAnalysisOutput {
  const q = queryStr.toLowerCase();
  let budget: 'low' | 'medium' | 'high' = 'medium';
  let category = 'Electronics';
  let intent = 'browsing_general';
  let prefs = ['durable', 'value-for-money'];

  if (q.includes('shoe') || q.includes('run') || q.includes('fitness') || q.includes('mat')) {
    category = 'Fitness';
    intent = 'buying_fitness_gear';
    prefs = ['lightweight', 'daily-use', 'breathable'];
  } else if (q.includes('headphone') || q.includes('speaker') || q.includes('audio') || q.includes('anc')) {
    category = 'Electronics';
    intent = 'buying_audio_gear';
    prefs = ['wireless', 'noise-cancelling', 'long-battery'];
    budget = 'high';
  } else if (q.includes('laptop') || q.includes('backpack') || q.includes('jacket') || q.includes('shirt')) {
    category = 'Fashion';
    intent = 'buying_fashion_accessories';
    prefs = ['minimalist', 'premium-leather', 'water-resistant'];
  } else if (q.includes('chair') || q.includes('lamp') || q.includes('coffee') || q.includes('mug')) {
    category = 'Home';
    intent = 'buying_home_ergonomics';
    prefs = ['comfort', 'smart-lighting', 'aesthetic'];
  }

  const matchingProducts = products
    .filter((p) => p.category === category || p.name.toLowerCase().includes(q))
    .slice(0, 3)
    .map((p) => p.id);

  return {
    intent,
    confidence: 0.91,
    budget,
    preferences: prefs,
    urgency: q.includes('fast') || q.includes('urgent') ? 'high' : 'medium',
    targetCategory: category,
    summary: `Customer intent decoded as "${intent.replace('_', ' ')}". Target category: ${category}. Budget tier: ${budget}.`,
    recommendedProductIds: matchingProducts,
  };
}

export class IntentAgent {
  public static async analyzeIntent(
    customerId: string,
    searchQuery?: string,
    viewedProductIds: string[] = []
  ): Promise<IntentAnalysisResult> {
    const customer = await repo.getCustomerById(customerId);
    const queryStr = searchQuery || (viewedProductIds.length > 0 ? 'viewed products' : 'general browsing');
    const products = await repo.getProducts();
    const categories = Array.from(new Set(products.map((p) => p.category)));
    const viewed = viewedProductIds
      .map((id) => products.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => !!p)
      .map((p) => `${p.id} ${p.name} (${p.category}, ₹${p.price})`);
    const { schema, jsonSchema } = intentContract(categories, products.map((p) => p.id));

    const result = await runDecision({
      task: 'intent',
      systemPrompt:
        'You are the ANTARA Intent Intelligence Agent for an Indian online store. Decode what the shopper wants ' +
        'into structured intent: budget tier, urgency, the best matching catalog category, and up to 3 product ids ' +
        `from the catalog that fit. ${UNTRUSTED_INPUT_RULE}`,
      prompt: [
        `Shopper search or context: ${shopperMessage(queryStr, 300)}`,
        `Products viewed: ${viewed.length > 0 ? viewed.join('; ') : 'none'}`,
        `Catalog categories: ${categories.join(', ')}`,
        `Catalog (id name category price): ${products.map((p) => `${p.id} ${p.name} ${p.category} ₹${p.price}`).join('; ')}`,
      ].join('\n'),
      schema,
      jsonSchema,
      fallback: () => intentByRules(queryStr, products),
    });
    const { data } = result;
    const decision = metaOf(result);

    await CommerceTools.logAgentAction({
      agentId: 'intent-agent',
      agentName: 'Intent Intelligence Agent',
      customerId,
      customerName: customer?.name || 'Shopper',
      title: `Analyzed Search & Intent: "${queryStr.slice(0, 80)}"`,
      description: data.summary,
      reason: `Processed the search text and ${viewedProductIds.length} viewed catalog items`,
      confidence: Math.round(data.confidence * 100),
      actionType: 'personalized_nudge',
      expectedRevenue: 0,
      attributedRevenue: 0,
      status: 'executed',
      decision,
      metadata: {
        signals: [data.intent, `Budget: ${data.budget}`, `Category: ${data.targetCategory}`],
        preferences: data.preferences,
      },
    });

    return { ...data, decision };
  }
}
