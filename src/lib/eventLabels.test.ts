import { describe, expect, it } from 'vitest';
import { describeEvent } from './eventLabels';
import type { CommerceEvent } from '@/types';

const base: CommerceEvent = {
  id: 'evt_1',
  type: 'PRODUCT_VIEWED',
  timestamp: '2026-12-09T08:00:00.000Z',
  customerId: 'cust_1',
  sessionId: 'sess_12345678',
  metadata: {},
};

describe('describeEvent', () => {
  it('names a product view with the product name when present', () => {
    expect(describeEvent({ ...base, metadata: { productName: 'Headphones' } })).toEqual({
      label: 'Product viewed',
      detail: 'Headphones',
    });
  });

  it('shows the cart total for an add to cart', () => {
    const d = describeEvent({ ...base, type: 'PRODUCT_ADDED_TO_CART', metadata: { productId: 'prod_1', cartTotal: 4999 } });
    expect(d.label).toBe('Added to cart');
    expect(d.detail).toContain('4,999');
  });

  it('falls back to a readable label and the product id for unknown metadata', () => {
    const d = describeEvent({ ...base, type: 'AI_RECOVERY_SUCCESS', metadata: { productId: 'prod_9' } });
    expect(d.label).toBe('AI recovery success');
    expect(d.detail).toBe('prod_9');
  });

  it('gives an empty detail when there is nothing to show', () => {
    expect(describeEvent({ ...base, type: 'CHECKOUT_STARTED' }).detail).toBe('');
  });
});

describe('reconciled payments', () => {
  const ev = (metadata: Record<string, unknown>) =>
    ({ id: 'e', type: 'PAYMENT_CAPTURED', customerId: 'c', customerName: 'A', sessionId: 's', timestamp: '2026-12-10T00:00:00.000Z', metadata }) as CommerceEvent;

  it('says when a payment was repaired by reconciliation', () => {
    expect(describeEvent(ev({ amount: 1500, reconciled: true })).detail).toContain('repaired by reconciliation');
  });

  it('says nothing extra for a normal payment', () => {
    expect(describeEvent(ev({ amount: 1500 })).detail).not.toContain('reconciliation');
  });
});
