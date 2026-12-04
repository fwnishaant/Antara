import { NextResponse } from 'next/server';
import { store } from '@/lib/db/store';
import { RazorpayService } from '@/lib/razorpay';
import { isDemoEnabled } from '@/server/env';
import { getAiStatus, hasGeminiKey } from '@/server/ai/mode';

export const dynamic = 'force-dynamic';

export async function GET() {
  const analytics = store.getAnalytics();
  const ai = getAiStatus();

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
      supabaseConnected: !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
    },
    store: {
      products: store.getProducts().length,
      customers: store.getCustomers().length,
      orders: store.getOrders().length,
      agents: store.getAgents().length,
      totalRevenue: analytics.totalRevenue,
      aiAttributedRevenue: analytics.aiAttributedRevenue,
    },
  });
}
