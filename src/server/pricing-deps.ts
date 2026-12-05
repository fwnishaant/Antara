import 'server-only';
import { repo } from '@/server/repo';
import type { PricingDeps } from '@/server/pricing';
import type { AgentAction, CartLineInput, Product } from '@/types';

/**
 * Loads what pricing needs (the catalog and the bundle actions the cart refers to) in one go,
 * so the pricing rules in pricing.ts stay pure and synchronous.
 */
export async function loadPricingDeps(
  lines: Pick<CartLineInput, 'bundleActionId'>[] = [],
  extraActions: AgentAction[] = []
): Promise<PricingDeps & { getProducts(): Product[] }> {
  const products = await repo.getProducts();
  const byId = new Map(products.map((p) => [p.id, p]));
  const actions = new Map(extraActions.map((a) => [a.id, a]));
  const tags = Array.from(new Set(lines.map((l) => l.bundleActionId).filter((t): t is string => !!t)));
  for (const tag of tags) {
    if (actions.has(tag)) continue;
    const action = await repo.getActionById(tag);
    if (action) actions.set(tag, action);
  }
  return {
    getProduct: (id) => byId.get(id),
    getProducts: () => products,
    getAction: (id) => actions.get(id),
  };
}
