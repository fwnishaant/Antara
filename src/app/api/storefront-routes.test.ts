import { beforeEach, describe, expect, it } from 'vitest';
import { repo } from '@/server/repo';
import { GET as getOrder } from '@/app/api/orders/[id]/route';
import { POST as growthAction } from '@/app/api/ai/growth-action/route';
import { POST as analyzeIntent } from '@/app/api/ai/analyze-intent/route';
import { POST as quote } from '@/app/api/cart/quote/route';

const post = (body: unknown) =>
  new Request('http://localhost/api/x', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(async () => {
  await repo.resetDemoData();
});

describe('GET /api/orders/[id]', () => {
  it('returns an order and 404s for unknown ids', async () => {
    const id = (await repo.getOrders())[0].id;
    const res = await getOrder(new Request('http://localhost'), { params: { id } });
    expect(res.status).toBe(200);
    expect((await res.json()).data.id).toBe(id);

    const missing = await getOrder(new Request('http://localhost'), { params: { id: 'nope' } });
    expect(missing.status).toBe(404);
  });
});

describe('POST /api/cart/quote', () => {
  it('prices lines exactly like checkout does', async () => {
    const res = await quote(post({ lines: [{ productId: 'prod_1', quantity: 2 }] }));
    expect(res.status).toBe(200);
    const data = (await res.json()).data;
    const price = (await repo.getProductById('prod_1'))!.price;
    expect(data.total).toBe(price * 2);
    expect(data.subtotal).toBe(price * 2);
    expect(data.discount).toBe(0);
    expect(data.lines[0]).toEqual({ productId: 'prod_1', quantity: 2, unitPrice: price, lineTotal: price * 2, aiInfluenced: false });
  });

  it('returns pricing errors as 400 with their code', async () => {
    const res = await quote(post({ lines: [{ productId: 'nope', quantity: 1 }] }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('UNKNOWN_PRODUCT');
  });
});

describe('POST /api/ai/growth-action', () => {
  it('builds the cart from server products given only ids', async () => {
    const res = await growthAction(post({ lines: [{ productId: 'prod_1', quantity: 1 }] }) as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.action).toBeTruthy();
    expect(body.data.decision.source).toBe('rules');
  });

  it('rejects unknown products', async () => {
    const res = await growthAction(post({ lines: [{ productId: 'nope', quantity: 1 }] }) as any);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('UNKNOWN_PRODUCT');
  });

  it('does not attribute the request to a hardcoded customer', async () => {
    const before = (await repo.getActions()).length;
    await growthAction(post({ lines: [{ productId: 'prod_1', quantity: 1 }] }) as any);
    const newActions = (await repo.getActions()).slice(0, (await repo.getActions()).length - before);
    expect(newActions.every((a) => a.customerId !== 'cust_1042')).toBe(true);
  });
});

describe('POST /api/ai/analyze-intent', () => {
  it('works for an anonymous shopper', async () => {
    const before = (await repo.getActions()).length;
    const res = await analyzeIntent(post({ searchQuery: 'running shoes', viewedProductIds: ['prod_1'] }) as any);
    expect(res.status).toBe(200);
    expect((await res.json()).data.summary).toBeTruthy();
    const newActions = (await repo.getActions()).slice(0, (await repo.getActions()).length - before);
    expect(newActions.every((a) => a.customerId !== 'cust_1042')).toBe(true);
  });
});
