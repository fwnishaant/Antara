import 'server-only';
import { z } from 'zod';
import { HttpError } from '@/server/http';
import type { AgentAction, CartLineInput, Product } from '@/types';

/** Discount applied to every line of a complete, server-verified AI bundle. */
export const BUNDLE_DISCOUNT_PCT = 15;
export const MAX_LINE_QTY = 10;
const MAX_BUNDLE_COMPANIONS = 2;

/**
 * Request schema for cart lines. Only ids and quantities are read; any price or amount
 * a client sends is dropped. Quantity rules are enforced by priceCart (PricingError codes).
 */
export const CartLinesSchema = z
  .array(
    z.object({
      productId: z.string().min(1).max(64),
      quantity: z.number(),
      bundleActionId: z.string().min(1).max(64).optional(),
    })
  )
  .min(1)
  .max(20);

export interface PricedLine {
  product: Product;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  bundleActionId?: string;
  aiInfluenced: boolean;
}

export interface PricedCart {
  lines: PricedLine[];
  /** Sum at catalog prices, before any discount. */
  subtotal: number;
  discount: number;
  /** What the customer pays, in whole rupees. */
  total: number;
  /** Part of `total` the customer would have bought anyway. */
  baseAmount: number;
  /** Part of `total` that exists because of an AI recommendation. */
  aiInfluencedAmount: number;
  aiActionId?: string;
}

export interface PricingDeps {
  getProduct(id: string): Product | undefined;
  getAction(id: string): AgentAction | undefined;
}

export type PricingErrorCode = 'EMPTY_CART' | 'UNKNOWN_PRODUCT' | 'INVALID_QUANTITY' | 'OUT_OF_STOCK';

/** A cart the server refuses to price. Always a client error (HTTP 400). */
export class PricingError extends HttpError {
  constructor(
    public readonly code: PricingErrorCode,
    message: string
  ) {
    super(400, code, message);
    this.name = 'PricingError';
  }
}

const isPositiveInt = (n: number) => Number.isInteger(n) && n >= 1;

function mergeLines(lines: CartLineInput[]): CartLineInput[] {
  const merged = new Map<string, CartLineInput>();
  for (const line of lines) {
    if (!isPositiveInt(line.quantity)) {
      throw new PricingError('INVALID_QUANTITY', `Quantity for ${line.productId} must be a whole number of at least 1`);
    }
    const existing = merged.get(line.productId);
    if (existing) {
      existing.quantity += line.quantity;
    } else {
      merged.set(line.productId, { ...line });
    }
  }
  return Array.from(merged.values());
}

/** A bundle counts only if the server logged it and every product in it is in the cart under its tag. */
function findValidBundles(lines: CartLineInput[], deps: PricingDeps): Map<string, AgentAction> {
  const valid = new Map<string, AgentAction>();
  const tags = new Set(lines.map((l) => l.bundleActionId).filter((t): t is string => !!t));

  for (const tag of Array.from(tags)) {
    const action = deps.getAction(tag);
    const productIds = action?.metadata.productIds;
    if (!action || action.actionType !== 'bundle_recommendation' || !productIds || productIds.length === 0) continue;

    const complete = productIds.every((id) => lines.some((l) => l.productId === id && l.bundleActionId === tag));
    if (complete) valid.set(tag, action);
  }
  return valid;
}

export function priceCart(lines: CartLineInput[], deps: PricingDeps): PricedCart {
  if (lines.length === 0) throw new PricingError('EMPTY_CART', 'Cart is empty');

  const merged = mergeLines(lines);
  const validBundles = findValidBundles(merged, deps);

  const priced: PricedLine[] = merged.map((line) => {
    if (line.quantity > MAX_LINE_QTY) {
      throw new PricingError('INVALID_QUANTITY', `At most ${MAX_LINE_QTY} of each product per order`);
    }
    const product = deps.getProduct(line.productId);
    if (!product) throw new PricingError('UNKNOWN_PRODUCT', `Unknown product ${line.productId}`);
    if (line.quantity > product.inventory) {
      throw new PricingError('OUT_OF_STOCK', `Only ${product.inventory} of ${product.name} left in stock`);
    }

    // A tag counts only on products the logged bundle actually contains.
    const tagged = line.bundleActionId ? validBundles.get(line.bundleActionId) : undefined;
    const bundle = tagged?.metadata.productIds?.includes(line.productId) ? tagged : undefined;
    const unitPrice = bundle ? Math.round((product.price * (100 - BUNDLE_DISCOUNT_PCT)) / 100) : product.price;

    return {
      product,
      quantity: line.quantity,
      unitPrice,
      lineTotal: unitPrice * line.quantity,
      bundleActionId: bundle ? line.bundleActionId : undefined,
      aiInfluenced: !!bundle && product.id !== bundle.metadata.primaryProductId,
    };
  });

  const subtotal = priced.reduce((sum, l) => sum + l.product.price * l.quantity, 0);
  const total = priced.reduce((sum, l) => sum + l.lineTotal, 0);
  const aiInfluencedAmount = priced.filter((l) => l.aiInfluenced).reduce((sum, l) => sum + l.lineTotal, 0);
  const firstBundle = priced.find((l) => l.bundleActionId)?.bundleActionId;

  return {
    lines: priced,
    subtotal,
    discount: subtotal - total,
    total,
    baseAmount: total - aiInfluencedAmount,
    aiInfluencedAmount,
    aiActionId: firstBundle,
  };
}

export function buildBundle(
  primaryId: string,
  deps: { getProduct(id: string): Product | undefined; getProducts(): Product[] }
): { primary: Product; companions: Product[] } {
  const primary = deps.getProduct(primaryId);
  if (!primary) throw new PricingError('UNKNOWN_PRODUCT', `Unknown product ${primaryId}`);

  const complementary = primary.complementaryProductIds
    .map((id) => deps.getProduct(id))
    .filter((p): p is Product => !!p && p.id !== primary.id && p.inventory > 0)
    .slice(0, MAX_BUNDLE_COMPANIONS);

  if (complementary.length > 0) return { primary, companions: complementary };

  const fallback = deps
    .getProducts()
    .filter((p) => p.id !== primary.id && p.category !== primary.category && p.inventory > 0)
    .sort((a, b) => b.rating - a.rating)
    .slice(0, MAX_BUNDLE_COMPANIONS);

  return { primary, companions: fallback };
}
