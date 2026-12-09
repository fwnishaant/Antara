import { z } from 'zod';
import { IntentAgent } from '@/lib/agents/intentAgent';
import { ok, parseJson, route } from '@/server/http';
import { enforceRateLimit } from '@/server/rate-limit';
import { HOLDOUT_ANSWER, isHoldout } from '@/server/experiment';

export const dynamic = 'force-dynamic';

const IntentRequestSchema = z.object({
  customerId: z.string().min(1).max(64).optional(),
  searchQuery: z.string().max(300).optional(),
  viewedProductIds: z.array(z.string().max(64)).max(50).optional(),
  sessionId: z.string().min(8).max(64).optional(),
});

export const POST = route(async (req: Request) => {
  await enforceRateLimit(req, 'ai');
  const { customerId, searchQuery, viewedProductIds, sessionId } = await parseJson(req, IntentRequestSchema);
  if (await isHoldout(sessionId)) return ok(HOLDOUT_ANSWER);
  return ok(await IntentAgent.analyzeIntent(customerId ?? 'guest', searchQuery, viewedProductIds ?? []));
});
