import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Order } from '@/types';

type Store = typeof import('@/lib/db/store').store;

const pendingOrder = (razorpayOrderId: string): Omit<Order, 'id' | 'orderNumber' | 'createdAt'> => ({
  customerId: 'cust_test',
  customerName: 'Test Shopper',
  items: [],
  totalAmount: 100,
  baseAmount: 100,
  aiInfluencedAmount: 0,
  status: 'pending',
  paymentMethod: 'Razorpay UPI',
  isAiAttributed: false,
  razorpayOrderId,
});

describe('store singleton', () => {
  it('returns the same instance after module reload', async () => {
    const a = (await import('@/lib/db/store')).store;
    vi.resetModules();
    const b = (await import('@/lib/db/store')).store;
    expect(b).toBe(a);
  });
});

describe('store orders', () => {
  let store: Store;
  beforeEach(async () => {
    store = (await import('@/lib/db/store')).store;
    store.resetDemoData();
  });

  it('gives orders and payments created in the same millisecond distinct ids', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    const a = store.createOrder(pendingOrder('order_a'));
    const b = store.createOrder(pendingOrder('order_b'));
    expect(a.id).not.toBe(b.id);
    store.updateOrder(a.id, { status: 'completed' });
    expect(store.getOrderById(b.id)?.razorpayOrderId).toBe('order_b');
    expect(store.getOrderById(b.id)?.status).toBe('pending');

    const payment = { orderId: a.id, customerName: 'x', amount: 1, status: 'captured' as const, method: 'card' };
    const p1 = store.recordPayment({ ...payment, razorpayPaymentId: 'p1', razorpayOrderId: 'order_a' });
    const p2 = store.recordPayment({ ...payment, razorpayPaymentId: 'p2', razorpayOrderId: 'order_a' });
    vi.restoreAllMocks();
    expect(p1.id).not.toBe(p2.id);
  });

  it('pending orders do not emit ORDER_COMPLETED', () => {
    const before = store.getEvents().length;
    store.createOrder(pendingOrder('order_x'));
    expect(store.getEvents().length).toBe(before);
    expect(store.getOrderByRazorpayOrderId('order_x')?.status).toBe('pending');
  });

  it('completed orders still emit ORDER_COMPLETED', () => {
    const before = store.getEvents().length;
    store.createOrder({ ...pendingOrder('order_y'), status: 'completed' });
    expect(store.getEvents().length).toBe(before + 1);
    expect(store.getEvents()[0].type).toBe('ORDER_COMPLETED');
  });

  it('finds orders by id and payment link id', () => {
    const o = store.createOrder({ ...pendingOrder('order_z'), paymentLinkId: 'plink_1' });
    expect(store.getOrderById(o.id)?.razorpayOrderId).toBe('order_z');
    expect(store.getOrderByPaymentLinkId('plink_1')?.id).toBe(o.id);
  });

  it('updateOrder merges updates and returns the new order', () => {
    const o = store.createOrder(pendingOrder('order_u'));
    const updated = store.updateOrder(o.id, { status: 'completed' });
    expect(updated.status).toBe('completed');
    expect(store.getOrderById(o.id)?.status).toBe('completed');
  });

  it('updateOrder throws for unknown id', () => {
    expect(() => store.updateOrder('nope', { status: 'completed' })).toThrow('Order not found');
  });

  it('getActionById finds seeded actions', () => {
    const first = store.getActions()[0];
    expect(store.getActionById(first.id)).toBe(first);
    expect(store.getActionById('missing')).toBeUndefined();
  });
});

describe('store customers and webhooks', () => {
  let store: Store;
  beforeEach(async () => {
    store = (await import('@/lib/db/store')).store;
    store.resetDemoData();
  });

  it('webhook event ids are remembered until reset', () => {
    expect(store.hasProcessedWebhookEvent('evt_1')).toBe(false);
    store.markWebhookEventProcessed('evt_1');
    expect(store.hasProcessedWebhookEvent('evt_1')).toBe(true);
    store.resetDemoData();
    expect(store.hasProcessedWebhookEvent('evt_1')).toBe(false);
  });

  it('addCustomer assigns an id and findCustomerByEmail is case-insensitive', () => {
    const { id: _ignored, ...template } = store.getCustomers()[0];
    const c = store.addCustomer({ ...template, email: 'A@B.com' });
    expect(c.id).toMatch(/^cust_/);
    expect(store.findCustomerByEmail('a@b.COM')?.id).toBe(c.id);
  });
});
