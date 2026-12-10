import type {
  AgentAction,
  AgentInfo,
  AiCallLog,
  AnalyticsSummary,
  Campaign,
  CommerceEvent,
  Customer,
  CustomerSegment,
  EventType,
  ExperimentTotals,
  GrowthOpportunity,
  Order,
  PaymentTransaction,
  Product,
  SystemSettings,
} from '@/types';

export type NewOrder = Omit<Order, 'id' | 'orderNumber' | 'createdAt'>;

/** How long data is kept (see purgeOldData). Orders and payments are never purged. */
export const RETENTION = { simulatedDays: 7, eventDays: 90, webhookIdDays: 30, rateLimitDays: 1 } as const;

/** Events kept forever: they are money, attribution or experiment evidence. */
export const KEPT_EVENT_TYPES: EventType[] = [
  'CHECKOUT_STARTED',
  'PAYMENT_CREATED',
  'PAYMENT_FAILED',
  'PAYMENT_CAPTURED',
  'ORDER_COMPLETED',
  'AI_RECOVERY_TRIGGERED',
  'AI_RECOVERY_SUCCESS',
  'EXPERIMENT_EXPOSED',
];

/** Rows removed by one purgeOldData run. */
export interface PurgeCounts {
  simulatedEvents: number;
  oldEvents: number;
  webhookIds: number;
  rateLimitWindows: number;
}
export type NewEvent = Omit<CommerceEvent, 'id' | 'timestamp'>;
export type NewAction = Omit<AgentAction, 'id' | 'timestamp'>;
export type NewPayment = Omit<PaymentTransaction, 'id' | 'createdAt'>;

/** Most lists are capped so a busy demo never returns an unbounded payload. */
export const LIST_LIMIT = 200;
export const AI_LOG_LIMIT = 500;

/**
 * Everything one payment outcome changes, applied as ONE unit of work: either all of it
 * happens or none of it does (a Postgres transaction in SupabaseRepo).
 */
export interface PaymentTransition {
  orderId: string;
  /** Applied only if the order's current status is one of these (compare-and-set). */
  fromStatuses: Order['status'][];
  orderPatch: Partial<Order>;
  payment: NewPayment;
  /** Subtracted from product inventory, never below 0. */
  inventory: { productId: string; quantity: number }[];
  events: NewEvent[];
  /** ordersCount +1, lifetimeValue +amount, aiAttributedRevenue +aiAmount, averageOrderValue recomputed, failure flags cleared, lastActive = now. */
  customerCredit?: { customerId: string; amount: number; aiAmount: number };
  /** customer.hasFailedPayment = true, failedPaymentAmount = amount. */
  customerFailure?: { customerId: string; amount: number };
  /** ADDS amount to the action's and its agent's attributedRevenue and sets the action 'accepted'. */
  actionCredit?: { actionId: string; amount: number };
  /** If given, recorded in the same unit of work; an already-recorded id makes the whole call a no-op. */
  webhookEventId?: string;
}

export interface TransitionResult {
  applied: boolean;
  duplicate: boolean;
  order: Order;
}

export interface TokenResult {
  ok: boolean;
  retryAfterSeconds: number;
}

export interface Repo {
  readonly kind: 'memory' | 'supabase';

  getProducts(): Promise<Product[]>;
  getProductById(id: string): Promise<Product | undefined>;
  addProduct(p: Product): Promise<void>;
  updateProduct(id: string, updates: Partial<Product>): Promise<void>;
  deleteProduct(id: string): Promise<void>;

  getCustomers(): Promise<Customer[]>;
  getCustomerById(id: string): Promise<Customer | undefined>;
  findCustomerByEmail(email: string): Promise<Customer | undefined>;
  addCustomer(c: Omit<Customer, 'id'>): Promise<Customer>;
  updateCustomer(id: string, updates: Partial<Customer>): Promise<void>;

  /** Newest first, at most LIST_LIMIT, without EXPERIMENT_EXPOSED bookkeeping events. */
  getEvents(): Promise<CommerceEvent[]>;
  recordEvent(e: NewEvent): Promise<CommerceEvent>;
  /** Many events in one write (synthetic experiment traffic). */
  recordEvents(events: NewEvent[]): Promise<void>;
  /** Events with seq > cursor, oldest first, each with its seq; at most `limit`. All types included. */
  getEventsAfter(cursor: number, limit: number): Promise<CommerceEvent[]>;
  /** The highest event seq so far (0 when there are none): where a fresh live stream starts. */
  latestEventSeq(): Promise<number>;
  /**
   * Per arm for one experiment: distinct EXPERIMENT_EXPOSED sessions, and ORDER_COMPLETED conversions
   * (distinct sessions, count, sum and sum of squares of metadata.total). Events with
   * metadata.simulated = true count only when includeSimulated.
   */
  experimentTotals(experimentId: string, includeSimulated: boolean): Promise<ExperimentTotals>;

  getAgents(): Promise<AgentInfo[]>;
  /** Newest first, at most LIST_LIMIT. */
  getActions(): Promise<AgentAction[]>;
  getActionById(id: string): Promise<AgentAction | undefined>;
  /** Also: agent.totalDecisions +1 and agent.attributedRevenue += a.attributedRevenue. */
  logAction(a: NewAction): Promise<AgentAction>;
  setActionStatus(id: string, status: AgentAction['status']): Promise<void>;
  /** ADDS amount to the action's and its agent's attributedRevenue; status becomes 'accepted'. */
  creditAction(id: string, amount: number): Promise<void>;

  /** Newest first. */
  getOrders(): Promise<Order[]>;
  /** Orders in one of these statuses created at or after `createdSince` (ISO), oldest first, at most 1000. */
  getOrdersByStatus(statuses: Order['status'][], createdSince: string): Promise<Order[]>;
  getOrderById(id: string): Promise<Order | undefined>;
  getOrderByRazorpayOrderId(id: string): Promise<Order | undefined>;
  getOrderByPaymentLinkId(id: string): Promise<Order | undefined>;
  /** Assigns id, createdAt and orderNumber `ANT-2026-<n>` with n strictly increasing. */
  createOrder(o: NewOrder): Promise<Order>;
  /** Throws HttpError(404, 'ORDER_NOT_FOUND') for an unknown id. */
  updateOrder(id: string, updates: Partial<Order>): Promise<Order>;
  /** Newest first. */
  getPayments(): Promise<PaymentTransaction[]>;

  applyPaymentTransition(t: PaymentTransition): Promise<TransitionResult>;
  /**
   * True for the one caller allowed to create the recovery link: recoveryStatus was unset, or
   * 'pending' with recoveryClaimedAt older than staleAfterMs. Sets 'pending' + recoveryClaimedAt = now.
   */
  /**
   * Claims the order's recovery-link creation for this caller (or takes over a claim older than
   * staleAfterMs). Returns the claim time (ISO) to pass to releaseRecovery, or null when someone
   * else holds the claim, the link is already done, or the order does not exist.
   */
  claimRecovery(orderId: string, staleAfterMs: number): Promise<string | null>;
  /** Releases the claim taken at claimedAt; a no-op if another caller has taken it over since. */
  releaseRecovery(orderId: string, claimedAt: string): Promise<void>;

  hasProcessedWebhookEvent(eventId: string): Promise<boolean>;
  /** True if newly recorded. */
  markWebhookEventProcessed(eventId: string): Promise<boolean>;

  getCampaigns(): Promise<Campaign[]>;
  updateCampaignStatus(id: string, status: Campaign['status']): Promise<void>;
  getOpportunities(): Promise<GrowthOpportunity[]>;
  getSegments(): Promise<CustomerSegment[]>;

  getSettings(): Promise<SystemSettings>;
  updateSettings(updates: Partial<SystemSettings>): Promise<void>;
  getAnalytics(): Promise<AnalyticsSummary>;

  /** Keeps the newest AI_LOG_LIMIT entries. */
  logAiCall(entry: AiCallLog): Promise<void>;
  getAiLog(id: string): Promise<AiCallLog | undefined>;

  /** Fixed window: ok while fewer than `limit` tokens were taken for `key` in the current window. */
  takeToken(key: string, limit: number, windowSeconds: number): Promise<TokenResult>;

  /** Seed data back; clears processed webhook events, rate limits and AI logs. */
  resetDemoData(): Promise<void>;

  /**
   * Applies RETENTION as of `now`: simulated events older than 7 days, other events older than
   * 90 days (except KEPT_EVENT_TYPES), webhook ids older than 30 days, rate-limit windows older
   * than 1 day. Orders, payments and kept events are never touched.
   */
  purgeOldData(now: Date): Promise<PurgeCounts>;
}
