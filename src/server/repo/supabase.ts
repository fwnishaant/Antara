import { createClient, type SupabaseClient } from '@supabase/supabase-js';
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
import { summarizeAnalytics, type AnalyticsTotals } from '@/server/repo/analytics';
import { uniqueId } from '@/server/repo/ids';
import {
  LIST_LIMIT,
  KEPT_EVENT_TYPES,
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
  Campaign,
  CommerceEvent,
  Customer,
  CustomerSegment,
  ExperimentTotals,
  GrowthOpportunity,
  Order,
  PaymentTransaction,
  Product,
  SystemSettings,
} from '@/types';

type DocTable =
  | 'products'
  | 'customers'
  | 'events'
  | 'agents'
  | 'agent_actions'
  | 'orders'
  | 'payments'
  | 'campaigns'
  | 'opportunities'
  | 'segments'
  | 'ai_call_logs'
  | 'settings';

const SETTINGS_ID = 'settings';
/** PostgREST's default `max-rows`; an unlimited list pages in steps of this. */
const PAGE_ROWS = 1000;

/** JSON drops `undefined`; the database removes keys sent as null (merge_doc), so send undefined as null. */
function toPatch(updates: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(updates)) out[k] = v === undefined ? null : v;
  return out;
}

function fail(op: string, message: string): never {
  throw new Error(`[repo] ${op} failed: ${message}`);
}

/**
 * The Supabase (Postgres) store. Server-only: it uses the secret key, which bypasses row level
 * security. Every multi-step write is one SQL function (see supabase/migrations), so it is atomic.
 */
export class SupabaseRepo implements Repo {
  readonly kind = 'supabase' as const;
  private db: SupabaseClient;

  constructor(url: string, secretKey: string) {
    this.db = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  // --- generic helpers ---
  private async list<T>(table: DocTable, limit?: number): Promise<T[]> {
    if (limit) {
      const { data, error } = await this.db.from(table).select('data').order('seq', { ascending: false }).limit(limit);
      if (error) fail(`list ${table}`, error.message);
      return (data ?? []).map((r: { data: T }) => r.data);
    }
    // PostgREST returns at most `max-rows` (1000) rows a request: page until a short page. A row
    // inserted mid-read shifts later pages down by one, so skip a seq already seen.
    const out: T[] = [];
    const seen = new Set<number>();
    for (let from = 0; ; from += PAGE_ROWS) {
      const { data, error } = await this.db
        .from(table)
        .select('seq,data')
        .order('seq', { ascending: false })
        .range(from, from + PAGE_ROWS - 1);
      if (error) fail(`list ${table}`, error.message);
      const rows = (data ?? []) as { seq: number; data: T }[];
      for (const r of rows) {
        if (seen.has(r.seq)) continue;
        seen.add(r.seq);
        out.push(r.data);
      }
      if (rows.length < PAGE_ROWS) return out;
    }
  }

  private async findBy<T>(table: DocTable, column: string, value: string): Promise<T | undefined> {
    const { data, error } = await this.db.from(table).select('data').eq(column, value).limit(1).maybeSingle();
    if (error) fail(`find ${table}`, error.message);
    return (data as { data: T } | null)?.data ?? undefined;
  }

  private async insert(table: DocTable, doc: { id: string }): Promise<void> {
    const { error } = await this.db.from(table).insert({ id: doc.id, data: doc });
    if (error) fail(`insert ${table}`, error.message);
  }

  private async patch<T>(table: DocTable, id: string, updates: object): Promise<T | null> {
    const { data, error } = await this.db.rpc('patch_doc', { tbl: table, doc_id: id, patch: toPatch(updates) });
    if (error) fail(`patch ${table}`, error.message);
    return (data as T | null) ?? null;
  }

  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.db.rpc(fn, args);
    if (error) {
      if (error.message.includes('ORDER_NOT_FOUND')) throw new HttpError(404, 'ORDER_NOT_FOUND', 'No order matches this payment');
      fail(fn, error.message);
    }
    return data as T;
  }

  // --- products ---
  getProducts() {
    return this.list<Product>('products');
  }
  getProductById(id: string) {
    return this.findBy<Product>('products', 'id', id);
  }
  async addProduct(p: Product) {
    await this.insert('products', p);
  }
  async updateProduct(id: string, updates: Partial<Product>) {
    await this.patch('products', id, updates);
  }
  async deleteProduct(id: string) {
    const { error } = await this.db.from('products').delete().eq('id', id);
    if (error) fail('delete product', error.message);
  }

  // --- customers ---
  getCustomers() {
    return this.list<Customer>('customers');
  }
  getCustomerById(id: string) {
    return this.findBy<Customer>('customers', 'id', id);
  }
  findCustomerByEmail(email: string) {
    return this.findBy<Customer>('customers', 'email_lower', email.trim().toLowerCase());
  }
  async addCustomer(c: Omit<Customer, 'id'>) {
    const customer: Customer = { ...c, id: uniqueId('cust') };
    await this.insert('customers', customer);
    return customer;
  }
  async updateCustomer(id: string, updates: Partial<Customer>) {
    await this.patch('customers', id, updates);
  }

  // --- events ---
  async getEvents() {
    // Exposures are experiment bookkeeping (one per shopper session) and simulated shoppers exist
    // only for the experiment report: neither is activity. (`neq` alone would also drop the null
    // `simulated` of every real event, hence the `or`.)
    const { data, error } = await this.db
      .from('events')
      .select('data')
      .neq('data->>type', 'EXPERIMENT_EXPOSED')
      .or('data->metadata->>simulated.is.null,data->metadata->>simulated.neq.true')
      .order('seq', { ascending: false })
      .limit(LIST_LIMIT);
    if (error) fail('list events', error.message);
    return (data ?? []).map((r: { data: CommerceEvent }) => r.data);
  }
  async recordEvent(e: NewEvent) {
    const event: CommerceEvent = { ...e, id: uniqueId('evt'), timestamp: new Date().toISOString() };
    await this.insert('events', event);
    return event;
  }
  async recordEvents(events: NewEvent[]) {
    if (events.length === 0) return;
    const now = new Date().toISOString();
    const rows = events.map((e) => {
      const event: CommerceEvent = { ...e, id: uniqueId('evt'), timestamp: now };
      return { id: event.id, data: event };
    });
    const { error } = await this.db.from('events').insert(rows);
    if (error) fail('insert events', error.message);
  }
  async latestEventSeq() {
    const { data, error } = await this.db.from('events').select('seq').order('seq', { ascending: false }).limit(1);
    if (error) fail('latest event seq', error.message);
    return Number(data?.[0]?.seq ?? 0);
  }
  async getEventsAfter(cursor: number, limit: number) {
    const { data, error } = await this.db
      .from('events')
      .select('seq,data')
      .gt('seq', cursor)
      .order('seq', { ascending: true })
      .limit(limit);
    if (error) fail('events after', error.message);
    return (data ?? []).map((r: { seq: number; data: CommerceEvent }) => ({ ...r.data, seq: Number(r.seq) }));
  }
  async experimentTotals(experimentId: string, includeSimulated: boolean) {
    const raw = await this.rpc<ExperimentTotals>('experiment_totals', { exp_id: experimentId, include_simulated: includeSimulated });
    // numeric columns arrive as JSON numbers; normalise defensively.
    const arm = (a: ExperimentTotals['treatment']) => ({
      sessions: Number(a.sessions),
      converted: Number(a.converted),
      orders: Number(a.orders),
      revenue: Number(a.revenue),
      revenueSq: Number(a.revenueSq),
    });
    return { treatment: arm(raw.treatment), holdout: arm(raw.holdout) };
  }

  // --- agents & actions ---
  getAgents() {
    return this.list<AgentInfo>('agents');
  }
  getActions() {
    return this.list<AgentAction>('agent_actions', LIST_LIMIT);
  }
  getActionById(id: string) {
    return this.findBy<AgentAction>('agent_actions', 'id', id);
  }
  async logAction(a: NewAction) {
    const action: AgentAction = { ...a, id: uniqueId('act'), timestamp: new Date().toISOString() };
    return this.rpc<AgentAction>('log_action', { doc: action });
  }
  async setActionStatus(id: string, status: AgentAction['status']) {
    await this.patch('agent_actions', id, { status });
  }
  async creditAction(id: string, amount: number) {
    await this.rpc('credit_action', { action_id: id, amount });
  }

  // --- orders & payments ---
  getOrders() {
    return this.list<Order>('orders');
  }
  async getOrdersByStatus(statuses: Order['status'][], createdSince: string) {
    // createdAt is ISO-8601 UTC everywhere, so text order is time order.
    const { data, error } = await this.db
      .from('orders')
      .select('data')
      .in('data->>status', statuses)
      .gte('data->>createdAt', createdSince)
      .order('seq', { ascending: true })
      .limit(1000);
    if (error) fail('getOrdersByStatus', error.message);
    return (data ?? []).map((r: { data: Order }) => r.data);
  }
  getOrderById(id: string) {
    return this.findBy<Order>('orders', 'id', id);
  }
  getOrderByRazorpayOrderId(id: string) {
    return this.findBy<Order>('orders', 'razorpay_order_id', id);
  }
  getOrderByPaymentLinkId(id: string) {
    return this.findBy<Order>('orders', 'payment_link_id', id);
  }
  createOrder(o: NewOrder) {
    return this.rpc<Order>('create_order', { doc: { ...o, id: uniqueId('ord'), createdAt: new Date().toISOString() } });
  }
  async updateOrder(id: string, updates: Partial<Order>) {
    const { id: _id, ...rest } = updates; // the id is never patched
    const updated = await this.patch<Order>('orders', id, rest);
    if (!updated) throw new HttpError(404, 'ORDER_NOT_FOUND', 'No order matches this payment');
    return updated;
  }
  getPayments() {
    return this.list<PaymentTransaction>('payments');
  }

  applyPaymentTransition(t: PaymentTransition): Promise<TransitionResult> {
    const now = new Date().toISOString();
    return this.rpc<TransitionResult>('apply_payment_transition', {
      t: {
        ...t,
        orderPatch: toPatch(t.orderPatch),
        payment: { ...t.payment, id: uniqueId('pay_tx'), createdAt: now },
        events: t.events.map((e) => ({ ...e, id: uniqueId('evt'), timestamp: now })),
      },
    });
  }

  async claimRecovery(orderId: string, staleAfterMs: number) {
    return (await this.rpc<string | null>('claim_recovery_at', { order_id: orderId, stale_after_ms: staleAfterMs })) ?? null;
  }
  async releaseRecovery(orderId: string, claimedAt: string) {
    await this.rpc<null>('release_recovery', { order_id: orderId, claimed_at: claimedAt });
  }

  async hasProcessedWebhookEvent(eventId: string) {
    const { data, error } = await this.db.from('processed_webhook_events').select('id').eq('id', eventId).maybeSingle();
    if (error) fail('read webhook event', error.message);
    return !!data;
  }
  async markWebhookEventProcessed(eventId: string) {
    const { data, error } = await this.db
      .from('processed_webhook_events')
      .upsert({ id: eventId }, { onConflict: 'id', ignoreDuplicates: true })
      .select('id');
    if (error) fail('mark webhook event', error.message);
    return (data ?? []).length > 0;
  }

  // --- campaigns, opportunities, segments ---
  getCampaigns() {
    return this.list<Campaign>('campaigns');
  }
  async updateCampaignStatus(id: string, status: Campaign['status']) {
    await this.patch('campaigns', id, { status });
  }
  getOpportunities() {
    return this.list<GrowthOpportunity>('opportunities');
  }
  getSegments() {
    return this.list<CustomerSegment>('segments');
  }

  // --- settings & analytics ---
  async getSettings() {
    return withSettingsDefaults(await this.findBy<SystemSettings>('settings', 'id', SETTINGS_ID));
  }
  async updateSettings(updates: Partial<SystemSettings>) {
    await this.patch('settings', SETTINGS_ID, updates);
  }
  async getAnalytics() {
    return summarizeAnalytics(await this.rpc<AnalyticsTotals>('analytics_totals', {}));
  }

  // --- AI call log ---
  async logAiCall(entry: AiCallLog) {
    await this.rpc('log_ai_call', { doc: entry });
  }
  getAiLog(id: string) {
    return this.findBy<AiCallLog>('ai_call_logs', 'id', id);
  }

  // --- rate-limit tokens ---
  takeToken(key: string, limit: number, windowSeconds: number) {
    return this.rpc<TokenResult>('take_token', { k: key, lim: limit, window_seconds: windowSeconds });
  }

  async purgeOldData(now: Date): Promise<PurgeCounts> {
    return this.rpc<PurgeCounts>('purge_old_data', { now_ts: now.toISOString(), kept: KEPT_EVENT_TYPES });
  }

  async resetDemoData() {
    await this.rpc('reset_demo', {
      seed: {
        products: SEEDED_PRODUCTS,
        customers: SEEDED_CUSTOMERS,
        events: SEEDED_EVENTS,
        agents: SEEDED_AGENTS,
        actions: SEEDED_ACTIONS,
        orders: SEEDED_ORDERS,
        payments: SEEDED_PAYMENTS,
        campaigns: SEEDED_CAMPAIGNS,
        opportunities: SEEDED_OPPORTUNITIES,
        segments: SEEDED_SEGMENTS,
        settings: initialSettings(),
      },
    });
  }
}
