import { beforeEach, describe, expect, it } from 'vitest';
import { store } from '@/lib/db/store';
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

beforeEach(() => store.resetDemoData());

describe('read routes', () => {
  it('GET /api/products returns every product', async () => {
    const res = await getProducts();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toHaveLength(store.getProducts().length);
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
    expect(body.data.customers).toHaveLength(store.getCustomers().length);
    expect(body.data.segments).toHaveLength(store.getSegments().length);
  });

  it('collection routes return arrays matching the store', async () => {
    expect((await (await getOrders()).json()).data).toHaveLength(store.getOrders().length);
    expect((await (await getPayments()).json()).data).toHaveLength(store.getPayments().length);
    expect((await (await getCampaigns()).json()).data).toHaveLength(store.getCampaigns().length);
    expect((await (await getOpportunities()).json()).data).toHaveLength(store.getOpportunities().length);
    expect((await (await getAgents()).json()).data).toHaveLength(store.getAgents().length);
  });

  it('GET /api/settings returns settings', async () => {
    expect((await (await getSettings()).json()).data).toEqual(store.getSettings());
  });

  it('GET /api/agents/activity returns actions and events', async () => {
    const body = await (await getActivity()).json();
    expect(body.data.actions).toHaveLength(store.getActions().length);
    expect(body.data.events).toHaveLength(store.getEvents().length);
  });
});
