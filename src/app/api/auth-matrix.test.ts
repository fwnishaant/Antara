import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { auth, type Role } from '@/server/auth';
import * as agents from '@/app/api/agents/route';
import * as activity from '@/app/api/agents/activity/route';
import * as overview from '@/app/api/analytics/overview/route';
import * as insights from '@/app/api/analytics/insights/route';
import * as campaigns from '@/app/api/campaigns/route';
import * as campaign from '@/app/api/campaigns/[id]/route';
import * as customers from '@/app/api/customers/route';
import * as opportunities from '@/app/api/opportunities/route';
import * as orders from '@/app/api/orders/route';
import * as order from '@/app/api/orders/[id]/route';
import * as payments from '@/app/api/payments/route';
import * as aiLog from '@/app/api/ai/logs/[id]/route';
import * as settings from '@/app/api/settings/route';
import * as products from '@/app/api/products/route';
import * as product from '@/app/api/products/[id]/route';
import * as recovery from '@/app/api/ai/recovery/route';
import * as demoReset from '@/app/api/demo/reset/route';
import * as demoRun from '@/app/api/demo/run/route';
import * as health from '@/app/api/health/route';
import * as chat from '@/app/api/ai/chat/route';

type Handler = (req: Request, ctx: { params: { id: string } }) => Promise<Response>;
type Call = () => Promise<Response>;

const req = (method: string, body?: unknown) =>
  new Request('http://localhost/api/x', {
    method,
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.0.0.${Math.floor(Math.random() * 250)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const call = (handler: unknown, method: string, body?: unknown, id = 'x'): Call => () =>
  (handler as Handler)(req(method, body), { params: { id } });

function as(role: Role | null) {
  vi.spyOn(auth, 'currentRole').mockResolvedValue(role);
}

/** A snapshot of everything a merchant action could change. */
async function snapshot() {
  return JSON.stringify([
    await repo.getProducts(),
    await repo.getSettings(),
    await repo.getCampaigns(),
    await repo.getOrders(),
    await repo.getActions(),
  ]);
}

beforeEach(async () => {
  vi.stubEnv('RAZORPAY_KEY_ID', '');
  vi.stubEnv('RAZORPAY_KEY_SECRET', '');
  vi.stubEnv('DEMO_MODE', '');
  vi.stubEnv('GEMINI_API_KEY', '');
  await repo.resetDemoData();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('dashboard reads: viewer and merchant yes, signed out no', () => {
  const reads: Array<[string, () => Promise<Call>]> = [
    ['GET /api/agents', async () => call(agents.GET, 'GET')],
    ['GET /api/agents/activity', async () => call(activity.GET, 'GET')],
    ['GET /api/analytics/overview', async () => call(overview.GET, 'GET')],
    ['GET /api/analytics/insights', async () => call(insights.GET, 'GET')],
    ['GET /api/campaigns', async () => call(campaigns.GET, 'GET')],
    ['GET /api/customers', async () => call(customers.GET, 'GET')],
    ['GET /api/opportunities', async () => call(opportunities.GET, 'GET')],
    ['GET /api/orders', async () => call(orders.GET, 'GET')],
    ['GET /api/payments', async () => call(payments.GET, 'GET')],
    ['GET /api/settings', async () => call(settings.GET, 'GET')],
    [
      'GET /api/ai/logs/[id]',
      async () => {
        await repo.logAiCall({
          id: 'ailog_matrix', aiLogId: 'ailog_matrix', timestamp: new Date().toISOString(), task: 'intent',
          source: 'rules', model: null, fallbackReason: 'ai_off', latencyMs: 1, attempts: 0,
          systemPrompt: 's', prompt: 'p', rawOutput: null, error: null,
        });
        return call(aiLog.GET, 'GET', undefined, 'ailog_matrix');
      },
    ],
  ];

  for (const [name, make] of reads) {
    it(name, async () => {
      const c = await make();
      for (const role of ['viewer', 'merchant'] as const) {
        as(role);
        expect((await c()).status, `${name} as ${role}`).toBe(200);
      }
      as(null);
      const res = await c();
      expect(res.status).toBe(401);
      expect((await res.json()).error.code).toBe('UNAUTHENTICATED');
    });
  }
});

describe('merchant writes: merchant yes, viewer 403 with nothing changed, signed out 401', () => {
  const newProduct = {
    name: 'Matrix Lamp',
    description: 'A lamp',
    price: 999,
    category: 'Home',
    image: 'https://example.com/lamp.png',
    inventory: 5,
  };
  const writes: Array<[string, () => Promise<Call>, number]> = [
    ['POST /api/products', async () => call(products.POST, 'POST', newProduct), 201],
    ['DELETE /api/products/[id]', async () => call(product.DELETE, 'DELETE', undefined, (await repo.getProducts())[0].id), 200],
    ['PATCH /api/settings', async () => call(settings.PATCH, 'PATCH', { merchantName: 'Matrix Store' }), 200],
    ['PATCH /api/campaigns/[id]', async () => call(campaign.PATCH, 'PATCH', { status: 'paused' }, (await repo.getCampaigns())[0].id), 200],
    ['POST /api/ai/recovery', async () => call(recovery.POST, 'POST', { customerId: 'guest', cartValue: 1500 }), 200],
    ['POST /api/demo/reset', async () => call(demoReset.POST, 'POST'), 200],
  ];

  for (const [name, make, okStatus] of writes) {
    it(name, async () => {
      const c = await make();

      as('viewer');
      const before = await snapshot();
      const denied = await c();
      expect(denied.status).toBe(403);
      expect((await denied.json()).error.code).toBe('READ_ONLY_DEMO');
      expect(await snapshot()).toBe(before);

      as(null);
      expect((await c()).status).toBe(401);
      expect(await snapshot()).toBe(before);

      as('merchant');
      expect((await c()).status).toBe(okStatus);
    });
  }
});

describe('storefront stays public', () => {
  it('signed-out visitors can browse, see their order, chat and run a demo scenario', async () => {
    as(null);
    const anOrder = (await repo.getOrders())[0];
    const publicCalls: Array<[string, Call]> = [
      ['GET /api/products', call(products.GET, 'GET')],
      ['GET /api/products/[id]', call(product.GET, 'GET', undefined, (await repo.getProducts())[0].id)],
      ['GET /api/orders/[id]', call(order.GET, 'GET', undefined, anOrder.id)],
      ['GET /api/health', () => (health.GET as unknown as () => Promise<Response>)()],
      ['POST /api/ai/chat', call(chat.POST, 'POST', { query: 'cheapest product' })],
      ['POST /api/demo/run', call(demoRun.POST, 'POST', { scenario: 'growth' })],
    ];
    for (const [name, c] of publicCalls) expect((await c()).status, name).toBe(200);
  });
});
