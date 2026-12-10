import 'server-only';
import { z } from 'zod';
import { runDecision } from '@/server/ai/decision';
import { enumValues, shopperMessage, UNTRUSTED_INPUT_RULE } from '@/server/ai/prompt';
import type { Decision } from '@/server/ai/types';
import type { Product } from '@/types';

/*
 * The chat router: Gemini picks one of the routable categories and two details, the keyword rules
 * are the fallback. Kept apart from the orchestrator so the eval set can score it on its own.
 */

/** The categories the chat router can send a message to (each has a branch below). */
export const ROUTABLE_CATEGORIES = [
  'GENERAL_CONVERSATION',
  'CLARIFICATION_REQUIRED',
  'PRICE_COMPARISON',
  'MOST_EXPENSIVE_PRODUCT',
  'CHEAPEST_PRODUCT',
  'PRODUCT_SEARCH',
  'BUDGET_FILTER',
  'PAYMENT_RECOVERY',
  'MERCHANT_ANALYTICS',
  'CART_GROWTH',
  'PRODUCT_RECOMMENDATION',
] as const;
export type RoutableCategory = (typeof ROUTABLE_CATEGORIES)[number];

export interface RouterAnswer {
  category: RoutableCategory;
  budgetRupees: number | null;
  productCategory: string | null;
}

function routerContract(catalogCategories: string[]) {
  const schema = z
    .object({
      category: z.enum(ROUTABLE_CATEGORIES),
      budgetRupees: z.number().int().min(1).max(10_000_000).nullable(),
      productCategory: z.enum(enumValues(catalogCategories)).nullable(),
    })
    .strict();
  const jsonSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      category: { type: 'string', enum: [...ROUTABLE_CATEGORIES] },
      budgetRupees: {
        type: ['integer', 'null'],
        minimum: 1,
        maximum: 10_000_000,
        description: 'budget or amount in rupees mentioned in the message (e.g. "3k" = 3000), else null',
      },
      productCategory: { type: ['string', 'null'], enum: [...catalogCategories, null], description: 'catalog category the message is about, else null' },
    },
    required: ['category', 'budgetRupees', 'productCategory'],
  };
  return { schema, jsonSchema };
}

export type BusinessIntentCategory =
  | 'PRODUCT_DISCOVERY'
  | 'PRODUCT_RECOMMENDATION'
  | 'PRODUCT_SEARCH'
  | 'PRICE_COMPARISON'
  | 'CHEAPEST_PRODUCT'
  | 'MOST_EXPENSIVE_PRODUCT'
  | 'BUDGET_FILTER'
  | 'BUDGET_SEARCH'
  | 'CART_GROWTH'
  | 'UPSELL'
  | 'CROSS_SELL'
  | 'PAYMENT_RECOVERY'
  | 'CART_ABANDONMENT'
  | 'MERCHANT_ANALYTICS'
  | 'REVENUE_ANALYSIS'
  | 'GENERAL_MERCHANT_QUERY'
  | 'GENERAL_HELP'
  | 'GENERAL_CONVERSATION'
  | 'CLARIFICATION_REQUIRED'
  | 'UNKNOWN';

// Helper: Normalize Budget / Currency (e.g. 5k -> 5000, Rs 5000 -> 5000)
export function extractAmount(text: string): number | null {
  const matchK = text.match(/(\d+)\s*k\b/i);
  if (matchK) return parseInt(matchK[1], 10) * 1000;

  const matchNum = text.match(/(?:rs\.?|₹)?\s*(\d+[\d,]*)/i);
  if (matchNum) {
    const val = parseInt(matchNum[1].replace(/,/g, ''), 10);
    return isNaN(val) ? null : val;
  }
  return null;
}

// 1. KEYWORD PATTERN MATCHERS
const recoveryKeywords = [
  'abandoned',
  'abandon',
  'abandonment',
  'cart abandoned',
  'checkout abandoned',
  'payment failed',
  'payment failure',
  'payment declined',
  'transaction failed',
  "didn't complete payment",
  "didn't pay",
  'recover customer',
  'recover payment',
  'recover revenue',
  'lost sale',
  'lost checkout',
  'failed checkout',
  'purchase failed',
  'checkout drop',
  'payment timeout',
  'bank failure',
];

const cheapestKeywords = [
  'cheapest',
  'least expensive',
  'lowest price',
  'lowest priced',
  'least money',
  'cheapest item',
  'cheapest product',
  'cheapest thing',
  'lowest cost',
  'which is cheapest',
];

const mostExpensiveKeywords = [
  'most expensive',
  'highest price',
  'highest priced',
  'costs the most',
  'highest cost',
  'most pricey',
  'expensive item',
  'expensive product',
  'expensive thing',
  'costs most',
  'highest price product',
  'most expensive product',
  'most expensive item',
  'buy most expensive',
  'which product costs',
  'priciest',
];

const compareKeywords = [
  'compare',
  'compared',
  'comparing',
  'comparison',
  'which is cheaper',
  'which costs less',
  'versus',
  ' vs ',
  'difference between',
];

const generalConversationKeywords = [
  'lost',
  "i'm lost",
  'im lost',
  'what should i do',
  'what can you do',
  'help me',
  'help',
  'hello',
  'hi',
  'hey',
  'who are you',
  'what is antara',
  'what can you help',
  "i don't know what to buy",
  'dont know what to buy',
  'what to buy',
  'can you help me',
];

const analyticsKeywords = [
  'my revenue',
  'total revenue',
  'what is my revenue',
  'analytics',
  'conversion rate',
  'performance this month',
  'merchant metrics',
  'how much revenue',
  'sales doing',
];

const growthKeywords = [
  'increase revenue',
  'increase sales',
  'increase aov',
  'average order value',
  'falling',
  'drop in sales',
  'upsell',
  'upselling',
  'growth opportunity',
  'increase retention',
];

const crossSellKeywords = [
  'cross sell',
  'bundle',
  'bundles',
  'what goes with',
  'accessories should i buy',
  'alongside',
  'complementary',
];

const budgetKeywords = ['under', 'below', 'budget', 'less than', 'around', 'have ₹', 'can i buy for'];

const searchKeywords = [
  'show all',
  'what headphones',
  'list all',
  'every ',
  'give me all',
  'available options',
  'show headphones',
  'got any',
  'show me all',
  'list every',
];

// WHOLE-WORD MATCHING
// A keyword matches only as whole words: 'hi' must not match inside 'something' or 'this'. A
// boundary applies only at a keyword edge that is a letter or digit, so 'have ₹' still matches
// 'have ₹500'. Patterns are built once per list.
const WORDISH = /[\p{L}\p{N}]/u;
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function keywordPattern(keyword: string): RegExp {
  const kw = keyword.trim();
  const start = WORDISH.test(kw[0]) ? '(?<![\\p{L}\\p{N}])' : '';
  const end = WORDISH.test(kw[kw.length - 1]) ? '(?![\\p{L}\\p{N}])' : '';
  return new RegExp(`${start}${escapeRegExp(kw)}${end}`, 'u');
}

const patternCache = new Map<readonly string[], RegExp[]>();
function matchesAny(text: string, keywords: readonly string[]): boolean {
  let patterns = patternCache.get(keywords);
  if (!patterns) {
    patterns = keywords.map(keywordPattern);
    patternCache.set(keywords, patterns);
  }
  return patterns.some((re) => re.test(text));
}

// DETERMINISTIC PRIORITY CATEGORY CLASSIFICATION
/** The keyword rules' category for a message (may be a legacy category the router cannot route). */
export function keywordCategory(query: string): BusinessIntentCategory {
  const qLower = query.toLowerCase().trim();
  if (matchesAny(qLower, recoveryKeywords)) {
    return 'PAYMENT_RECOVERY';
  }
  if (matchesAny(qLower, compareKeywords)) {
    return 'PRICE_COMPARISON';
  }
  if (matchesAny(qLower, mostExpensiveKeywords)) {
    return 'MOST_EXPENSIVE_PRODUCT';
  }
  if (matchesAny(qLower, cheapestKeywords)) {
    return 'CHEAPEST_PRODUCT';
  }
  if (matchesAny(qLower, generalConversationKeywords)) {
    return 'GENERAL_CONVERSATION';
  }
  if (matchesAny(qLower, analyticsKeywords)) {
    return 'MERCHANT_ANALYTICS';
  }
  if (matchesAny(qLower, crossSellKeywords)) {
    return 'CROSS_SELL';
  }
  if (matchesAny(qLower, growthKeywords)) {
    return 'CART_GROWTH';
  }
  if (matchesAny(qLower, searchKeywords)) {
    return 'PRODUCT_SEARCH';
  }
  if (matchesAny(qLower, budgetKeywords) && extractAmount(qLower) !== null) {
    return 'BUDGET_FILTER';
  }
  if (qLower.length < 15 && (qLower.includes('something good') || qLower.includes('show me something'))) {
    return 'CLARIFICATION_REQUIRED';
  }
  return 'PRODUCT_RECOMMENDATION';
}

/** The rules answer: the keyword category if the router can route it, else a recommendation. */
export function rulesRoute(query: string): RouterAnswer {
  const category = keywordCategory(query);
  const routable = (ROUTABLE_CATEGORIES as readonly string[]).includes(category)
    ? (category as RoutableCategory)
    : 'PRODUCT_RECOMMENDATION';
  return { category: routable, budgetRupees: extractAmount(query.toLowerCase().trim()), productCategory: null };
}

export const ROUTER_SYSTEM_PROMPT =
    'You are the ANTARA chat router for an Indian online store. Classify the message into one category: ' +
    'GENERAL_CONVERSATION (greetings, what can you do), CLARIFICATION_REQUIRED (too vague to act on), ' +
    'PRICE_COMPARISON, MOST_EXPENSIVE_PRODUCT, CHEAPEST_PRODUCT, PRODUCT_SEARCH (list/find specific items), ' +
    'BUDGET_FILTER (products under an amount), PAYMENT_RECOVERY (failed payment, abandoned checkout), ' +
    'MERCHANT_ANALYTICS (revenue, sales, conversion), CART_GROWTH (upsell, bundles, raising order value), ' +
    `PRODUCT_RECOMMENDATION (anything else about buying). ${UNTRUSTED_INPUT_RULE}`;

/**
 * Gemini classifies the message and pulls out its details; the keyword rules above are the fallback.
 * The router can only pick a category and two details, so injected text cannot reach prices or orders.
 */
export function routeMessage(query: string, catalog: Product[], deadlineAt: number): Promise<Decision<RouterAnswer>> {
  const catalogCategories = Array.from(new Set(catalog.map((p) => p.category)));
  const { schema, jsonSchema } = routerContract(catalogCategories);
  return runDecision<RouterAnswer>({
    task: 'chat_router',
    systemPrompt: ROUTER_SYSTEM_PROMPT,
    prompt: [
      `Message: ${shopperMessage(query, 500)}`,
      // Example products per category, so "running shoes" maps to this store's Fitness, not a generic guess.
      `Catalog categories with examples: ${catalogCategories
        .map((c) => `${c} (${catalog.filter((p) => p.category === c).slice(0, 3).map((p) => p.name).join(', ')})`)
        .join('; ')}`,
    ].join('\n'),
    schema,
    jsonSchema,
    timeoutMs: 6000,
    maxAttempts: 2,
    deadlineAt,
    fallback: () => rulesRoute(query),
  });
}
