import {
  SEEDED_ACTIONS,
  SEEDED_AGENTS,
  SEEDED_CAMPAIGNS,
  SEEDED_CUSTOMERS,
  SEEDED_EVENTS,
  SEEDED_OPPORTUNITIES,
  SEEDED_ORDERS,
  SEEDED_PAYMENTS,
  SEEDED_PRODUCTS,
  SEEDED_SEGMENTS,
  initialSettings,
  withSettingsDefaults,
} from '@/lib/db/data';
import { HttpError } from '@/server/http';
import { summarizeAnalytics } from '@/server/repo/analytics';
import { uniqueId } from '@/server/repo/ids';
import {
  AI_LOG_LIMIT,
  KEPT_EVENT_TYPES,
  LIST_LIMIT,
  RETENTION,
  type PurgeCounts,
  type NewAction,
  type NewEvent,
  type NewOrder,
  type PaymentTransition,
  type Repo,
  type TokenResult,
  type TransitionResult,
} from '@/server/repo/types';
import type {
  AgentAction,
  AgentInfo,
  AiCallLog,
  AnalyticsSummary,
  Arm,
  ArmTotals,
  ExperimentTotals,
  Campaign,
  CommerceEvent,
  Customer,
  CustomerSegment,
  GrowthOpportunity,
  Order,
  PaymentTransaction,
  Product,
  SystemSettings,
} from '@/types';

/** First order number after the seeds (matches the Postgres sequence start). */
const ORDER_NUMBER_BASE = 904;

/** Callers get copies, as they would from a database, so they can never mutate stored state by accident. */
const copy = <T>(value: T): T => structuredClone(value);

/** Drops keys whose value is undefined, so a patch like `{ failedPaymentAmount: undefined }` removes the field. */
function merge<T extends object>(base: T, patch: Partial<T>): T {
  const out: Record<string, unknown> = { ...base, ...patch };
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key];
  return out as T;
}

/**
 * The in-memory store: used with zero keys and by every unit test. Methods that must be atomic
 * (createOrder, logAction, applyPaymentTransition, claimRecovery, takeToken, …) contain no
 * `await`, so on Node's single thread nothing can interleave with them.
 */
export class MemoryRepo implements Repo {
  readonly kind = 'memory' as const;

  private products: Product[] = [];
  private customers: Customer[] = [];
  private events: CommerceEvent[] = [];
  private agents: AgentInfo[] = [];
  private actions: AgentAction[] = [];
  private orders: Order[] = [];
  private payments: PaymentTransaction[] = [];
  private campaigns: Campaign[] = [];
  private opportunities: GrowthOpportunity[] = [];
  private segments: CustomerSegment[] = [];
  private settings: SystemSettings = initialSettings();
  private aiLogs: AiCallLog[] = [];
  /** Webhook event id → when it was processed (ms). */
  private webhookEvents = new Map<string, number>();
  private tokens = new Map<string, { windowStart: number; count: number }>();
  private orderSeq = ORDER_NUMBER_BASE;
  /** Never reset, like a Postgres sequence: a stream cursor stays valid across a demo reset. */
  private eventSeq = 0;

  constructor() {
    this.seed();
  }

  private seed() {
    this.products = copy(SEEDED_PRODUCTS);
    this.customers = copy(SEEDED_CUSTOMERS);
    // Stored newest first; seq counts up from the oldest seed, like the Postgres bigserial.
    this.events = copy(SEEDED_EVENTS).map((e, i, all) => ({ ...e, seq: this.eventSeq + all.length - i }));
    this.eventSeq += SEEDED_EVENTS.length;
    this.agents = copy(SEEDED_AGENTS);
    this.actions = copy(SEEDED_ACTIONS);
    this.orders = copy(SEEDED_ORDERS);
    this.payments = copy(SEEDED_PAYMENTS);
    this.campaigns = copy(SEEDED_CAMPAIGNS);
    this.opportunities = copy(SEEDED_OPPORTUNITIES);
    this.segments = copy(SEEDED_SEGMENTS);
    this.settings = initialSettings();
    this.aiLogs = [];
    this.webhookEvents = new Map();
    this.tokens = new Map();
    this.orderSeq = ORDER_NUMBER_BASE + SEEDED_ORDERS.length;
  }

  // --- products ---
  async getProducts() {
    return copy(this.products);
  }
  async getProductById(id: string) {
    return copy(this.products.find((p) => p.id === id));
  }
  async addProduct(p: Product) {
    this.products.unshift(copy(p));
  }
  async updateProduct(id: string, updates: Partial<Product>) {
    this.products = this.products.map((p) => (p.id === id ? merge(p, updates) : p));
  }
  async deleteProduct(id: string) {
    this.products = this.products.filter((p) => p.id !== id);
  }

  // --- customers ---
  async getCustomers() {
    return copy(this.customers);
  }
  async getCustomerById(id: string) {
    return copy(this.customers.find((c) => c.id === id));
  }
  async findCustomerByEmail(email: string) {
    const needle = email.trim().toLowerCase();
    return copy(this.customers.find((c) => c.email.toLowerCase() === needle));
  }
  async addCustomer(c: Omit<Customer, 'id'>) {
    const customer: Customer = { ...copy(c), id: uniqueId('cust') };
    this.customers.unshift(customer);
    return copy(customer);
  }
  async updateCustomer(id: string, updates: Partial<Customer>) {
    this.customers = this.customers.map((c) => (c.id === id ? merge(c, updates) : c));
  }

  // --- events ---
  async getEvents() {
    // Exposures are bookkeeping for the experiment, one per shopper session, and simulated shoppers
    // exist only for the experiment report: neither is activity.
    return copy(this.events.filter((e) => e.type !== 'EXPERIMENT_EXPOSED' && e.metadata?.simulated !== true).slice(0, LIST_LIMIT));
  }
  async recordEvent(e: NewEvent) {
    return copy(this.insertEvent(e));
  }
  async recordEvents(events: NewEvent[]) {
    for (const e of events) this.insertEvent(e);
  }
  async latestEventSeq() {
    return this.events[0]?.seq ?? 0;
  }
  async getEventsAfter(cursor: number, limit: number) {
    const after: CommerceEvent[] = [];
    // Newest first in storage: walk back until the cursor, then return ascending.
    for (const e of this.events) {
      if ((e.seq ?? 0) <= cursor) break;
      after.push(e);
    }
    return copy(after.reverse().slice(0, limit));
  }
  async experimentTotals(experimentId: string, includeSimulated: boolean): Promise<ExperimentTotals> {
    const empty = (): ArmTotals => ({ sessions: 0, converted: 0, orders: 0, revenue: 0, revenueSq: 0 });
    const totals: ExperimentTotals = { treatment: empty(), holdout: empty() };
    const exposed = { treatment: new Set<string>(), holdout: new Set<string>() };
    const converted = { treatment: new Set<string>(), holdout: new Set<string>() };
    for (const e of this.events) {
      const m = e.metadata ?? {};
      if (m.experimentId !== experimentId || (m.simulated === true && !includeSimulated)) continue;
      if (m.arm !== 'treatment' && m.arm !== 'holdout') continue;
      const arm = m.arm as Arm;
      if (e.type === 'EXPERIMENT_EXPOSED') exposed[arm].add(e.sessionId);
      if (e.type === 'ORDER_COMPLETED') {
        const total = Number(m.total) || 0;
        converted[arm].add(String(m.sessionId ?? e.sessionId));
        totals[arm].orders += 1;
        totals[arm].revenue += total;
        totals[arm].revenueSq += total * total;
      }
    }
    for (const arm of ['treatment', 'holdout'] as const) {
      totals[arm].sessions = exposed[arm].size;
      totals[arm].converted = converted[arm].size;
    }
    return totals;
  }
  private insertEvent(e: NewEvent): CommerceEvent {
    const event: CommerceEvent = { ...copy(e), id: uniqueId('evt'), timestamp: new Date().toISOString(), seq: ++this.eventSeq };
    this.events.unshift(event);
    return event;
  }

  // --- agents & actions ---
  async getAgents() {
    return copy(this.agents);
  }
  async getActions() {
    return copy(this.actions.slice(0, LIST_LIMIT));
  }
  async getActionById(id: string) {
    return copy(this.actions.find((a) => a.id === id));
  }
  async logAction(a: NewAction) {
    const action: AgentAction = { ...copy(a), id: uniqueId('act'), timestamp: new Date().toISOString() };
    this.actions.unshift(action);
    this.agents = this.agents.map((ag) =>
      ag.id === a.agentId
        ? { ...ag, totalDecisions: ag.totalDecisions + 1, attributedRevenue: ag.attributedRevenue + (a.attributedRevenue || 0) }
        : ag
    );
    return copy(action);
  }
  async setActionStatus(id: string, status: AgentAction['status']) {
    this.actions = this.actions.map((a) => (a.id === id ? { ...a, status } : a));
  }
  async creditAction(id: string, amount: number) {
    this.applyActionCredit(id, amount);
  }
  private applyActionCredit(id: string, amount: number) {
    const action = this.actions.find((a) => a.id === id);
    if (!action) return;
    this.actions = this.actions.map((a) =>
      a.id === id ? { ...a, status: 'accepted', attributedRevenue: a.attributedRevenue + amount } : a
    );
    this.agents = this.agents.map((ag) =>
      ag.id === action.agentId ? { ...ag, attributedRevenue: ag.attributedRevenue + amount } : ag
    );
  }

  // --- orders & payments ---
  async getOrders() {
    return copy(this.orders);
  }
  async getOrdersByStatus(statuses: Order['status'][], createdSince: string) {
    const since = Date.parse(createdSince);
    return copy(
      this.orders
        .filter((o) => statuses.includes(o.status) && Date.parse(o.createdAt) >= since)
        .reverse()
        .slice(0, 1000),
    );
  }
  async getOrderById(id: string) {
    return copy(this.orders.find((o) => o.id === id));
  }
  async getOrderByRazorpayOrderId(id: string) {
    return copy(this.orders.find((o) => o.razorpayOrderId === id));
  }
  async getOrderByPaymentLinkId(id: string) {
    return copy(this.orders.find((o) => o.paymentLinkId === id));
  }
  async createOrder(o: NewOrder) {
    this.orderSeq += 1;
    const order: Order = {
      ...copy(o),
      id: uniqueId('ord'),
      orderNumber: `ANT-2026-${this.orderSeq}`,
      createdAt: new Date().toISOString(),
    };
    this.orders.unshift(order);
    return copy(order);
  }
  async updateOrder(id: string, updates: Partial<Order>) {
    return copy(this.patchOrder(id, updates));
  }
  private patchOrder(id: string, updates: Partial<Order>): Order {
    const existing = this.orders.find((o) => o.id === id);
    if (!existing) throw new HttpError(404, 'ORDER_NOT_FOUND', 'No order matches this payment');
    const updated = merge(existing, { ...updates, id: existing.id });
    this.orders = this.orders.map((o) => (o.id === id ? updated : o));
    return updated;
  }
  async getPayments() {
    return copy(this.payments);
  }

  async applyPaymentTransition(t: PaymentTransition): Promise<TransitionResult> {
    const current = this.orders.find((o) => o.id === t.orderId);
    if (!current) throw new HttpError(404, 'ORDER_NOT_FOUND', 'No order matches this payment');
    if (t.webhookEventId && this.webhookEvents.has(t.webhookEventId)) {
      return { applied: false, duplicate: true, order: copy(current) };
    }
    if (!t.fromStatuses.includes(current.status)) {
      if (t.webhookEventId) this.webhookEvents.set(t.webhookEventId, Date.now());
      return { applied: false, duplicate: false, order: copy(current) };
    }

    if (t.webhookEventId) this.webhookEvents.set(t.webhookEventId, Date.now());
    const order = this.patchOrder(t.orderId, t.orderPatch);
    this.payments.unshift({ ...copy(t.payment), id: uniqueId('pay_tx'), createdAt: new Date().toISOString() });
    for (const line of t.inventory) {
      this.products = this.products.map((p) =>
        p.id === line.productId ? { ...p, inventory: Math.max(0, p.inventory - line.quantity) } : p
      );
    }
    for (const e of t.events) this.insertEvent(e);
    if (t.customerCredit) {
      const { customerId, amount, aiAmount } = t.customerCredit;
      this.customers = this.customers.map((c) => {
        if (c.id !== customerId) return c;
        const ordersCount = c.ordersCount + 1;
        const lifetimeValue = c.lifetimeValue + amount;
        return merge(c, {
          ordersCount,
          lifetimeValue,
          averageOrderValue: Math.round(lifetimeValue / ordersCount),
          aiAttributedRevenue: c.aiAttributedRevenue + aiAmount,
          hasFailedPayment: false,
          failedPaymentAmount: undefined,
          lastActive: new Date().toISOString(),
        });
      });
    }
    if (t.customerFailure) {
      const { customerId, amount } = t.customerFailure;
      this.customers = this.customers.map((c) =>
        c.id === customerId ? { ...c, hasFailedPayment: true, failedPaymentAmount: amount } : c
      );
    }
    if (t.actionCredit) this.applyActionCredit(t.actionCredit.actionId, t.actionCredit.amount);
    return { applied: true, duplicate: false, order: copy(order) };
  }

  async claimRecovery(orderId: string, staleAfterMs: number) {
    const order = this.orders.find((o) => o.id === orderId);
    if (!order) return null;
    const stale =
      order.recoveryStatus === 'pending' &&
      Date.now() - new Date(order.recoveryClaimedAt ?? 0).getTime() > staleAfterMs;
    if (order.recoveryStatus && !stale) return null;
    const claimedAt = new Date().toISOString();
    this.patchOrder(orderId, { recoveryStatus: 'pending', recoveryClaimedAt: claimedAt });
    return claimedAt;
  }
  async releaseRecovery(orderId: string, claimedAt: string) {
    const order = this.orders.find((o) => o.id === orderId);
    if (order?.recoveryStatus !== 'pending' || order.recoveryClaimedAt !== claimedAt) return;
    this.patchOrder(orderId, { recoveryStatus: undefined, recoveryClaimedAt: undefined });
  }

  async hasProcessedWebhookEvent(eventId: string) {
    return this.webhookEvents.has(eventId);
  }
  async markWebhookEventProcessed(eventId: string) {
    if (this.webhookEvents.has(eventId)) return false;
    this.webhookEvents.set(eventId, Date.now());
    return true;
  }

  // --- campaigns, opportunities, segments ---
  async getCampaigns() {
    return copy(this.campaigns);
  }
  async updateCampaignStatus(id: string, status: Campaign['status']) {
    this.campaigns = this.campaigns.map((c) => (c.id === id ? { ...c, status } : c));
  }
  async getOpportunities() {
    return copy(this.opportunities);
  }
  async getSegments() {
    return copy(this.segments);
  }

  // --- settings & analytics ---
  async getSettings() {
    return copy(withSettingsDefaults(this.settings));
  }
  async updateSettings(updates: Partial<SystemSettings>) {
    this.settings = merge(this.settings, updates);
  }
  async getAnalytics(): Promise<AnalyticsSummary> {
    let totalRevenue = 0;
    let aiAttributedRevenue = 0;
    let recoveredRevenue = 0;
    for (const o of this.orders) {
      if (o.status !== 'completed' && o.status !== 'recovered') continue;
      totalRevenue += o.totalAmount;
      if (o.isAiAttributed) aiAttributedRevenue += o.aiInfluencedAmount || o.totalAmount;
      if (o.status === 'recovered') recoveredRevenue += o.totalAmount;
    }
    return summarizeAnalytics({
      totalRevenue,
      aiAttributedRevenue,
      recoveredRevenue,
      totalOrders: this.orders.length,
      totalCustomers: this.customers.length,
    });
  }

  // --- AI call log ---
  async logAiCall(entry: AiCallLog) {
    this.aiLogs = [copy(entry), ...this.aiLogs].slice(0, AI_LOG_LIMIT);
  }
  async getAiLog(id: string) {
    return copy(this.aiLogs.find((l) => l.id === id));
  }
  /** Test inspection only (not part of Repo): every stored AI call, newest first. */
  listAiLogs(): AiCallLog[] {
    return copy(this.aiLogs);
  }

  // --- rate-limit tokens ---
  async takeToken(key: string, limit: number, windowSeconds: number): Promise<TokenResult> {
    const nowSec = Math.floor(Date.now() / 1000);
    const windowStart = nowSec - (nowSec % windowSeconds);
    const retryAfterSeconds = Math.max(1, windowStart + windowSeconds - nowSec);
    const slot = this.tokens.get(key);
    const count = slot && slot.windowStart === windowStart ? slot.count : 0;
    if (count >= limit) return { ok: false, retryAfterSeconds };
    this.tokens.set(key, { windowStart, count: count + 1 });
    return { ok: true, retryAfterSeconds: 0 };
  }

  async resetDemoData() {
    this.seed();
  }

  async purgeOldData(now: Date): Promise<PurgeCounts> {
    const DAY = 86_400_000;
    const t = now.getTime();
    const counts: PurgeCounts = { simulatedEvents: 0, oldEvents: 0, webhookIds: 0, rateLimitWindows: 0 };
    this.events = this.events.filter((e) => {
      if (KEPT_EVENT_TYPES.includes(e.type)) return true;
      const age = t - Date.parse(e.timestamp);
      if (e.metadata?.simulated === true && age > RETENTION.simulatedDays * DAY) {
        counts.simulatedEvents++;
        return false;
      }
      if (age > RETENTION.eventDays * DAY) {
        counts.oldEvents++;
        return false;
      }
      return true;
    });
    for (const [id, at] of Array.from(this.webhookEvents)) {
      if (t - at > RETENTION.webhookIdDays * DAY) {
        this.webhookEvents.delete(id);
        counts.webhookIds++;
      }
    }
    for (const [key, slot] of Array.from(this.tokens)) {
      if (t - slot.windowStart * 1000 > RETENTION.rateLimitDays * DAY) {
        this.tokens.delete(key);
        counts.rateLimitWindows++;
      }
    }
    return counts;
  }
}
