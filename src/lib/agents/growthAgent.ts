import 'server-only';
import { z } from 'zod';
import { CommerceTools } from '@/lib/tools';
import { repo } from '@/server/repo';
import { metaOf, runDecision } from '@/server/ai/decision';
import { enumValues, unique } from '@/server/ai/prompt';
import { BUNDLE_DISCOUNT_PCT } from '@/server/pricing';
import type { DecisionMeta } from '@/server/ai/types';
import { CartItem, Product } from '@/types';

type GrowthAction = 'recommend_bundle' | 'offer_discount' | 'suggest_upsell' | 'nudge_checkout' | 'no_action';
/** What the model may choose. Discounts are never the model's call. */
const MODEL_ACTIONS = ['recommend_bundle', 'suggest_upsell', 'nudge_checkout', 'no_action'] as const;
const MAX_CANDIDATES = 10;

export interface GrowthAgentOutput {
  action: GrowthAction;
  purchaseProbability: number;
  upsellProbability: number;
  recommendedProducts: Product[];
  bundleDiscountPrice?: number;
  discountPercentage?: number;
  expectedAdditionalRevenue: number;
  reasoning: string;
  confidence: number;
  actionTitle: string;
}

export type GrowthAgentResult = GrowthAgentOutput & { decision: DecisionMeta };

/** Server formula: each companion at the bundle discount. The model never supplies this number. */
const bundledPrice = (p: Product) => Math.round((p.price * (100 - BUNDLE_DISCOUNT_PCT)) / 100);

/** Dashboard headline from the action and the server-computed amount; never model text, which could invent figures. */
function titleFor(action: GrowthAction, extra: number): string {
  const lift = `(+₹${extra.toLocaleString('en-IN')} AOV)`;
  if (action === 'recommend_bundle') return `Recommend Bundle ${lift}`;
  if (action === 'suggest_upsell') return `Suggest Upsell ${lift}`;
  if (action === 'nudge_checkout') return 'Nudge Checkout';
  return 'No Action';
}

/** In-stock products not already in the cart: complements of cart items first, then same category. */
function candidatesFor(cartItems: CartItem[], products: Product[]): Product[] {
  const inCart = new Set(cartItems.map((i) => i.product.id));
  const complements = new Set(cartItems.flatMap((i) => i.product.complementaryProductIds));
  const categories = new Set(cartItems.map((i) => i.product.category));
  const rank = (p: Product) => (complements.has(p.id) ? 0 : categories.has(p.category) ? 1 : 2);
  return products
    .filter((p) => p.inventory > 0 && !inCart.has(p.id) && rank(p) < 2)
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, MAX_CANDIDATES);
}

function growthContract(candidateIds: string[]) {
  const schema = z
    .object({
      action: z.enum(MODEL_ACTIONS),
      companionIds: z.array(z.enum(enumValues(candidateIds))).max(2).refine(unique, 'duplicate product ids'),
      reasoning: z.string().min(1).max(300),
      confidence: z.number().min(0).max(1),
    })
    .strict();

  const jsonSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      action: { type: 'string', enum: [...MODEL_ACTIONS] },
      companionIds: {
        type: 'array',
        maxItems: 2,
        items: { type: 'string', enum: candidateIds },
        description: 'products to suggest alongside the cart; empty unless action is recommend_bundle or suggest_upsell',
      },
      reasoning: { type: 'string', maxLength: 300, description: 'why, in one or two sentences' },
      confidence: { type: 'number', minimum: 0, maximum: 1 },
    },
    required: ['action', 'companionIds', 'reasoning', 'confidence'],
  };
  return { schema, jsonSchema };
}

export class GrowthAgent {
  public static async evaluateGrowthIntervention(
    customerId: string,
    cartItems: CartItem[],
    opts: { deadlineAt?: number } = {}
  ): Promise<GrowthAgentResult> {
    const customer = await repo.getCustomerById(customerId);
    const cartCalc = await CommerceTools.calculateCartValue(cartItems);
    const cartTotal = cartCalc.data.total;
    const probEval = await CommerceTools.calculateConversionProbability(customerId, cartTotal);
    const { baseProbability, upsellProbability } = probEval.data;

    // Every number in the output is computed here, from the products that were chosen.
    const build = (action: GrowthAction, companions: Product[], reasoning: string, confidence: number): GrowthAgentOutput => {
      const suggests = action === 'recommend_bundle' || action === 'suggest_upsell';
      const recommendedProducts = suggests ? companions : [];
      const expectedAdditionalRevenue = recommendedProducts.reduce((sum, p) => sum + bundledPrice(p), 0);
      return {
        action,
        purchaseProbability: baseProbability,
        upsellProbability,
        recommendedProducts,
        bundleDiscountPrice: suggests ? cartTotal + expectedAdditionalRevenue : undefined,
        expectedAdditionalRevenue,
        reasoning,
        confidence,
        actionTitle: cartItems.length === 0 ? 'Cart Empty' : titleFor(action, expectedAdditionalRevenue),
      };
    };

    const candidates = candidatesFor(cartItems, await repo.getProducts());
    const byId = new Map(candidates.map((p) => [p.id, p]));
    const { schema, jsonSchema } = growthContract(candidates.map((p) => p.id));

    const rules = (): GrowthAgentOutput => {
      if (cartItems.length === 0) return build('no_action', [], 'Cart is empty. No growth intervention required.', 0.95);
      const companions = candidates.slice(0, 2);
      if (companions.length === 0) return build('nudge_checkout', [], 'No in-stock companions for this cart.', 0.6);
      return build(
        'recommend_bundle',
        companions,
        `Purchase intent is ${Math.round(baseProbability * 100)}%. Complementary accessories make a natural bundle.`,
        0.87
      );
    };

    // No decision is needed for an empty cart, and none is possible without candidates (an empty enum is not a valid schema).
    const result =
      cartItems.length === 0 || candidates.length === 0
        ? null
        : await runDecision<GrowthAgentOutput>({
            task: 'growth',
            systemPrompt:
              'You are the ANTARA Revenue Growth Agent for an Indian online store. Decide whether to suggest a bundle, ' +
              'an upsell, a checkout nudge, or nothing, choosing companions only from the candidate list. You never ' +
              'set prices or discounts. Answer only with JSON that matches the response schema.',
            prompt: [
              `Cart (₹${cartTotal}): ${cartItems.map((i) => `${i.quantity} × ${i.product.name} (${i.product.category}, ₹${i.product.price})`).join('; ')}`,
              `Purchase probability: ${Math.round(baseProbability * 100)}%. Upsell probability: ${Math.round(upsellProbability * 100)}%.`,
              'Candidates (id | name | category | price):',
              ...candidates.map((p) => `${p.id} | ${p.name} | ${p.category} | ₹${p.price}`),
            ].join('\n'),
            schema: schema.transform((a) =>
              build(a.action, a.companionIds.map((id) => byId.get(id)!), a.reasoning, a.confidence)
            ),
            jsonSchema,
            fallback: rules,
            deadlineAt: opts.deadlineAt,
          });

    const data = result ? result.data : rules();
    const decision: DecisionMeta = result
      ? metaOf(result)
      : { source: 'rules', model: null, fallbackReason: null, aiLogId: '' };

    if (data.action !== 'no_action') {
      await CommerceTools.logAgentAction({
        agentId: 'growth-agent',
        agentName: 'Revenue Growth Agent',
        customerId,
        customerName: customer?.name || 'Shopper',
        title: data.actionTitle,
        description: data.reasoning,
        reason: `Purchase probability (${Math.round(data.purchaseProbability * 100)}%), Upsell probability (${Math.round(data.upsellProbability * 100)}%)`,
        confidence: Math.round(data.confidence * 100),
        actionType: 'bundle_recommendation',
        expectedRevenue: data.expectedAdditionalRevenue,
        attributedRevenue: 0,
        status: 'executed',
        decision,
        metadata: {
          productIds: data.recommendedProducts.map((p) => p.id),
          cartValue: cartTotal,
          signals: [`Probability: ${Math.round(data.purchaseProbability * 100)}%`, `Potential: +₹${data.expectedAdditionalRevenue}`],
        },
      });
    }

    return { ...data, decision };
  }
}
