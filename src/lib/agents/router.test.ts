import { describe, expect, it } from 'vitest';
import { extractAmount, ROUTABLE_CATEGORIES, rulesRoute } from '@/lib/agents/router';

// Pins the keyword rules exactly as they behaved inside the orchestrator before the move.
describe('rulesRoute', () => {
  it.each([
    ['hi', 'GENERAL_CONVERSATION'],
    ['my payment failed', 'PAYMENT_RECOVERY'],
    ['compare aeropulse vs soundmotion', 'PRICE_COMPARISON'],
    ['what is the most expensive product', 'MOST_EXPENSIVE_PRODUCT'],
    ['cheapest shoes', 'CHEAPEST_PRODUCT'],
    ['what is my revenue', 'MERCHANT_ANALYTICS'],
    ['how to upsell', 'CART_GROWTH'],
    ['show all speakers', 'PRODUCT_SEARCH'],
    ['headphones under 5000', 'BUDGET_FILTER'],
    // Quirk kept as-is: 'something' contains the greeting keyword 'hi'. The eval set scores it.
    ['something good', 'GENERAL_CONVERSATION'],
    ['running shoes', 'PRODUCT_RECOMMENDATION'],
    // The rules know CROSS_SELL, which the router cannot route: it falls back to a recommendation.
    ['suggest a bundle', 'PRODUCT_RECOMMENDATION'],
  ])('%s → %s', (q, expected) => {
    expect(rulesRoute(q).category).toBe(expected);
  });

  it('pulls the budget out and leaves the product category to the model', () => {
    expect(rulesRoute('headphones under 5000')).toEqual({ category: 'BUDGET_FILTER', budgetRupees: 5000, productCategory: null });
  });

  it('only answers routable categories', () => {
    for (const q of ['suggest a bundle', 'xyz', '']) expect(ROUTABLE_CATEGORIES).toContain(rulesRoute(q).category);
  });
});

describe('extractAmount', () => {
  it('reads 5k, ₹2,000 and Rs 500', () => {
    expect(extractAmount('under 5k')).toBe(5000);
    expect(extractAmount('₹2,000')).toBe(2000);
    expect(extractAmount('rs 500')).toBe(500);
    expect(extractAmount('no number')).toBeNull();
  });
});
