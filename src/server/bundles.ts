import 'server-only';
import { repo } from '@/server/repo';
import { BUNDLE_DISCOUNT_PCT, buildBundle, priceCart } from '@/server/pricing';
import { loadPricingDeps } from '@/server/pricing-deps';
import type { Product } from '@/types';

export interface BundleOffer {
  actionId: string;
  primary: Product;
  companions: Product[];
  totalBefore: number;
  bundlePrice: number;
}

/**
 * The Growth Agent proposes a bundle for a product. The proposal is logged as an
 * AgentAction so checkout can later verify that a discounted bundle really came from it.
 */
export async function proposeBundle(input: { productId: string; sessionId: string; customerId?: string }): Promise<BundleOffer> {
  const { primary, companions } = buildBundle(input.productId, await loadPricingDeps());

  const productIds = [primary.id, ...companions.map((p) => p.id)];
  const growthAgent = (await repo.getAgents()).find((a) => a.id === 'growth-agent');
  const customer = input.customerId ? await repo.getCustomerById(input.customerId) : undefined;

  const action = await repo.logAction({
    agentId: 'growth-agent',
    agentName: growthAgent?.name ?? 'Revenue Growth Agent',
    customerId: input.customerId ?? 'guest',
    customerName: customer?.name ?? 'Storefront shopper',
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
    await loadPricingDeps([], [action])
  );

  return { actionId: action.id, primary, companions, totalBefore: quote.subtotal, bundlePrice: quote.total };
}
