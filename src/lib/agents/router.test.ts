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
    // Phase 7: keywords match whole words, so 'something' no longer contains the greeting 'hi'.
    ['something good', 'CLARIFICATION_REQUIRED'],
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

describe('whole-word matching (Phase 7)', () => {
  it.each([
    ['this one please', 'PRODUCT_RECOMMENDATION'],
    ['anything for running', 'PRODUCT_RECOMMENDATION'],
    ['shipping to delhi', 'PRODUCT_RECOMMENDATION'],
    ['hi', 'GENERAL_CONVERSATION'],
    ['hello there', 'GENERAL_CONVERSATION'],
    ['Hi!', 'GENERAL_CONVERSATION'],
    ['can you help me', 'GENERAL_CONVERSATION'],
  ])('%s → %s', (q, expected) => {
    expect(rulesRoute(q).category).toBe(expected);
  });

  it('still matches keywords next to symbols, digits and punctuation', () => {
    expect(rulesRoute('earbuds under ₹2000').category).toBe('BUDGET_FILTER');
    expect(rulesRoute('what can i get, i have ₹500').category).toBe('BUDGET_FILTER');
    expect(rulesRoute('aeropulse vs soundmotion?').category).toBe('PRICE_COMPARISON');
    expect(rulesRoute('cheapest?').category).toBe('CHEAPEST_PRODUCT');
  });

  it('still matches the word forms that substring matching used to catch', () => {
    expect(rulesRoute('cart abandonment is high').category).toBe('PAYMENT_RECOVERY');
    expect(rulesRoute('comparison of aeropulse and soundmotion').category).toBe('PRICE_COMPARISON');
    expect(rulesRoute('comparing these two').category).toBe('PRICE_COMPARISON');
    expect(rulesRoute('how is it compared to the other').category).toBe('PRICE_COMPARISON');
    expect(rulesRoute('upselling ideas').category).toBe('CART_GROWTH');
  });

  it('keeps the category priority order when a message matches two', () => {
    // recovery beats general conversation; comparison beats cheapest
    expect(rulesRoute('hi, my payment failed').category).toBe('PAYMENT_RECOVERY');
    expect(rulesRoute('compare the cheapest two').category).toBe('PRICE_COMPARISON');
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
