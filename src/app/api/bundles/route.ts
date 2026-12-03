import { z } from 'zod';
import { store } from '@/lib/db/store';
import { ok, parseJson, route } from '@/server/http';
import { BUNDLE_DISCOUNT_PCT, buildBundle, priceCart } from '@/server/pricing';

export const dynamic = 'force-dynamic';

const BundleRequestSchema = z
  .object({
    productId: z.string().min(1).max(64),
    sessionId: z.string().min(8).max(64),
    customerId: z.string().min(1).max(64).optional(),
  })
  .strict();

/**
 * The Growth Agent proposes a bundle for a product. The proposal is logged as an
 * AgentAction so checkout can later verify that a discounted bundle really came from it.
 */
export const POST = route(async (req: Request) => {
  const input = await parseJson(req, BundleRequestSchema);
  const { primary, companions } = buildBundle(input.productId, {
    getProduct: (id) => store.getProductById(id),
    getProducts: () => store.getProducts(),
  });

  const productIds = [primary.id, ...companions.map((p) => p.id)];
  const growthAgent = store.getAgents().find((a) => a.id === 'growth-agent');

  const action = store.logAction({
    agentId: 'growth-agent',
    agentName: growthAgent?.name ?? 'Revenue Growth Agent',
    customerId: input.customerId ?? 'guest',
    customerName: 'Storefront shopper',
    title: `Bundle offer for ${primary.name}`,
    description: `Suggested ${companions.map((p) => p.name).join(' + ')} with ${primary.name} at ${BUNDLE_DISCOUNT_PCT}% off.`,
    reason: 'Complementary products that are frequently bought together and in stock.',
    confidence: 88,
    actionType: 'bundle_recommendation',
    expectedRevenue: companions.reduce((sum, p) => sum + p.price, 0),
    attributedRevenue: 0,
    status: 'executed',
    metadata: { productIds, primaryProductId: primary.id, discountPct: BUNDLE_DISCOUNT_PCT, sessionId: input.sessionId },
  });

  const quote = priceCart(
    productIds.map((productId) => ({ productId, quantity: 1, bundleActionId: action.id })),
    { getProduct: (id) => store.getProductById(id), getAction: (id) => store.getActionById(id) }
  );

  return ok({
    actionId: action.id,
    primary,
    companions,
    totalBefore: quote.subtotal,
    bundlePrice: quote.total,
  });
});
