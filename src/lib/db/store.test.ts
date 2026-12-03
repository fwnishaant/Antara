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
