import type { CartLineInput } from '@/types';

/**
 * Browser cart persistence. The cart stores only product ids, quantities and the id of the
 * AI bundle a line came from; prices always come from the server.
 */
export type CartLine = CartLineInput;

export const CART_STORAGE_KEY = 'antara_cart';

const isPositiveInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1;

function toLine(entry: unknown): CartLine | null {
  if (!entry || typeof entry !== 'object') return null;
  const e = entry as Record<string, unknown>;

  // Legacy format: { product: { id, ...stale price }, quantity }
  const legacyProduct = e.product as Record<string, unknown> | undefined;
  const productId = typeof e.productId === 'string' ? e.productId : legacyProduct && typeof legacyProduct.id === 'string' ? legacyProduct.id : null;

  if (!productId || !isPositiveInt(e.quantity)) return null;
  const line: CartLine = { productId, quantity: e.quantity };
  if (typeof e.bundleActionId === 'string' && e.bundleActionId.length > 0) line.bundleActionId = e.bundleActionId;
  return line;
}

/** Parses stored cart JSON. Corrupt or unknown data yields an empty cart instead of an error. */
export function readCart(raw: string | null): CartLine[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const lines = parsed.map(toLine).filter((l): l is CartLine => l !== null);
  return addLines([], lines);
}

/**
 * Adds lines keeping one line per product (the server prices per product). When a product
 * is added as part of a newer AI bundle, that bundle's tag takes over the line.
 */
export function addLines(current: CartLine[], add: CartLine[]): CartLine[] {
  const result = current.map((l) => ({ ...l }));
  for (const line of add) {
    const match = result.find((l) => l.productId === line.productId);
    if (match) {
      match.quantity += line.quantity;
      if (line.bundleActionId) match.bundleActionId = line.bundleActionId;
    } else {
      result.push({ ...line });
    }
  }
  return result;
}

export function loadCart(): CartLine[] {
  try {
    return readCart(window.localStorage.getItem(CART_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function writeCart(lines: CartLine[]): void {
  try {
    if (lines.length === 0) window.localStorage.removeItem(CART_STORAGE_KEY);
    else window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(lines));
  } catch {
    // Storage unavailable (private mode / blocked): the cart just won't persist across reloads.
  }
}
