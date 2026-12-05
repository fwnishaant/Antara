import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { PATCH as patchSettings } from '@/app/api/settings/route';
import { POST as postEvent } from '@/app/api/events/route';
import { POST as postProduct } from '@/app/api/products/route';
import { DELETE as deleteProduct } from '@/app/api/products/[id]/route';
import { PATCH as patchCampaign } from '@/app/api/campaigns/[id]/route';
import { POST as resetDemo } from '@/app/api/demo/reset/route';

const send = (method: string, body: unknown, path = '/api/x') =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const validProduct = {
  name: 'Test Lamp',
  description: 'A lamp',
  price: 1299,
  category: 'Home',
  image: 'https://images.unsplash.com/photo-1',
  inventory: 4,
  tags: ['lamp'],
};

beforeEach(async () => {
  await repo.resetDemoData();
});
afterEach(() => vi.unstubAllEnvs());

describe('PATCH /api/settings', () => {
  it('rejects an unknown aiMode', async () => {
    const res = await patchSettings(send('PATCH', { aiMode: 'x' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('VALIDATION_FAILED');
  });

  it('rejects unknown keys', async () => {
    const res = await patchSettings(send('PATCH', { razorpayConnected: true }));
    expect(res.status).toBe(400);
  });

  it('refuses to switch AI live without a key (409 AI_KEY_MISSING)', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    const res = await patchSettings(send('PATCH', { aiMode: 'live' }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe('AI_KEY_MISSING');
    expect(body.error.message).toContain('GEMINI_API_KEY');
    expect((await repo.getSettings()).aiMode).toBe('demo');
  });

  it('switches AI live when a key is configured, and back off', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'k');
    expect((await patchSettings(send('PATCH', { aiMode: 'live' }))).status).toBe(200);
    expect((await repo.getSettings()).aiMode).toBe('live');
    vi.stubEnv('GEMINI_API_KEY', '');
    expect((await patchSettings(send('PATCH', { aiMode: 'demo' }))).status).toBe(200);
    expect((await repo.getSettings()).aiMode).toBe('demo');
  });

  it('updates the autonomy level on the server', async () => {
    const res = await patchSettings(send('PATCH', { autonomyLevel: 3 }));
    expect(res.status).toBe(200);
    expect((await res.json()).data.autonomyLevel).toBe(3);
    expect((await repo.getSettings()).autonomyLevel).toBe(3);
  });
});

describe('POST /api/events', () => {
  it('refuses server-only event types so clients cannot forge orders', async () => {
    const res = await postEvent(send('POST', { type: 'ORDER_COMPLETED', sessionId: 'sess_12345678' }));
    expect(res.status).toBe(400);
  });

  it('records an allowed client event', async () => {
    const res = await postEvent(
      send('POST', { type: 'PRODUCT_VIEWED', sessionId: 'sess_12345678', metadata: { productId: 'prod_1' } })
    );
    expect(res.status).toBe(201);
    const { id } = (await res.json()).data;
    const first = (await repo.getEvents())[0];
    expect(first.id).toBe(id);
    expect(first.type).toBe('PRODUCT_VIEWED');
    expect(first.customerId).toBe('guest');
  });

  it('rejects a too-short session id', async () => {
    const res = await postEvent(send('POST', { type: 'PRODUCT_VIEWED', sessionId: 'x' }));
    expect(res.status).toBe(400);
  });
});

describe('products mutations', () => {
  it('creates a product with server defaults', async () => {
    const res = await postProduct(send('POST', validProduct));
    expect(res.status).toBe(201);
    const product = (await res.json()).data;
    expect(product.id).toMatch(/^prod_/);
    expect(product.rating).toBe(0);
    expect((await repo.getProductById(product.id))?.name).toBe('Test Lamp');
  });

  it('rejects a negative price', async () => {
    const res = await postProduct(send('POST', { ...validProduct, price: -1 }));
    expect(res.status).toBe(400);
  });

  it('deletes a product and 404s for unknown ids', async () => {
    const ok = await deleteProduct(send('DELETE', undefined), { params: { id: 'prod_1' } });
    expect(ok.status).toBe(200);
    expect(await repo.getProductById('prod_1')).toBeUndefined();
    const missing = await deleteProduct(send('DELETE', undefined), { params: { id: 'nope' } });
    expect(missing.status).toBe(404);
  });
});

describe('PATCH /api/campaigns/[id]', () => {
  it('updates status and 404s for unknown ids', async () => {
    const id = (await repo.getCampaigns())[0].id;
    const res = await patchCampaign(send('PATCH', { status: 'paused' }), { params: { id } });
    expect(res.status).toBe(200);
    expect((await res.json()).data.status).toBe('paused');
    const missing = await patchCampaign(send('PATCH', { status: 'paused' }), { params: { id: 'nope' } });
    expect(missing.status).toBe(404);
  });

  it('rejects an invalid status', async () => {
    const id = (await repo.getCampaigns())[0].id;
    const res = await patchCampaign(send('PATCH', { status: 'deleted' }), { params: { id } });
    expect(res.status).toBe(400);
  });
});

describe('POST /api/demo/reset', () => {
  it('is forbidden when demo mode is disabled', async () => {
    vi.stubEnv('DEMO_MODE', 'false');
    const res = await resetDemo();
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('DEMO_DISABLED');
  });

  it('resets data in demo mode', async () => {
    await repo.updateSettings({ autonomyLevel: 3 });
    const res = await resetDemo();
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ reset: true });
    expect((await repo.getSettings()).autonomyLevel).not.toBe(3);
  });
});
