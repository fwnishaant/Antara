import { AnalystAgent } from '@/lib/agents/analystAgent';
import { ok, route } from '@/server/http';

export const dynamic = 'force-dynamic';

/** Analyst insights: cached for 5 minutes or until orders change, so polling cannot burn the AI quota. */
export const GET = route(async () => ok(await AnalystAgent.analyzeMerchantPerformance()));
