import type { CommerceEvent, EventType } from '@/types';
import { formatINR } from '@/lib/utils';

const LABELS: Partial<Record<EventType, string>> = {
  PRODUCT_VIEWED: 'Product viewed',
  SEARCH_PERFORMED: 'Search',
  PRODUCT_ADDED_TO_CART: 'Added to cart',
  CHECKOUT_STARTED: 'Checkout started',
  PAYMENT_FAILED: 'Payment failed',
  PAYMENT_CAPTURED: 'Payment captured',
  ORDER_COMPLETED: 'Order completed',
};

/** One-line text for a customer event in the activity feed. */
export function describeEvent(e: CommerceEvent): { label: string; detail: string } {
  const label =
    LABELS[e.type] ??
    e.type
      .toLowerCase()
      .split('_')
      .map((w, i) => (w === 'ai' ? 'AI' : i === 0 ? w[0].toUpperCase() + w.slice(1) : w))
      .join(' ');
  const m = e.metadata ?? {};
  const money = [m.cartTotal, m.amount, m.total, m.price].find((v) => typeof v === 'number');
  const name = m.productName ?? m.query ?? m.productId;
  // Set by the reconciliation job when it recorded a payment whose webhook was lost.
  const repaired = m.reconciled === true ? 'repaired by reconciliation' : '';
  const detail = [typeof name === 'string' ? name : '', money !== undefined ? formatINR(money) : '', repaired]
    .filter(Boolean)
    .join(' · ');
  return { label, detail };
}
