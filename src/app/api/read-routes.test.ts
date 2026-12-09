import { beforeEach, describe, expect, it } from 'vitest';
import { repo } from '@/server/repo';
import { GET as getProducts } from '@/app/api/products/route';
import { GET as getProduct } from '@/app/api/products/[id]/route';
import { GET as getCustomers } from '@/app/api/customers/route';
import { GET as getOrders } from '@/app/api/orders/route';
import { GET as getPayments } from '@/app/api/payments/route';
import { GET as getCampaigns } from '@/app/api/campaigns/route';
import { GET as getOpportunities } from '@/app/api/opportunities/route';
import { GET as getSettings } from '@/app/api/settings/route';
import { GET as getAgents } from '@/app/api/agents/route';
import { GET as getActivity } from '@/app/api/agents/activity/route';

const req = (path: string) => new Request(`http://localhost${path}`);

beforeEach(async () => {
  await repo.resetDemoData();
});

describe('read routes', () => {
  it('GET /api/products returns every product', async () => {
    const res = await getProducts();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toHaveLength((await repo.getProducts()).length);
  });

  it('GET /api/products/[id] returns the product', async () => {
    const res = await getProduct(req('/api/products/prod_1'), { params: { id: 'prod_1' } });
    expect(res.status).toBe(200);
    expect((await res.json()).data.id).toBe('prod_1');
  });

  it('GET /api/products/[id] returns 404 for unknown ids', async () => {
    const res = await getProduct(req('/api/products/nope'), { params: { id: 'nope' } });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe('NOT_FOUND');
  });

  it('GET /api/customers returns customers and segments', async () => {
    const body = await (await getCustomers()).json();
    expect(body.data.customers).toHaveLength((await repo.getCustomers()).length);
    expect(body.data.segments).toHaveLength((await repo.getSegments()).length);
  });

  it('collection routes return arrays matching the store', async () => {
    expect((await (await getOrders()).json()).data).toHaveLength((await repo.getOrders()).length);
    expect((await (await getPayments()).json()).data).toHaveLength((await repo.getPayments()).length);
    expect((await (await getCampaigns()).json()).data).toHaveLength((await repo.getCampaigns()).length);
    expect((await (await getOpportunities()).json()).data).toHaveLength((await repo.getOpportunities()).length);
    expect((await (await getAgents()).json()).data).toHaveLength((await repo.getAgents()).length);
  });

  it('GET /api/settings returns settings', async () => {
    expect((await (await getSettings()).json()).data).toEqual(await repo.getSettings());
  });

  it('GET /api/agents/activity returns actions and events', async () => {
    const body = await (await getActivity()).json();
    expect(body.data.actions).toHaveLength((await repo.getActions()).length);
    expect(body.data.events).toHaveLength((await repo.getEvents()).length);
  });
});

describe('GET /api/health storage and AI mode', () => {
  it('reports memory storage when Supabase is not in use', async () => {
    const { GET } = await import('@/app/api/health/route');
    const body = await (await GET(new Request('http://localhost/api/health'))).json();
    expect(body.mode.storage).toBe('memory');
  });

  it('reports the effective AI mode, not the AI_MODE env var', async () => {
    const { vi } = await import('vitest');
    vi.stubEnv('AI_MODE', 'live');
    vi.stubEnv('GEMINI_API_KEY', '');
    await repo.resetDemoData();
    const { GET } = await import('@/app/api/health/route');
    const body = await (await GET(new Request('http://localhost/api/health'))).json();
    expect(body.mode.ai).toBe('off');
    expect(body.mode.aiReason).toBe('no_key');
    vi.unstubAllEnvs();
  });
});

describe('GET /api/health auth state', () => {
  it('reports auth as misconfigured when Supabase storage is on but login keys are incomplete', async () => {
    const { vi } = await import('vitest');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'sb_secret_test');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');
    const { GET } = await import('@/app/api/health/route');
    const body = await (await GET(new Request('http://localhost/api/health'))).json();
    expect(body.mode.auth).toBe('misconfigured');
    vi.unstubAllEnvs();
  });
});
