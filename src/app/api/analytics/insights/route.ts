import { AnalystAgent } from '@/lib/agents/analystAgent';
import { ok, route } from '@/server/http';
import { withRole } from '@/server/auth';

export const dynamic = 'force-dynamic';

/** Analyst insights: cached for 5 minutes or until orders change, so polling cannot burn the AI quota. */
export const GET = route(withRole('viewer', async () => ok(await AnalystAgent.analyzeMerchantPerformance())));
