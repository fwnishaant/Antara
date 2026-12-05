import 'server-only';
import { z } from 'zod';
import { RecommendationAgent } from '@/lib/agents/recommendationAgent';
import { GrowthAgent } from '@/lib/agents/growthAgent';
import { RecoveryAgent } from '@/lib/agents/recoveryAgent';
import { AnalystAgent } from '@/lib/agents/analystAgent';
import { ProductsRepository } from '@/lib/db/products';
import { CommerceAnalyticsRepository } from '@/lib/db/analytics';
import { RazorpayService } from '@/lib/razorpay';
import { repo } from '@/server/repo';
import { BUNDLE_DISCOUNT_PCT } from '@/server/pricing';
import { metaOf, runDecision } from '@/server/ai/decision';
import { enumValues, shopperMessage, UNTRUSTED_INPUT_RULE } from '@/server/ai/prompt';
import type { DecisionMeta, DecisionSource } from '@/server/ai/types';
import { Product } from '@/types';

/** The categories the chat router can send a message to (each has a branch below). */
const ROUTABLE_CATEGORIES = [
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
type RoutableCategory = (typeof ROUTABLE_CATEGORIES)[number];

interface RouterAnswer {
  category: RoutableCategory;
  budgetRupees: number | null;
  productCategory: string | null;
}

const sourceLabel = (source: DecisionSource) => (source === 'llm' ? 'Gemini' : 'rules');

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

export interface ExecutionStep {
  title: string;
  detail: string;
  status: 'completed' | 'in_progress' | 'pending';
}

export interface OrchestrationResult {
  query: string;
  detectedCategory: BusinessIntentCategory;
  selectedAgentId: string;
  selectedAgentName: string;
  confidence: number;
  reasoning: string;
  executionSteps: ExecutionStep[];
  textResponse: string;
  /** How the message was routed: by Gemini, or by the keyword rules. */
  decision: DecisionMeta;
  dataPayload?: {
    products?: Product[];
    recoveryStrategy?: {
      cartValue: number;
      recoveryProbability: number;
      paymentUrl: string;
      incentiveOffer: string;
    };
    growthIntervention?: {
      actionTitle: string;
      expectedAdditionalRevenue: number;
      recommendedProducts: Product[];
    };
    analyticsInsights?: {
      totalAiAttributedRevenue: number;
      aiContributionPercentage: number;
      conversionChangeText: string;
      recommendedMerchantActions: string[];
    };
  };
}

/**
 * Time limit for one chat message, shared by the router and the agent it picks. Without it a hanging
 * Gemini could hold the shopper for each call's timeout and retry in turn (about 29 s); with it the
 * rules answer arrives within about 10 s.
 */
export const CHAT_DEADLINE_MS = 10_000;

export class AgentOrchestrator {
  public static async orchestrate(
    query: string,
    customerId = 'guest',
    contextCartItems: any[] = [],
    opts: { deadlineMs?: number } = {}
  ): Promise<OrchestrationResult> {
    const deadlineAt = Date.now() + (opts.deadlineMs ?? CHAT_DEADLINE_MS);
    const qLower = query.toLowerCase().trim();

    // Helper: Normalize Budget / Currency (e.g. 5k -> 5000, Rs 5000 -> 5000)
    const extractAmount = (text: string): number | null => {
      const matchK = text.match(/(\d+)\s*k\b/i);
      if (matchK) return parseInt(matchK[1], 10) * 1000;

      const matchNum = text.match(/(?:rs\.?|₹)?\s*(\d+[\d,]*)/i);
      if (matchNum) {
        const val = parseInt(matchNum[1].replace(/,/g, ''), 10);
        return isNaN(val) ? null : val;
      }
      return null;
    };

    // 1. KEYWORD PATTERN MATCHERS
    const recoveryKeywords = [
      'abandoned',
      'abandon',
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
      'growth opportunity',
      'increase retention',
    ];

    const crossSellKeywords = [
      'cross sell',
      'bundle',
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

    // DETERMINISTIC PRIORITY CATEGORY CLASSIFICATION
    const detectCategory = (): BusinessIntentCategory => {
      if (recoveryKeywords.some((kw) => qLower.includes(kw))) {
        return 'PAYMENT_RECOVERY';
      }
      if (compareKeywords.some((kw) => qLower.includes(kw))) {
        return 'PRICE_COMPARISON';
      }
      if (mostExpensiveKeywords.some((kw) => qLower.includes(kw))) {
        return 'MOST_EXPENSIVE_PRODUCT';
      }
      if (cheapestKeywords.some((kw) => qLower.includes(kw))) {
        return 'CHEAPEST_PRODUCT';
      }
      if (generalConversationKeywords.some((kw) => qLower === kw || qLower.includes(kw))) {
        return 'GENERAL_CONVERSATION';
      }
      if (analyticsKeywords.some((kw) => qLower.includes(kw))) {
        return 'MERCHANT_ANALYTICS';
      }
      if (crossSellKeywords.some((kw) => qLower.includes(kw))) {
        return 'CROSS_SELL';
      }
      if (growthKeywords.some((kw) => qLower.includes(kw))) {
        return 'CART_GROWTH';
      }
      if (searchKeywords.some((kw) => qLower.includes(kw))) {
        return 'PRODUCT_SEARCH';
      }
      if (budgetKeywords.some((kw) => qLower.includes(kw)) && extractAmount(qLower) !== null) {
        return 'BUDGET_FILTER';
      }
      if (qLower.length < 15 && (qLower.includes('something good') || qLower.includes('show me something'))) {
        return 'CLARIFICATION_REQUIRED';
      }
      return 'PRODUCT_RECOMMENDATION';
    };

    // Gemini classifies the message and pulls out its details; the keyword rules above are the fallback.
    // The router can only pick a category and two details, so injected text cannot reach prices or orders.
    const catalog = await repo.getProducts();
    const catalogCategories = Array.from(new Set(catalog.map((p) => p.category)));
    const { schema: routerSchema, jsonSchema: routerJsonSchema } = routerContract(catalogCategories);
    const routed = await runDecision<RouterAnswer>({
      task: 'chat_router',
      systemPrompt:
        'You are the ANTARA chat router for an Indian online store. Classify the message into one category: ' +
        'GENERAL_CONVERSATION (greetings, what can you do), CLARIFICATION_REQUIRED (too vague to act on), ' +
        'PRICE_COMPARISON, MOST_EXPENSIVE_PRODUCT, CHEAPEST_PRODUCT, PRODUCT_SEARCH (list/find specific items), ' +
        'BUDGET_FILTER (products under an amount), PAYMENT_RECOVERY (failed payment, abandoned checkout), ' +
        'MERCHANT_ANALYTICS (revenue, sales, conversion), CART_GROWTH (upsell, bundles, raising order value), ' +
        `PRODUCT_RECOMMENDATION (anything else about buying). ${UNTRUSTED_INPUT_RULE}`,
      prompt: [
        `Message: ${shopperMessage(query, 500)}`,
        // Example products per category, so "running shoes" maps to this store's Fitness, not a generic guess.
        `Catalog categories with examples: ${catalogCategories
          .map((c) => `${c} (${catalog.filter((p) => p.category === c).slice(0, 3).map((p) => p.name).join(', ')})`)
          .join('; ')}`,
      ].join('\n'),
      schema: routerSchema,
      jsonSchema: routerJsonSchema,
      timeoutMs: 6000,
      maxAttempts: 2,
      deadlineAt,
      fallback: () => {
        const keywordCategory = detectCategory();
        const routable = (ROUTABLE_CATEGORIES as readonly string[]).includes(keywordCategory)
          ? (keywordCategory as RoutableCategory)
          : 'PRODUCT_RECOMMENDATION';
        return { category: routable, budgetRupees: extractAmount(qLower), productCategory: null };
      },
    });
    const decision = metaOf(routed);
    // Widened on purpose: the branches below also accept legacy alias categories.
    const category = routed.data.category as BusinessIntentCategory;
    const routerBudget = routed.data.budgetRupees;
    const routerCategory = routed.data.productCategory ?? undefined;

    // ROUTING BRANCHES

    // BRANCH 1: GENERAL_CONVERSATION / GENERAL_HELP
    if (category === 'GENERAL_CONVERSATION' || category === 'GENERAL_HELP') {
      const steps: ExecutionStep[] = [
        { title: 'Intent Classification', detail: 'Identified as GENERAL_CONVERSATION', status: 'completed' },
        { title: 'Agent Selection', detail: 'Selected ANTARA Assistant', status: 'completed' },
        { title: 'Capability Guidance', detail: 'Loaded assistant commerce capabilities', status: 'completed' },
      ];

      return {
        query,
        detectedCategory: 'GENERAL_CONVERSATION',
        selectedAgentId: 'general-assistant',
        selectedAgentName: 'ANTARA Commerce Assistant',
        confidence: 0.98,
        reasoning: 'Customer provided a general conversation or guidance request. Answered conversationally without forcing product recommendations.',
        executionSteps: steps,
        textResponse: `I am ANTARA, your Autonomous AI Commerce Assistant. I can help you with:

• Finding the cheapest or most expensive products in the catalog
• Recommending items matching your budget or specific preferences
• Increasing cart value & Average Order Value (AOV)
• Recovering lost revenue from abandoned checkouts via Razorpay Payment Links
• Auditing merchant sales & conversion analytics

Tell me what you are shopping for, your approximate budget, or what you'd like to do!`,
        decision,
        dataPayload: {
          products: [],
        },
      };
    }

    // BRANCH 2: CLARIFICATION_REQUIRED
    if (category === 'CLARIFICATION_REQUIRED') {
      const steps: ExecutionStep[] = [
        { title: 'Intent Classification', detail: 'Identified as CLARIFICATION_REQUIRED', status: 'completed' },
        { title: 'Agent Selection', detail: 'Selected ANTARA Assistant', status: 'completed' },
      ];

      return {
        query,
        detectedCategory: 'CLARIFICATION_REQUIRED',
        selectedAgentId: 'general-assistant',
        selectedAgentName: 'ANTARA Commerce Assistant',
        confidence: 0.90,
        reasoning: 'Query was ambiguous. Solicit category or budget parameters from user.',
        executionSteps: steps,
        textResponse: 'I can help — what are you looking for? You can give me a product category (Electronics, Fitness, Fashion, Accessories, Home), a budget (e.g. under ₹5,000), or a specific goal (e.g. recover payment, increase AOV).',
        decision,
        dataPayload: {
          products: [],
        },
      };
    }

    // BRANCH 3: PRICE_COMPARISON
    if (category === 'PRICE_COMPARISON') {
      const steps: ExecutionStep[] = [
        { title: 'Intent Classification', detail: 'Identified as PRICE_COMPARISON', status: 'completed' },
        { title: 'Database Tool', detail: 'Executing compareProducts() database query', status: 'completed' },
      ];

      const allProducts = await ProductsRepository.getAllProducts();
      const prodA = allProducts.find((p) => qLower.includes('aeropulse') || p.id === 'prod_1') || allProducts[0];
      const prodB = allProducts.find((p) => qLower.includes('soundmotion') || p.id === 'prod_2') || allProducts[1];

      const cheaper = prodA.price < prodB.price ? prodA : prodB;
      const expensive = prodA.price >= prodB.price ? prodA : prodB;
      const diff = expensive.price - cheaper.price;

      steps.push({ title: 'Comparison Result', detail: `${cheaper.name} is ₹${diff.toLocaleString('en-IN')} cheaper than ${expensive.name}`, status: 'completed' });

      return {
        query,
        detectedCategory: 'PRICE_COMPARISON',
        selectedAgentId: 'recommendation-agent',
        selectedAgentName: 'Catalog Intelligence',
        confidence: 0.96,
        reasoning: `Queried database records for ${prodA.name} (₹${prodA.price.toLocaleString('en-IN')}) and ${prodB.name} (₹${prodB.price.toLocaleString('en-IN')}).`,
        executionSteps: steps,
        textResponse: `Comparing ${prodA.name} (₹${prodA.price.toLocaleString('en-IN')}) vs ${prodB.name} (₹${prodB.price.toLocaleString('en-IN')}):

${cheaper.name} is ₹${diff.toLocaleString('en-IN')} less expensive.`,
        decision,
        dataPayload: {
          products: [prodA, prodB],
        },
      };
    }

    // BRANCH 4: MOST_EXPENSIVE_PRODUCT
    if (category === 'MOST_EXPENSIVE_PRODUCT') {
      let categoryFilter: string | undefined = routerCategory;
      if (categoryFilter) {
        // chosen by the router
      } else if (qLower.includes('headphone') || qLower.includes('audio')) categoryFilter = 'Electronics';
      else if (qLower.includes('shoe') || qLower.includes('fitness')) categoryFilter = 'Fitness';
      else if (qLower.includes('chair') || qLower.includes('home')) categoryFilter = 'Home';

      const steps: ExecutionStep[] = [
        { title: 'Intent Classification', detail: 'Identified as MOST_EXPENSIVE_PRODUCT', status: 'completed' },
        { title: 'Database Tool', detail: `Executing getMostExpensiveProduct(${categoryFilter || ''})`, status: 'completed' },
        { title: 'Price Ranking', detail: 'Sorting database items by price descending', status: 'completed' },
      ];

      const mostExpensiveProduct = await ProductsRepository.getMostExpensiveProduct(categoryFilter);

      steps.push({ title: 'Result Selection', detail: `Selected highest-priced item (${mostExpensiveProduct.name} — ₹${mostExpensiveProduct.price.toLocaleString('en-IN')})`, status: 'completed' });

      return {
        query,
        detectedCategory: 'MOST_EXPENSIVE_PRODUCT',
        selectedAgentId: 'recommendation-agent',
        selectedAgentName: 'Catalog Intelligence',
        confidence: 0.98,
        reasoning: `Queried database and identified ${mostExpensiveProduct.name} at ₹${mostExpensiveProduct.price.toLocaleString('en-IN')} as the maximum-priced product.`,
        executionSteps: steps,
        textResponse: `The most expensive item currently available in the ANTARA catalog is:

${mostExpensiveProduct.name} — ₹${mostExpensiveProduct.price.toLocaleString('en-IN')}`,
        decision,
        dataPayload: {
          products: [mostExpensiveProduct],
        },
      };
    }

    // BRANCH 5: CHEAPEST_PRODUCT
    if (category === 'CHEAPEST_PRODUCT') {
      let categoryFilter: string | undefined = routerCategory;
      if (categoryFilter) {
        // chosen by the router
      } else if (qLower.includes('headphone') || qLower.includes('speaker') || qLower.includes('audio') || qLower.includes('electronics')) {
        categoryFilter = 'Electronics';
      } else if (qLower.includes('shoe') || qLower.includes('mat') || qLower.includes('fitness') || qLower.includes('run')) {
        categoryFilter = 'Fitness';
      } else if (qLower.includes('shirt') || qLower.includes('jacket') || qLower.includes('fashion') || qLower.includes('sunglasses')) {
        categoryFilter = 'Fashion';
      } else if (qLower.includes('chair') || qLower.includes('lamp') || qLower.includes('mug') || qLower.includes('home')) {
        categoryFilter = 'Home';
      }

      const steps: ExecutionStep[] = [
        { title: 'Intent Classification', detail: 'Identified as CHEAPEST_PRODUCT', status: 'completed' },
        { title: 'Database Tool', detail: `Executing getCheapestProduct(${categoryFilter || ''})`, status: 'completed' },
        { title: 'Price Ranking', detail: 'Sorting database items by price ascending', status: 'completed' },
      ];

      const cheapestProduct = await ProductsRepository.getCheapestProduct(categoryFilter);

      steps.push({ title: 'Result Selection', detail: `Selected lowest-priced item (${cheapestProduct.name} — ₹${cheapestProduct.price.toLocaleString('en-IN')})`, status: 'completed' });

      return {
        query,
        detectedCategory: 'CHEAPEST_PRODUCT',
        selectedAgentId: 'recommendation-agent',
        selectedAgentName: 'Catalog Intelligence',
        confidence: 0.97,
        reasoning: `Queried database and identified ${cheapestProduct.name} at ₹${cheapestProduct.price.toLocaleString('en-IN')} as the minimum-priced product.`,
        executionSteps: steps,
        textResponse: `The cheapest item currently available ${categoryFilter ? `in ${categoryFilter}` : 'in the catalog'} is:

${cheapestProduct.name} — ₹${cheapestProduct.price.toLocaleString('en-IN')}`,
        decision,
        dataPayload: {
          products: [cheapestProduct],
        },
      };
    }

    // BRANCH 6: PRODUCT_SEARCH
    if (category === 'PRODUCT_SEARCH') {
      let searchTerm = 'headphone';
      if (qLower.includes('speaker')) searchTerm = 'speaker';
      else if (qLower.includes('watch')) searchTerm = 'watch';
      else if (qLower.includes('shoe')) searchTerm = 'shoe';
      else if (qLower.includes('cable')) searchTerm = 'cable';
      else if (qLower.includes('lamp')) searchTerm = 'lamp';
      else if (qLower.includes('case')) searchTerm = 'case';

      const steps: ExecutionStep[] = [
        { title: 'Intent Classification', detail: 'Identified as PRODUCT_SEARCH', status: 'completed' },
        { title: 'Database Tool', detail: `Executing searchProducts("${searchTerm}")`, status: 'completed' },
      ];

      const results = await ProductsRepository.searchProducts({ query: searchTerm, limit: 5 });

      return {
        query,
        detectedCategory: 'PRODUCT_SEARCH',
        selectedAgentId: 'recommendation-agent',
        selectedAgentName: 'Catalog Intelligence',
        confidence: 0.96,
        reasoning: `Queried database for "${searchTerm}" and returned ${results.length} matching products.`,
        executionSteps: steps,
        textResponse: `Found ${results.length} matching item(s) in the ANTARA database catalog for "${searchTerm}":`,
        decision,
        dataPayload: {
          products: results,
        },
      };
    }

    // BRANCH 7: BUDGET_FILTER / BUDGET_SEARCH
    if (category === 'BUDGET_FILTER' || category === 'BUDGET_SEARCH') {
      const budgetLimit = routerBudget ?? extractAmount(qLower) ?? 5000;

      const steps: ExecutionStep[] = [
        { title: 'Intent Classification', detail: 'Identified as BUDGET_FILTER', status: 'completed' },
        {
          title: 'Database Tool',
          detail: `Executing getProductsByPriceRange(0, ${budgetLimit}${routerCategory ? `, ${routerCategory}` : ''})`,
          status: 'completed',
        },
        { title: 'Catalog Ranking', detail: 'Sorting items by relevance & user rating', status: 'completed' },
      ];

      const budgetMatches = await ProductsRepository.searchProducts({
        maxPrice: budgetLimit,
        category: routerCategory,
        sortBy: 'rating',
      });

      if (budgetMatches.length === 0) {
        return {
          query,
          detectedCategory: 'BUDGET_FILTER',
          selectedAgentId: 'recommendation-agent',
          selectedAgentName: 'Commerce Recommendation Agent',
          confidence: 0.91,
          reasoning: `No database items found under ₹${budgetLimit.toLocaleString('en-IN')}.`,
          executionSteps: steps,
          textResponse: `There are currently no products in the ANTARA catalog below ₹${budgetLimit.toLocaleString('en-IN')}. Try searching with a higher budget limit.`,
          decision,
          dataPayload: {
            products: [],
          },
        };
      }

      const results = budgetMatches.slice(0, 4);

      return {
        query,
        detectedCategory: 'BUDGET_FILTER',
        selectedAgentId: 'recommendation-agent',
        selectedAgentName: 'Commerce Recommendation Agent',
        confidence: 0.93,
        reasoning: `Found ${budgetMatches.length} database products within budget limit of ₹${budgetLimit.toLocaleString('en-IN')}.`,
        executionSteps: steps,
        textResponse: `I found ${budgetMatches.length} product${budgetMatches.length > 1 ? 's' : ''} in the database under ₹${budgetLimit.toLocaleString('en-IN')}:`,
        decision,
        dataPayload: {
          products: results,
        },
      };
    }

    // BRANCH 8: PAYMENT_RECOVERY / CART_ABANDONMENT
    if (category === 'PAYMENT_RECOVERY' || category === 'CART_ABANDONMENT') {
      const extractedAmount = routerBudget ?? extractAmount(qLower) ?? 2000;

      // A public chat must never create real Razorpay links for arbitrary amounts (same rule as /api/ai/recovery).
      if (RazorpayService.getMode() === 'live') {
        return {
          query,
          detectedCategory: 'PAYMENT_RECOVERY',
          selectedAgentId: 'recovery-agent',
          selectedAgentName: 'Revenue Recovery Agent',
          confidence: 0.9,
          reasoning: 'Recovery links are only created for real failed orders when live payments are on.',
          executionSteps: [
            { title: 'Intent Classification', detail: 'Identified as PAYMENT_RECOVERY', status: 'completed' },
            { title: 'Recovery Policy', detail: 'Live payments: links are created only for real failed orders', status: 'completed' },
          ],
          textResponse:
            'When a payment fails at checkout, the Revenue Recovery Agent automatically sends that shopper a Razorpay Payment Link for the exact order. No link is created from chat.',
          decision,
          dataPayload: {
            recoveryStrategy: { cartValue: extractedAmount, recoveryProbability: 0, paymentUrl: '', incentiveOffer: 'Applied per order' },
          },
        };
      }

      const recoveryOutput = await RecoveryAgent.analyzeRecoveryOpportunity(
        customerId,
        extractedAmount,
        'Abandoned payment / gateway timeout signal',
        { deadlineAt }
      );

      const steps: ExecutionStep[] = [
        { title: 'Intent Classification', detail: 'Identified as PAYMENT_RECOVERY', status: 'completed' },
        { title: 'Agent Selection', detail: `Selected Revenue Recovery Agent (${sourceLabel(recoveryOutput.decision.source)})`, status: 'completed' },
        { title: 'Cart Signal Analysis', detail: `Evaluating ₹${extractedAmount.toLocaleString('en-IN')} checkout dropoff signal`, status: 'completed' },
        { title: 'Razorpay Strategy', detail: `Prepared Payment Link: ${recoveryOutput.incentiveOffer}`, status: 'completed' },
      ];

      return {
        query,
        detectedCategory: 'PAYMENT_RECOVERY',
        selectedAgentId: 'recovery-agent',
        selectedAgentName: 'Revenue Recovery Agent',
        confidence: 0.95,
        reasoning: `Detected payment failure / checkout abandonment for ₹${extractedAmount.toLocaleString('en-IN')}. Invoked Revenue Recovery Agent to deploy instant Razorpay Payment Link workflow.`,
        executionSteps: steps,
        textResponse: `This looks like a high-intent abandoned checkout. The Revenue Recovery Agent recommends sending an instant Razorpay Payment Link with the 15-minute priority dispatch incentive.`,
        decision,
        dataPayload: {
          recoveryStrategy: {
            cartValue: extractedAmount,
            recoveryProbability: recoveryOutput.recoveryProbability,
            paymentUrl: recoveryOutput.paymentUrl,
            incentiveOffer: recoveryOutput.incentiveOffer,
          },
        },
      };
    }

    // BRANCH 9: MERCHANT_ANALYTICS / REVENUE_ANALYSIS
    if (category === 'MERCHANT_ANALYTICS' || category === 'REVENUE_ANALYSIS') {
      const insights = await AnalystAgent.analyzeMerchantPerformance({ deadlineAt });
      const steps: ExecutionStep[] = [
        { title: 'Intent Classification', detail: 'Identified as MERCHANT_ANALYTICS', status: 'completed' },
        { title: 'Agent Selection', detail: `Selected Autonomous Growth Analyst (${sourceLabel(insights.decision.source)})`, status: 'completed' },
        { title: 'Database Metric Audit', detail: 'Aggregating revenue logs & AI attribution metrics', status: 'completed' },
      ];

      return {
        query,
        detectedCategory: 'MERCHANT_ANALYTICS',
        selectedAgentId: 'analyst-agent',
        selectedAgentName: 'Autonomous Growth Analyst',
        confidence: 0.96,
        reasoning: 'Aggregated actual database sales metrics and AI revenue attribution contribution.',
        executionSteps: steps,
        textResponse: `${insights.dataDrivenExplanation} AI agents are credited with ₹${insights.totalAiAttributedRevenue.toLocaleString('en-IN')} (${insights.aiContributionPercentage}% of revenue).`,
        decision,
        dataPayload: {
          analyticsInsights: {
            totalAiAttributedRevenue: insights.totalAiAttributedRevenue,
            aiContributionPercentage: insights.aiContributionPercentage,
            conversionChangeText: insights.conversionChangeText,
            recommendedMerchantActions: insights.recommendedMerchantActions,
          },
        },
      };
    }

    // BRANCH 10: CART_GROWTH / UPSELL / CROSS_SELL
    if (category === 'CART_GROWTH' || category === 'UPSELL' || category === 'CROSS_SELL') {
      const growthOutput = await GrowthAgent.evaluateGrowthIntervention(customerId, contextCartItems, { deadlineAt });
      const companions = growthOutput.recommendedProducts;
      // Chat has no cart (the server does not trust client cart prices), so an empty answer says how to get one.
      const growthText =
        companions.length > 0
          ? `The Revenue Growth Agent suggests adding ${companions.map((p) => p.name).join(' and ')} at the ${BUNDLE_DISCOUNT_PCT}% bundle price: +₹${growthOutput.expectedAdditionalRevenue.toLocaleString('en-IN')} on this order.`
          : 'Add products to your cart and the Revenue Growth Agent will suggest matching in-stock items at the bundle price on the cart page.';
      const steps: ExecutionStep[] = [
        { title: 'Intent Classification', detail: 'Identified as CART_GROWTH', status: 'completed' },
        { title: 'Agent Selection', detail: `Selected Revenue Growth Agent (${sourceLabel(growthOutput.decision.source)})`, status: 'completed' },
        { title: 'Basket Lift Evaluation', detail: 'Calculating upsell probability & complementary bundle synergies', status: 'completed' },
      ];

      return {
        query,
        detectedCategory: 'CART_GROWTH',
        selectedAgentId: 'growth-agent',
        selectedAgentName: 'Revenue Growth Agent',
        confidence: 0.89,
        reasoning: 'Analyzed merchant AOV metrics and customer category affinities to suggest high-conversion dynamic bundles.',
        executionSteps: steps,
        textResponse: growthText,
        decision,
        dataPayload: {
          growthIntervention: {
            actionTitle: growthOutput.actionTitle,
            expectedAdditionalRevenue: growthOutput.expectedAdditionalRevenue,
            recommendedProducts: growthOutput.recommendedProducts,
          },
        },
      };
    }

    // BRANCH 11: DEFAULT PRODUCT_RECOMMENDATION
    const recOutput = await RecommendationAgent.getRecommendations(customerId, routerCategory, undefined, { deadlineAt });
    const steps: ExecutionStep[] = [
      { title: 'Intent Classification', detail: 'Identified as PRODUCT_RECOMMENDATION', status: 'completed' },
      { title: 'Agent Selection', detail: `Selected Commerce Recommendation Agent (${sourceLabel(recOutput.decision.source)})`, status: 'completed' },
      { title: 'Catalog Search & Ranking', detail: 'Filtering products matching query specifications', status: 'completed' },
    ];
    const recProducts = recOutput.recommendedProducts.map((r) => r.product);

    return {
      query,
      detectedCategory: 'PRODUCT_RECOMMENDATION',
      selectedAgentId: 'recommendation-agent',
      selectedAgentName: 'Commerce Recommendation Agent',
      confidence: 0.91,
      reasoning: `Found ${recProducts.length} high-relevance catalog choices matching query "${query}".`,
      executionSteps: steps,
      textResponse: `Based on your request ("${query}"), here are top recommended items selected by the Commerce Recommendation Agent:`,
      decision,
      dataPayload: {
        products: recProducts,
      },
    };
  }
}
