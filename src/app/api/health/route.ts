import { NextResponse } from 'next/server';
import { repo } from '@/server/repo';
import { RazorpayService } from '@/lib/razorpay';
import { isDemoEnabled } from '@/server/env';
import { getAiStatus, hasGeminiKey } from '@/server/ai/mode';

export const dynamic = 'force-dynamic';

export async function GET() {
  const analytics = await repo.getAnalytics();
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
      supabaseConnected: !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
    },
    store: {
      products: (await repo.getProducts()).length,
      customers: (await repo.getCustomers()).length,
      orders: (await repo.getOrders()).length,
      agents: (await repo.getAgents()).length,
      totalRevenue: analytics.totalRevenue,
      aiAttributedRevenue: analytics.aiAttributedRevenue,
    },
  });
}
