import 'server-only';
import { z } from 'zod';
import { CommerceTools } from '@/lib/tools';
import { repo } from '@/server/repo';
import { metaOf, runDecision } from '@/server/ai/decision';
import { enumValues, unique } from '@/server/ai/prompt';
import type { DecisionMeta } from '@/server/ai/types';
import { Product } from '@/types';

type MatchTag = 'Best Overall' | 'Best Value' | 'Top Rated' | 'Perfect Complement';
const MATCH_TAGS: [MatchTag, ...MatchTag[]] = ['Best Overall', 'Best Value', 'Top Rated', 'Perfect Complement'];
const MAX_CANDIDATES = 20;

export interface RecommendationOutput {
  recommendedProducts: Array<{
    product: Product;
    reason: string;
    score: number;
    matchTag: MatchTag;
  }>;
  explanation: string;
  confidence: number;
}

export type RecommendationResult = RecommendationOutput & { decision: DecisionMeta };

/** In-stock products the model may choose from: complements first, then same category, then the rest. */
function candidatesFor(products: Product[], primary: Product | undefined, targetCategory: string | undefined): Product[] {
  const inStock = products.filter((p) => p.inventory > 0 && p.id !== primary?.id);
  const rank = (p: Product) => {
    if (primary?.complementaryProductIds.includes(p.id)) return 0;
    if (p.category === (primary?.category ?? targetCategory)) return 1;
    return 2;
  };
  return [...inStock].sort((a, b) => rank(a) - rank(b)).slice(0, MAX_CANDIDATES);
}

function recommendationContract(candidateIds: string[]) {
  const schema = z
    .object({
      picks: z
        .array(
          z
            .object({
              productId: z.enum(enumValues(candidateIds)),
              reason: z.string().min(1).max(200),
              matchTag: z.enum(MATCH_TAGS),
            })
            .strict()
        )
        .min(1)
        .max(3)
        .refine((picks) => unique(picks.map((p) => p.productId)), 'duplicate product ids'),
      explanation: z.string().min(1).max(300),
      confidence: z.number().min(0).max(1),
    })
    .strict();

  const jsonSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      picks: {
        type: 'array',
        minItems: 1,
        maxItems: 3,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            productId: { type: 'string', enum: candidateIds },
            reason: { type: 'string', maxLength: 200, description: 'why this product fits, at most 200 characters' },
            matchTag: { type: 'string', enum: [...MATCH_TAGS] },
          },
          required: ['productId', 'reason', 'matchTag'],
        },
      },
      explanation: { type: 'string', maxLength: 300 },
      confidence: { type: 'number', minimum: 0, maximum: 1 },
    },
    required: ['picks', 'explanation', 'confidence'],
  };
  return { schema, jsonSchema };
}

/** The original rules, kept as the fallback answer. */
function recommendByRules(allProducts: Product[], primaryProduct: Product | undefined, targetCategory: string | undefined): RecommendationOutput {
  let selected: Product[];

  if (primaryProduct) {
    const comps = allProducts.filter((p) => primaryProduct.complementaryProductIds.includes(p.id));
    const rels = allProducts.filter((p) => p.category === primaryProduct.category && p.id !== primaryProduct.id);
    selected = [...comps, ...rels].slice(0, 3);
  } else if (targetCategory) {
    selected = allProducts.filter((p) => p.category === targetCategory).slice(0, 3);
  } else {
    selected = allProducts.slice(0, 3);
  }

  const items = selected.map((prod, idx) => {
    let matchTag: MatchTag = 'Best Overall';
    let reason = `Top-rated choice matching your browsing profile in ${prod.category}.`;

    if (idx === 1) {
      matchTag = 'Best Value';
      reason = `Priced at ${prod.price.toLocaleString('en-IN')}, offering maximum utility per rupee.`;
    } else if (idx === 2 || primaryProduct?.complementaryProductIds.includes(prod.id)) {
      matchTag = 'Perfect Complement';
      reason = `Pairs seamlessly with your selected gear for an elevated experience.`;
    } else if (prod.rating >= 4.8) {
      matchTag = 'Top Rated';
      reason = `Rated ${prod.rating}/5.0 by over ${prod.reviewsCount} verified buyers.`;
    }

    return { product: prod, reason, score: 0.94 - idx * 0.05, matchTag };
  });

  return {
    recommendedProducts: items,
    explanation: `Selected ${items.length} tailored catalog choices based on customer intent and inventory popularity.`,
    confidence: 0.89,
  };
}

export class RecommendationAgent {
  public static async getRecommendations(
    customerId: string,
    targetCategory?: string,
    currentProductId?: string,
    opts: { deadlineAt?: number } = {}
  ): Promise<RecommendationResult> {
    const customer = await repo.getCustomerById(customerId);
    const primaryProduct = currentProductId ? await repo.getProductById(currentProductId) : undefined;
    const products = await repo.getProducts();
    const candidates = candidatesFor(products, primaryProduct, targetCategory);
    const byId = new Map(candidates.map((p) => [p.id, p]));
    const { schema, jsonSchema } = recommendationContract(candidates.map((p) => p.id));
    const fallback = () => recommendByRules(products, primaryProduct, targetCategory);

    // Nothing in stock to choose from: no model call (an empty enum is not a valid schema), so no log entry either.
    const result: { data: RecommendationOutput } & DecisionMeta =
      candidates.length === 0
        ? { data: fallback(), source: 'rules', model: null, fallbackReason: null, aiLogId: '' }
        : await runDecision<RecommendationOutput>({
      task: 'recommendation',
      systemPrompt:
        'You are the ANTARA Commerce Recommendation Agent for an Indian online store. Choose 1 to 3 products from the ' +
        'candidate list only, and explain each choice in one plain sentence a shopper would find useful. ' +
        'Answer only with JSON that matches the response schema.',
      prompt: [
        `Shopper: ${customer ? `${customer.name} (intent score ${customer.intentScore})` : 'anonymous'}`,
        `Wanted category: ${targetCategory ?? 'any'}`,
        `Currently viewing: ${primaryProduct ? `${primaryProduct.name} (${primaryProduct.category}, ₹${primaryProduct.price})` : 'nothing'}`,
        'Candidates (id | name | category | price | rating | tags):',
        ...candidates.map((p) => `${p.id} | ${p.name} | ${p.category} | ₹${p.price} | ${p.rating} | ${p.tags.join(', ')}`),
      ].join('\n'),
      schema: schema.transform((answer) => ({
        // Ids are mapped to catalog products here; prices always come from the catalog.
        recommendedProducts: answer.picks.map((pick, idx) => ({
          product: byId.get(pick.productId)!,
          reason: pick.reason,
          score: Math.round((0.94 - idx * 0.05) * 100) / 100,
          matchTag: pick.matchTag,
        })),
        explanation: answer.explanation,
        confidence: answer.confidence,
      })),
      jsonSchema,
      fallback,
      deadlineAt: opts.deadlineAt,
    });
    const { data } = result;
    const decision = metaOf(result);

    await CommerceTools.logAgentAction({
      agentId: 'recommendation-agent',
      agentName: 'Commerce Recommendation Agent',
      customerId,
      customerName: customer?.name || 'Shopper',
      title: `Generated Recommendations for ${primaryProduct ? primaryProduct.name : targetCategory || 'Catalog'}`,
      description: data.explanation,
      reason: 'Evaluated catalog relevance, price and complementary products',
      confidence: Math.round(data.confidence * 100),
      actionType: 'cross_sell',
      expectedRevenue: data.recommendedProducts.reduce((sum, item) => sum + item.product.price, 0),
      attributedRevenue: 0,
      status: 'executed',
      decision,
      metadata: {
        productIds: data.recommendedProducts.map((r) => r.product.id),
      },
    });

    return { ...data, decision };
  }
}
