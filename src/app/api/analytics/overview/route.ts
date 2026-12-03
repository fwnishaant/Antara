import { store } from '@/lib/db/store';
import { AnalystAgent } from '@/lib/agents/analystAgent';
import { ok, route } from '@/server/http';

export const dynamic = 'force-dynamic';

export const GET = route(async () => {
  const analytics = store.getAnalytics();
  const insights = await AnalystAgent.analyzeMerchantPerformance();
  return ok({ analytics, insights });
});
