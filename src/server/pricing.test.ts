import { describe, expect, it } from 'vitest';
import { BUNDLE_DISCOUNT_PCT, PricingError, buildBundle, priceCart, type PricingDeps } from '@/server/pricing';
import type { AgentAction, Product } from '@/types';

const product = (id: string, price: number, extra: Partial<Product> = {}): Product => ({
  id,
  name: id,
  description: '',
  price,
  category: 'Electronics',
  image: '',
  rating: 4,
  reviewsCount: 0,
  inventory: 5,
  tags: [],
  relatedProductIds: [],
  complementaryProductIds: [],
  ...extra,
});

const products: Record<string, Product> = {
  p1: product('p1', 1000, { complementaryProductIds: ['p2', 'p3'] }),
  p2: product('p2', 500),
  p3: product('p3', 333),
};

const bundleAction = (id: string, productIds: string[], primaryProductId: string): AgentAction => ({
  id,
  agentId: 'growth-agent',
  agentName: 'Growth',
  customerId: 'guest',
  customerName: 'Guest',
  timestamp: '',
  title: '',
  description: '',
  reason: '',
  confidence: 90,
  actionType: 'bundle_recommendation',
  expectedRevenue: 0,
  attributedRevenue: 0,
  status: 'executed',
  metadata: { productIds, primaryProductId },
});

const actions: Record<string, AgentAction> = {
  a1: bundleAction('a1', ['p1', 'p2', 'p3'], 'p1'),
  notBundle: { ...bundleAction('notBundle', ['p1', 'p2'], 'p1'), actionType: 'discount_offer' },
};

const deps: PricingDeps = {
  getProduct: (id) => products[id],
  getAction: (id) => actions[id],
};

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(PricingError);
    return (err as PricingError).code;
  }
  throw new Error('expected a PricingError');
};

describe('priceCart', () => {
  it('uses the 15% bundle discount constant', () => {
    expect(BUNDLE_DISCOUNT_PCT).toBe(15);
  });

  it('prices a plain cart at catalog price with no AI influence', () => {
    const cart = priceCart([{ productId: 'p1', quantity: 1 }], deps);
    expect(cart.total).toBe(1000);
    expect(cart.subtotal).toBe(1000);
    expect(cart.discount).toBe(0);
    expect(cart.aiInfluencedAmount).toBe(0);
    expect(cart.baseAmount).toBe(1000);
    expect(cart.aiActionId).toBeUndefined();
  });

  it('applies the bundle discount when the whole verified bundle is present', () => {
    const cart = priceCart(
      [
        { productId: 'p1', quantity: 1, bundleActionId: 'a1' },
        { productId: 'p2', quantity: 1, bundleActionId: 'a1' },
        { productId: 'p3', quantity: 1, bundleActionId: 'a1' },
      ],
      deps
    );
    expect(cart.lines.map((l) => l.unitPrice)).toEqual([850, 425, 283]);
    expect(cart.total).toBe(1558);
    expect(cart.subtotal).toBe(1833);
    expect(cart.discount).toBe(275);
    expect(cart.aiInfluencedAmount).toBe(708);
    expect(cart.baseAmount).toBe(850);
    expect(cart.aiActionId).toBe('a1');
    expect(cart.lines.map((l) => l.aiInfluenced)).toEqual([false, true, true]);
  });

  it('gives no discount or attribution to a product tagged into a bundle it is not part of', () => {
    const local: PricingDeps = {
      getProduct: (id) => (id === 'big' ? product('big', 100000, { inventory: 50 }) : products[id]),
      getAction: deps.getAction,
    };
    const cart = priceCart(
      [
        { productId: 'p1', quantity: 1, bundleActionId: 'a1' },
        { productId: 'p2', quantity: 1, bundleActionId: 'a1' },
        { productId: 'p3', quantity: 1, bundleActionId: 'a1' },
        { productId: 'big', quantity: 10, bundleActionId: 'a1' },
      ],
      local
    );
    const big = cart.lines.find((l) => l.product.id === 'big')!;
    expect(big.unitPrice).toBe(100000);
    expect(big.aiInfluenced).toBe(false);
    expect(big.bundleActionId).toBeUndefined();
    expect(cart.discount).toBe(275);
    expect(cart.aiInfluencedAmount).toBe(708);
    expect(cart.total).toBe(1558 + 1000000);
  });

  it('gives no discount or attribution for a partial bundle', () => {
    const cart = priceCart(
      [
        { productId: 'p1', quantity: 1, bundleActionId: 'a1' },
        { productId: 'p2', quantity: 1, bundleActionId: 'a1' },
      ],
      deps
    );
    expect(cart.total).toBe(1500);
    expect(cart.discount).toBe(0);
    expect(cart.aiInfluencedAmount).toBe(0);
    expect(cart.aiActionId).toBeUndefined();
  });

  it('ignores tags pointing at unknown or non-bundle actions', () => {
    for (const tag of ['zzz', 'notBundle']) {
      const cart = priceCart(
        [
          { productId: 'p1', quantity: 1, bundleActionId: tag },
          { productId: 'p2', quantity: 1, bundleActionId: tag },
        ],
        deps
      );
      expect(cart.total).toBe(1500);
      expect(cart.aiInfluencedAmount).toBe(0);
    }
  });

  it('multiplies by quantity', () => {
    const cart = priceCart([{ productId: 'p2', quantity: 3 }], deps);
    expect(cart.lines[0].lineTotal).toBe(1500);
    expect(cart.total).toBe(1500);
  });

  it('merges duplicate product lines', () => {
    const cart = priceCart(
      [
        { productId: 'p2', quantity: 2 },
        { productId: 'p2', quantity: 1 },
      ],
      deps
    );
    expect(cart.lines).toHaveLength(1);
    expect(cart.lines[0].quantity).toBe(3);
  });

  it('rejects invalid quantities', () => {
    expect(codeOf(() => priceCart([{ productId: 'p1', quantity: 0 }], deps))).toBe('INVALID_QUANTITY');
    expect(codeOf(() => priceCart([{ productId: 'p1', quantity: 11 }], deps))).toBe('INVALID_QUANTITY');
    expect(codeOf(() => priceCart([{ productId: 'p1', quantity: 2.5 }], deps))).toBe('INVALID_QUANTITY');
    expect(
      codeOf(() =>
        priceCart(
          [
            { productId: 'p1', quantity: 6 },
            { productId: 'p1', quantity: 5 },
          ],
          deps
        )
      )
    ).toBe('INVALID_QUANTITY');
  });

  it('rejects stock, unknown products and empty carts', () => {
    expect(codeOf(() => priceCart([{ productId: 'p1', quantity: 6 }], deps))).toBe('OUT_OF_STOCK');
    expect(codeOf(() => priceCart([{ productId: 'nope', quantity: 1 }], deps))).toBe('UNKNOWN_PRODUCT');
    expect(codeOf(() => priceCart([], deps))).toBe('EMPTY_CART');
  });

  it('maps to HTTP 400 with its code', () => {
    try {
      priceCart([], deps);
    } catch (err) {
      expect((err as PricingError).status).toBe(400);
    }
  });
});

describe('buildBundle', () => {
  const catalog: Product[] = [
    product('a', 1000, { category: 'Fitness', complementaryProductIds: ['b', 'c', 'd'] }),
    product('b', 100, { category: 'Fitness', inventory: 0 }),
    product('c', 200, { category: 'Accessories' }),
    product('d', 300, { category: 'Accessories' }),
    product('e', 400, { category: 'Home', rating: 4.9 }),
    product('f', 500, { category: 'Fitness', rating: 5 }),
    product('g', 600, { category: 'Fashion', rating: 4.8 }),
    product('h', 700, { category: 'Home', rating: 4.95, inventory: 0 }),
  ];
  const bdeps = {
    getProduct: (id: string) => catalog.find((p) => p.id === id),
    getProducts: () => catalog,
  };

  it('uses in-stock complementary products, max 2', () => {
    const { primary, companions } = buildBundle('a', bdeps);
    expect(primary.id).toBe('a');
    expect(companions.map((p) => p.id)).toEqual(['c', 'd']);
  });

  it('falls back to the top-rated in-stock products of other categories', () => {
    const { companions } = buildBundle('f', bdeps);
    expect(companions.map((p) => p.id)).toEqual(['e', 'g']);
  });

  it('throws UNKNOWN_PRODUCT for a missing primary', () => {
    expect(codeOf(() => buildBundle('zz', bdeps))).toBe('UNKNOWN_PRODUCT');
  });
});
