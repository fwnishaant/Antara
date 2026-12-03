import { describe, expect, it } from 'vitest';
import { addLines, readCart } from '@/lib/cart';

describe('readCart', () => {
  it('returns an empty cart for missing or corrupt storage', () => {
    expect(readCart(null)).toEqual([]);
    expect(readCart('')).toEqual([]);
    expect(readCart('{')).toEqual([]);
    expect(readCart('{"a":1}')).toEqual([]);
    expect(readCart('"text"')).toEqual([]);
  });

  it('reads the current line format', () => {
    expect(readCart('[{"productId":"prod_1","quantity":2,"bundleActionId":"act_1"}]')).toEqual([
      { productId: 'prod_1', quantity: 2, bundleActionId: 'act_1' },
    ]);
  });

  it('migrates the legacy {product, quantity} format and drops stale prices', () => {
    const legacy = JSON.stringify([{ product: { id: 'prod_1', price: 1 }, quantity: 2 }]);
    expect(readCart(legacy)).toEqual([{ productId: 'prod_1', quantity: 2 }]);
  });

  it('merges duplicate products from older carts', () => {
    const legacy = JSON.stringify([
      { product: { id: 'prod_1' }, quantity: 1 },
      { product: { id: 'prod_1' }, quantity: 1 },
    ]);
    expect(readCart(legacy)).toEqual([{ productId: 'prod_1', quantity: 2 }]);
  });

  it('drops malformed entries', () => {
    const raw = JSON.stringify([
      { productId: 'prod_1', quantity: 0 },
      { productId: 'prod_2', quantity: -1 },
      { productId: 'prod_3', quantity: 1.5 },
      { productId: 5, quantity: 1 },
      { quantity: 1 },
      null,
      'x',
      { productId: 'prod_4', quantity: 1, bundleActionId: 7 },
    ]);
    expect(readCart(raw)).toEqual([{ productId: 'prod_4', quantity: 1 }]);
  });
});

describe('addLines', () => {
  it('merges the same product with the same bundle tag', () => {
    const merged = addLines([{ productId: 'p1', quantity: 1, bundleActionId: 'a' }], [
      { productId: 'p1', quantity: 2, bundleActionId: 'a' },
    ]);
    expect(merged).toEqual([{ productId: 'p1', quantity: 3, bundleActionId: 'a' }]);
  });

  it('keeps one line per product; a newly added bundle tag takes over (server prices per product)', () => {
    const merged = addLines([{ productId: 'p1', quantity: 1 }], [{ productId: 'p1', quantity: 1, bundleActionId: 'a' }]);
    expect(merged).toEqual([{ productId: 'p1', quantity: 2, bundleActionId: 'a' }]);
  });

  it('keeps the existing bundle tag when an untagged unit is added', () => {
    const merged = addLines([{ productId: 'p1', quantity: 1, bundleActionId: 'a' }], [{ productId: 'p1', quantity: 1 }]);
    expect(merged).toEqual([{ productId: 'p1', quantity: 2, bundleActionId: 'a' }]);
  });

  it('does not mutate its inputs', () => {
    const current = [{ productId: 'p1', quantity: 1 }];
    addLines(current, [{ productId: 'p1', quantity: 1 }]);
    expect(current).toEqual([{ productId: 'p1', quantity: 1 }]);
  });
});
