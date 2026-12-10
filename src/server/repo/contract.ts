import { beforeEach, describe, expect, it } from 'vitest';
import { HttpError } from '@/server/http';
import { initialSettings } from '@/lib/db/data';
import type { AiCallLog, EventType, Order, SystemSettings } from '@/types';
import type { NewOrder, PaymentTransition, Repo } from '@/server/repo/types';

/*
 * The behaviour every Repo must have. Runs against MemoryRepo in every test run and against
 * SupabaseRepo when SUPABASE_CONTRACT_TEST=1, so both implementations are proven to agree.
 */

const orderNumber = (o: Order) => Number(o.orderNumber.split('-').pop());

function newOrder(overrides: Partial<NewOrder> = {}): NewOrder {
  return {
    customerId: 'cust_contract',
    customerName: 'Contract Shopper',
    items: [],
    totalAmount: 1000,
    baseAmount: 1000,
    aiInfluencedAmount: 0,
    status: 'pending',
    paymentMethod: 'Razorpay UPI',
    isAiAttributed: false,
    razorpayOrderId: `order_contract_${Math.random().toString(36).slice(2, 10)}`,
    ...overrides,
  };
}

function aiLog(id: string): AiCallLog {
  return {
    id,
    aiLogId: id,
    promptVersion: 'test0000',
    timestamp: new Date().toISOString(),
    task: 'intent',
    source: 'rules',
    model: null,
    fallbackReason: 'ai_off',
    latencyMs: 1,
    attempts: 0,
    systemPrompt: 's',
    prompt: 'p',
    rawOutput: null,
    error: null,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Hundreds of sequential writes: each is a network round trip on the live Supabase run. */
const SLOW_TEST_MS = 300_000;

export function runRepoContract(name: string, makeRepo: () => Promise<Repo>): void {
  describe(`Repo contract: ${name}`, () => {
    let r: Repo;

    beforeEach(async () => {
      r = await makeRepo();
      await r.resetDemoData();
    });

    /** A pending order holding one unit of an in-stock product, plus a transition that pays it. */
    async function payableOrder(eventId?: string): Promise<{ order: Order; t: PaymentTransition; productId: string; stock: number }> {
      const product = (await r.getProducts()).find((p) => p.inventory > 2)!;
      const customer = (await r.getCustomers())[0];
      const order = await r.createOrder(
        newOrder({ customerId: customer.id, items: [{ product, quantity: 1 }], totalAmount: product.price, baseAmount: product.price })
      );
      const t: PaymentTransition = {
        orderId: order.id,
        fromStatuses: ['pending'],
        orderPatch: { status: 'completed', razorpayPaymentId: 'pay_contract' },
        payment: {
          razorpayPaymentId: 'pay_contract',
          razorpayOrderId: order.razorpayOrderId!,
          orderId: order.id,
          customerName: order.customerName,
          amount: order.totalAmount,
          status: 'captured',
          method: 'upi',
        },
        inventory: [{ productId: product.id, quantity: 1 }],
        events: [{ type: 'PAYMENT_CAPTURED', customerId: customer.id, sessionId: 'sess_contract', metadata: { orderId: order.id } }],
        customerCredit: { customerId: customer.id, amount: order.totalAmount, aiAmount: 0 },
        webhookEventId: eventId,
      };
      return { order, t, productId: product.id, stock: product.inventory };
    }

    it('getOrdersByStatus returns only those statuses created since a time, oldest first', async () => {
      const since = new Date(Date.now() - 60_000).toISOString();
      const pending = await r.createOrder(newOrder());
      const failed = await r.createOrder(newOrder({ status: 'failed' }));
      await r.createOrder(newOrder({ status: 'completed' }));
      const got = (await r.getOrdersByStatus(['pending', 'failed'], since)).map((o) => o.id);
      expect(got).toEqual([pending.id, failed.id]);
      const later = new Date(Date.now() + 60_000).toISOString();
      expect(await r.getOrdersByStatus(['pending', 'failed'], later)).toEqual([]);
    });

    it('createOrder numbers increase and lists are newest first', async () => {
      const first = await r.createOrder(newOrder());
      const second = await r.createOrder(newOrder());
      expect(orderNumber(second)).toBeGreaterThan(orderNumber(first));
      expect(first.orderNumber).toMatch(/^ANT-2026-\d+$/);
      expect(first.createdAt).toBeTruthy();
      expect((await r.getOrders())[0].id).toBe(second.id);
      expect((await r.getOrderByRazorpayOrderId(first.razorpayOrderId!))?.id).toBe(first.id);
    });

    it('updateOrder merges and 404s on unknown id', async () => {
      const order = await r.createOrder(newOrder({ paymentLinkId: 'plink_contract' }));
      const updated = await r.updateOrder(order.id, { status: 'failed' });
      expect(updated).toMatchObject({ status: 'failed', totalAmount: 1000, customerName: 'Contract Shopper' });
      expect((await r.getOrderByPaymentLinkId('plink_contract'))?.status).toBe('failed');
      await expect(r.updateOrder('ord_missing', { status: 'failed' })).rejects.toMatchObject({
        constructor: HttpError,
        code: 'ORDER_NOT_FOUND',
      });
    });

    it("logAction bumps the agent's decisions", async () => {
      const agent = (await r.getAgents())[0];
      const action = await r.logAction({
        agentId: agent.id,
        agentName: agent.name,
        customerId: 'guest',
        customerName: 'Shopper',
        title: 't',
        description: 'd',
        reason: 'r',
        confidence: 80,
        actionType: 'cross_sell',
        expectedRevenue: 10,
        attributedRevenue: 0,
        status: 'executed',
        metadata: {},
      });
      expect((await r.getActions())[0].id).toBe(action.id);
      const after = (await r.getAgents()).find((a) => a.id === agent.id)!;
      expect(after.totalDecisions).toBe(agent.totalDecisions + 1);
    });

    it('creditAction adds, never overwrites', async () => {
      const action = (await r.getActions())[0];
      const agentBefore = (await r.getAgents()).find((a) => a.id === action.agentId)!;
      await r.creditAction(action.id, 100);
      await r.creditAction(action.id, 50);
      const after = (await r.getActionById(action.id))!;
      expect(after.attributedRevenue).toBe(action.attributedRevenue + 150);
      expect(after.status).toBe('accepted');
      const agentAfter = (await r.getAgents()).find((a) => a.id === action.agentId)!;
      expect(agentAfter.attributedRevenue).toBe(agentBefore.attributedRevenue + 150);
    });

    it('applyPaymentTransition applies once per webhook event', async () => {
      const { t, productId, stock } = await payableOrder('evt_contract_once');
      const paymentsBefore = (await r.getPayments()).length;
      const first = await r.applyPaymentTransition(t);
      const second = await r.applyPaymentTransition({ ...t, fromStatuses: ['pending', 'completed'] });
      expect(first).toMatchObject({ applied: true, duplicate: false });
      expect(first.order.status).toBe('completed');
      expect(second).toMatchObject({ applied: false, duplicate: true });
      expect((await r.getPayments()).length).toBe(paymentsBefore + 1);
      expect((await r.getProductById(productId))!.inventory).toBe(stock - 1);
      expect(await r.hasProcessedWebhookEvent('evt_contract_once')).toBe(true);
    });

    it('applyPaymentTransition refuses a wrong from-status and writes nothing', async () => {
      const { order, t, productId, stock } = await payableOrder();
      await r.updateOrder(order.id, { status: 'completed' });
      const paymentsBefore = (await r.getPayments()).length;
      const eventsBefore = (await r.getEvents()).map((e) => e.id);
      const res = await r.applyPaymentTransition(t);
      expect(res).toMatchObject({ applied: false, duplicate: false });
      expect(res.order.status).toBe('completed');
      expect((await r.getPayments()).length).toBe(paymentsBefore);
      expect((await r.getEvents()).map((e) => e.id)).toEqual(eventsBefore);
      expect((await r.getProductById(productId))!.inventory).toBe(stock);
    });

    it('two concurrent transitions for one order: one wins', async () => {
      const { t } = await payableOrder();
      const paymentsBefore = (await r.getPayments()).length;
      const results = await Promise.all([
        r.applyPaymentTransition({ ...t, webhookEventId: 'evt_race_a' }),
        r.applyPaymentTransition({ ...t, webhookEventId: 'evt_race_b' }),
      ]);
      expect(results.filter((x) => x.applied)).toHaveLength(1);
      expect((await r.getPayments()).length).toBe(paymentsBefore + 1);
    });

    it('inventory never goes below zero', async () => {
      const { t, productId, stock } = await payableOrder();
      await r.applyPaymentTransition({ ...t, inventory: [{ productId, quantity: stock + 5 }] });
      expect((await r.getProductById(productId))!.inventory).toBe(0);
    });

    it('customerCredit updates lifetime metrics', async () => {
      const { t } = await payableOrder();
      const customerId = t.customerCredit!.customerId;
      await r.updateCustomer(customerId, { hasFailedPayment: true, failedPaymentAmount: 500 });
      const before = (await r.getCustomerById(customerId))!;
      await r.applyPaymentTransition({ ...t, customerCredit: { customerId, amount: 1000, aiAmount: 200 } });
      const after = (await r.getCustomerById(customerId))!;
      expect(after.ordersCount).toBe(before.ordersCount + 1);
      expect(after.lifetimeValue).toBe(before.lifetimeValue + 1000);
      expect(after.aiAttributedRevenue).toBe(before.aiAttributedRevenue + 200);
      expect(after.averageOrderValue).toBe(Math.round(after.lifetimeValue / after.ordersCount));
      expect(after.hasFailedPayment).toBe(false);
      expect(after.failedPaymentAmount).toBeUndefined();
    });

    it('customerFailure flags the customer', async () => {
      const { t } = await payableOrder();
      const customerId = t.customerCredit!.customerId;
      await r.applyPaymentTransition({
        ...t,
        orderPatch: { status: 'failed' },
        payment: { ...t.payment, status: 'failed' },
        inventory: [],
        customerCredit: undefined,
        customerFailure: { customerId, amount: 777 },
      });
      expect(await r.getCustomerById(customerId)).toMatchObject({ hasFailedPayment: true, failedPaymentAmount: 777 });
    });

    it('actionCredit in a transition adds to the action', async () => {
      const { t } = await payableOrder();
      const action = (await r.getActions())[0];
      await r.applyPaymentTransition({ ...t, actionCredit: { actionId: action.id, amount: 300 } });
      expect((await r.getActionById(action.id))!.attributedRevenue).toBe(action.attributedRevenue + 300);
    });

    it('claimRecovery: one winner, stale claim can be re-taken', async () => {
      const order = await r.createOrder(newOrder({ status: 'failed' }));
      const first = await r.claimRecovery(order.id, 60_000);
      expect(typeof first).toBe('string');
      expect((await r.getOrderById(order.id))!.recoveryClaimedAt).toBe(first);
      expect(await r.claimRecovery(order.id, 60_000)).toBeNull();
      expect((await r.getOrderById(order.id))!.recoveryStatus).toBe('pending');
      await sleep(5);
      expect(typeof (await r.claimRecovery(order.id, 0))).toBe('string');
      await r.updateOrder(order.id, { recoveryStatus: 'done' });
      expect(await r.claimRecovery(order.id, 0)).toBeNull();
    });

    it('claimRecovery on an unknown order returns null', async () => {
      expect(await r.claimRecovery('ord_does_not_exist', 60_000)).toBeNull();
    });

    it('releaseRecovery clears only the claim it names', async () => {
      const order = await r.createOrder(newOrder({ status: 'failed' }));
      const mine = (await r.claimRecovery(order.id, 60_000))!;
      await r.releaseRecovery(order.id, '2000-01-01T00:00:00.000Z');
      expect((await r.getOrderById(order.id))!).toMatchObject({ recoveryStatus: 'pending', recoveryClaimedAt: mine });
      await r.releaseRecovery(order.id, mine);
      const released = (await r.getOrderById(order.id))!;
      expect(released.recoveryStatus).toBeUndefined();
      expect(released.recoveryClaimedAt).toBeUndefined();
      await r.releaseRecovery('ord_does_not_exist', mine);
    });

    it('markWebhookEventProcessed is true only the first time', async () => {
      expect(await r.hasProcessedWebhookEvent('evt_contract_mark')).toBe(false);
      expect(await r.markWebhookEventProcessed('evt_contract_mark')).toBe(true);
      expect(await r.markWebhookEventProcessed('evt_contract_mark')).toBe(false);
      expect(await r.hasProcessedWebhookEvent('evt_contract_mark')).toBe(true);
    });

    it('takeToken allows limit per window', async () => {
      expect((await r.takeToken('contract:a', 2, 3600)).ok).toBe(true);
      expect((await r.takeToken('contract:a', 2, 3600)).ok).toBe(true);
      const third = await r.takeToken('contract:a', 2, 3600);
      expect(third.ok).toBe(false);
      expect(third.retryAfterSeconds).toBeGreaterThan(0);
      expect((await r.takeToken('contract:b', 2, 3600)).ok).toBe(true);
    });

    it('getAnalytics sums completed and recovered orders', async () => {
      const before = await r.getAnalytics();
      const { t } = await payableOrder();
      await r.applyPaymentTransition(t);
      const after = await r.getAnalytics();
      expect(after.totalRevenue).toBe(before.totalRevenue + t.payment.amount);
      expect(after.totalOrders).toBe((await r.getOrders()).length);
      expect(after.totalCustomers).toBe((await r.getCustomers()).length);
    });

    it('logAiCall keeps the newest 500', async () => {
      for (let i = 0; i < 501; i++) await r.logAiCall(aiLog(`ailog_contract_${i}`));
      expect(await r.getAiLog('ailog_contract_0')).toBeUndefined();
      expect((await r.getAiLog('ailog_contract_500'))?.task).toBe('intent');
      expect((await r.getAiLog('ailog_contract_500'))?.promptVersion).toBe('test0000');
    }, SLOW_TEST_MS);

    it('resetDemoData restores seeds', async () => {
      const product = (await r.getProducts())[0];
      await r.deleteProduct(product.id);
      await r.takeToken('contract:reset', 1, 60);
      await r.markWebhookEventProcessed('evt_contract_reset');
      await r.updateSettings({ merchantName: 'Changed' });
      expect(await r.getProductById(product.id)).toBeUndefined();

      await r.resetDemoData();
      expect(await r.getProductById(product.id)).toBeTruthy();
      expect((await r.takeToken('contract:reset', 1, 60)).ok).toBe(true);
      expect(await r.hasProcessedWebhookEvent('evt_contract_reset')).toBe(false);
      expect(await r.getSettings()).toEqual(initialSettings());
    });

    it('products, customers and campaigns: basic reads and writes', async () => {
      const product = (await r.getProducts())[0];
      await r.updateProduct(product.id, { inventory: 3 });
      expect((await r.getProductById(product.id))!.inventory).toBe(3);
      const customer = await r.addCustomer({ ...(await r.getCustomers())[0], email: 'New.Person@Example.com' });
      expect((await r.findCustomerByEmail('new.person@example.com'))?.id).toBe(customer.id);
      const campaign = (await r.getCampaigns())[0];
      await r.updateCampaignStatus(campaign.id, 'paused');
      expect((await r.getCampaigns()).find((c) => c.id === campaign.id)!.status).toBe('paused');
      expect((await r.getOpportunities()).length).toBeGreaterThan(0);
      expect((await r.getSegments()).length).toBeGreaterThan(0);
    });

    it('getActions and getEvents return at most 200', async () => {
      for (let i = 0; i < 205; i++) {
        await r.recordEvent({ type: 'PRODUCT_VIEWED', customerId: 'guest', sessionId: 's', metadata: { i } });
      }
      expect((await r.getEvents()).length).toBeLessThanOrEqual(200);
      expect((await r.getEvents())[0].metadata.i).toBe(204);
      expect((await r.getActions()).length).toBeLessThanOrEqual(200);
    }, SLOW_TEST_MS);

    // --- Phase 4: experiment + live stream ---

    const exposure = (sessionId: string, arm: 'treatment' | 'holdout', experimentId = 'exp_t', simulated = false) => ({
      type: 'EXPERIMENT_EXPOSED' as const,
      customerId: 'guest',
      sessionId,
      metadata: simulated ? { experimentId, arm, simulated } : { experimentId, arm },
    });
    const completed = (sessionId: string, arm: 'treatment' | 'holdout', total: number, experimentId = 'exp_t', simulated = false) => ({
      type: 'ORDER_COMPLETED' as const,
      customerId: 'guest',
      sessionId,
      metadata: { orderId: `ord_${sessionId}`, experimentId, arm, sessionId, total, ...(simulated ? { simulated } : {}) },
    });

    it('recordEvents inserts all events in one call', async () => {
      await r.recordEvents([
        { type: 'PRODUCT_VIEWED', customerId: 'guest', sessionId: 'sess_batch', metadata: { n: 1 } },
        { type: 'PRODUCT_VIEWED', customerId: 'guest', sessionId: 'sess_batch', metadata: { n: 2 } },
        { type: 'SEARCH_PERFORMED', customerId: 'guest', sessionId: 'sess_batch', metadata: { n: 3 } },
      ]);
      const ns = (await r.getEvents()).filter((e) => e.sessionId === 'sess_batch').map((e) => e.metadata.n);
      expect(ns.sort()).toEqual([1, 2, 3]);
    });

    it('getEvents leaves out EXPERIMENT_EXPOSED', async () => {
      await r.recordEvent(exposure('sess_hidden', 'treatment'));
      expect((await r.getEvents()).some((e) => e.type === 'EXPERIMENT_EXPOSED')).toBe(false);
    });

    it('getEventsAfter returns events after the cursor in seq order', async () => {
      const start = (await r.getEventsAfter(0, 10_000)).reduce((max, e) => Math.max(max, e.seq!), 0);
      await r.recordEvent({ type: 'PRODUCT_VIEWED', customerId: 'guest', sessionId: 'sess_cursor', metadata: { n: 1 } });
      await r.recordEvent({ type: 'PRODUCT_VIEWED', customerId: 'guest', sessionId: 'sess_cursor', metadata: { n: 2 } });
      await r.recordEvent({ type: 'PRODUCT_VIEWED', customerId: 'guest', sessionId: 'sess_cursor', metadata: { n: 3 } });
      const all = await r.getEventsAfter(start, 50);
      expect(all.map((e) => e.metadata.n)).toEqual([1, 2, 3]);
      for (const e of all) expect(typeof e.seq).toBe('number');
      const rest = await r.getEventsAfter(all[0].seq!, 50);
      expect(rest.map((e) => e.metadata.n)).toEqual([2, 3]);
      expect(rest[0].seq!).toBeLessThan(rest[1].seq!);
      expect(await r.getEventsAfter(all[2].seq!, 50)).toEqual([]);
    });

    it('latestEventSeq is the highest seq recorded so far', async () => {
      const e = await r.recordEvent({ type: 'PRODUCT_VIEWED', customerId: 'guest', sessionId: 'sess_latest', metadata: {} });
      const after = await r.getEventsAfter(0, 100_000);
      expect(await r.latestEventSeq()).toBe(after[after.length - 1].seq);
      expect(after[after.length - 1].id).toBe(e.id);
    });

    it('experimentTotals counts distinct exposed sessions and completed-order conversions', async () => {
      await r.recordEvents([
        exposure('s1', 'treatment'),
        exposure('s1', 'treatment'),
        exposure('s2', 'treatment'),
        exposure('s3', 'holdout'),
        completed('s1', 'treatment', 1000),
      ]);
      const totals = await r.experimentTotals('exp_t', false);
      expect(totals.treatment).toEqual({ sessions: 2, converted: 1, orders: 1, revenue: 1000, revenueSq: 1_000_000 });
      expect(totals.holdout).toEqual({ sessions: 1, converted: 0, orders: 0, revenue: 0, revenueSq: 0 });
    });

    it('experimentTotals only counts the given experiment', async () => {
      await r.recordEvents([exposure('s_old', 'treatment', 'exp_old'), completed('s_old', 'treatment', 500, 'exp_old'), exposure('s_new', 'holdout', 'exp_new')]);
      const totals = await r.experimentTotals('exp_new', false);
      expect(totals.treatment.sessions).toBe(0);
      expect(totals.treatment.orders).toBe(0);
      expect(totals.holdout.sessions).toBe(1);
    });

    it('experimentTotals leaves out simulated traffic unless asked', async () => {
      await r.recordEvents([exposure('s_sim', 'treatment', 'exp_s', true), completed('s_sim', 'treatment', 700, 'exp_s', true)]);
      expect((await r.experimentTotals('exp_s', false)).treatment.sessions).toBe(0);
      const withSim = await r.experimentTotals('exp_s', true);
      expect(withSim.treatment).toEqual({ sessions: 1, converted: 1, orders: 1, revenue: 700, revenueSq: 490_000 });
    });

    it('getEvents leaves out simulated shoppers but keeps real and simulated:false events (deferred #5)', async () => {
      await r.recordEvents([
        completed('s_sim_feed', 'treatment', 500, 'exp_feed', true),
        { type: 'PRODUCT_VIEWED', customerId: 'guest', sessionId: 'sess_real_feed', metadata: { n: 1 } },
        { type: 'PRODUCT_VIEWED', customerId: 'guest', sessionId: 'sess_real_feed', metadata: { n: 2, simulated: false } },
      ]);
      const events = await r.getEvents();
      expect(events.some((e) => e.metadata?.simulated === true)).toBe(false);
      expect(events.filter((e) => e.sessionId === 'sess_real_feed')).toHaveLength(2);
    });

    it('experimentTotals survives malformed simulated and total values (deferred #2)', async () => {
      await r.recordEvents([
        exposure('s_bad', 'treatment', 'exp_bad'),
        { ...exposure('s_bad2', 'treatment', 'exp_bad'), metadata: { experimentId: 'exp_bad', arm: 'treatment', simulated: 'yes' } },
        { ...completed('s_bad', 'treatment', 0, 'exp_bad'), metadata: { experimentId: 'exp_bad', arm: 'treatment', sessionId: 's_bad', total: 'lots' } },
        completed('s_bad', 'treatment', 300, 'exp_bad'),
      ]);
      const totals = await r.experimentTotals('exp_bad', false);
      // "yes" is not the boolean true, so that exposure counts as real; "lots" counts as 0.
      expect(totals.treatment).toEqual({ sessions: 2, converted: 1, orders: 2, revenue: 300, revenueSq: 90_000 });
    });

    describe('purgeOldData', () => {
      const DAY = 86_400_000;
      const at = (days: number) => new Date(Date.now() + days * DAY);
      const ev = (type: EventType, metadata: Record<string, unknown> = {}) =>
        r.recordEvent({ type, customerId: 'guest', customerName: 'Purge Test', sessionId: 'sess_purge', metadata });
      const ids = async () => new Set((await r.getEventsAfter(0, 1_000_000)).map((e) => e.id));

      it('drops simulated events after 7 days and other events after 90', async () => {
        const sim = await ev('PRODUCT_VIEWED', { simulated: true });
        const real = await ev('PRODUCT_VIEWED');
        await r.purgeOldData(at(6));
        expect((await ids()).has(sim.id)).toBe(true);
        const before = (await ids()).size;
        const counts = await r.purgeOldData(at(8));
        expect((await ids()).has(sim.id)).toBe(false);
        expect(counts.simulatedEvents).toBeGreaterThanOrEqual(1);
        expect(before - (await ids()).size).toBe(counts.simulatedEvents + counts.oldEvents);
        await r.purgeOldData(at(89));
        expect((await ids()).has(real.id)).toBe(true);
        const counts91 = await r.purgeOldData(at(91));
        expect((await ids()).has(real.id)).toBe(false);
        expect(counts91.oldEvents).toBeGreaterThanOrEqual(1);
      });

      it('keeps money and experiment events forever, even simulated ones', async () => {
        const kept = await Promise.all([
          ev('ORDER_COMPLETED'),
          ev('EXPERIMENT_EXPOSED', { experimentId: 'exp_old', arm: 'holdout' }),
          ev('PAYMENT_CAPTURED', { simulated: true }),
        ]);
        await r.purgeOldData(at(400));
        const left = await ids();
        for (const e of kept) expect(left.has(e.id), e.type).toBe(true);
      });

      it('forgets webhook ids after 30 days and rate-limit windows after 1 day', async () => {
        await r.markWebhookEventProcessed('evt_purge');
        await r.takeToken('contract:purge', 1, 60);
        await r.purgeOldData(at(0.5));
        expect((await r.takeToken('contract:purge', 1, 60)).ok).toBe(false);
        const counts29 = await r.purgeOldData(at(29));
        expect(await r.hasProcessedWebhookEvent('evt_purge')).toBe(true);
        expect(counts29.rateLimitWindows).toBeGreaterThanOrEqual(1);
        const counts = await r.purgeOldData(at(31));
        expect(await r.hasProcessedWebhookEvent('evt_purge')).toBe(false);
        expect(counts.webhookIds).toBeGreaterThanOrEqual(1);
        expect((await r.takeToken('contract:purge', 1, 60)).ok).toBe(true);
      });
    });

    it('getSettings fills defaults for fields missing from stored settings', async () => {
      await r.updateSettings({ experiment: undefined, abandonAfterMinutes: undefined } as unknown as Partial<SystemSettings>);
      const s = await r.getSettings();
      expect(s.experiment).toEqual({ id: 'exp_1', holdoutPercent: 20, startedAt: '2026-12-09T00:00:00.000Z' });
      expect(s.abandonAfterMinutes).toBe(30);
    });
  });
}
