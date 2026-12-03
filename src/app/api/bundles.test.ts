import { beforeEach, describe, expect, it } from 'vitest';
import { store } from '@/lib/db/store';
import { POST as postBundle } from '@/app/api/bundles/route';
import { priceCart } from '@/server/pricing';

const send = (body: unknown) =>
  new Request('http://localhost/api/bundles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => store.resetDemoData());

describe('POST /api/bundles', () => {
  it('logs a verifiable bundle action and quotes the server price', async () => {
    const res = await postBundle(send({ productId: 'prod_1', sessionId: 'sess_12345678' }));
    expect(res.status).toBe(200);
    const data = (await res.json()).data;

    const action = store.getActionById(data.actionId)!;
    expect(action.actionType).toBe('bundle_recommendation');
    expect(action.metadata.primaryProductId).toBe('prod_1');
    expect(action.metadata.productIds).toEqual(['prod_1', ...data.companions.map((p: { id: string }) => p.id)]);

    const lines = action.metadata.productIds!.map((productId: string) => ({
      productId,
      quantity: 1,
      bundleActionId: data.actionId,
    }));
    const priced = priceCart(lines, {
      getProduct: (id) => store.getProductById(id),
      getAction: (id) => store.getActionById(id),
    });
    expect(data.bundlePrice).toBe(priced.total);
    expect(data.totalBefore).toBe(priced.subtotal);
    expect(data.bundlePrice).toBeLessThan(data.totalBefore);
  });

  it('rejects an unknown product with 400 UNKNOWN_PRODUCT', async () => {
    const res = await postBundle(send({ productId: 'nope', sessionId: 'sess_12345678' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('UNKNOWN_PRODUCT');
  });
});
