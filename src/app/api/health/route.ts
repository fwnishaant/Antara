import { NextResponse } from 'next/server';
import { repo } from '@/server/repo';
import { RazorpayService } from '@/lib/razorpay';
import { isDemoEnabled } from '@/server/env';
import { getAiStatus, hasGeminiKey } from '@/server/ai/mode';
import { authState } from '@/server/auth';
import { route } from '@/server/http';
import { enforceRateLimit } from '@/server/rate-limit';

export const dynamic = 'force-dynamic';

/** The store figures read six tables; uptime monitors may call often, so they are reused for 10 s. */
const STORE_CACHE_MS = 10_000;

type StoreFigures = {
  products: number;
  customers: number;
  orders: number;
  agents: number;
  totalRevenue: number;
  aiAttributedRevenue: number;
};
let storeCache: { at: number; value: Promise<StoreFigures> } | null = null;

async function readStore(): Promise<StoreFigures> {
  const analytics = await repo.getAnalytics();
  return {
    products: (await repo.getProducts()).length,
    customers: (await repo.getCustomers()).length,
    orders: (await repo.getOrders()).length,
    agents: (await repo.getAgents()).length,
    totalRevenue: analytics.totalRevenue,
    aiAttributedRevenue: analytics.aiAttributedRevenue,
  };
}

function cachedStore(): Promise<StoreFigures> {
  const now = Date.now();
  if (!storeCache || now - storeCache.at >= STORE_CACHE_MS) {
    const value = readStore();
    // A failed read is not cached: the next call tries again.
    value.catch(() => {
      if (storeCache?.value === value) storeCache = null;
    });
    storeCache = { at: now, value };
  }
  return storeCache.value;
}

export const GET = route(async (req: Request) => {
  await enforceRateLimit(req, 'public');
  const ai = await getAiStatus();

  return NextResponse.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: '1.0.0',
    application: 'ANTARA — Autonomous AI Agentic Commerce Platform',
    mode: {
      demo: isDemoEnabled(),
      ai: ai.live ? 'live' : 'off',
      aiReason: ai.reason,
      aiModel: ai.model,
      razorpayLive: RazorpayService.getMode() === 'live',
      llmConnected: hasGeminiKey(),
      supabaseConnected: repo.kind === 'supabase',
      storage: repo.kind,
      auth: authState(),
    },
    store: await cachedStore(),
  });
});
