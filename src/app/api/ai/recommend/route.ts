import { z } from 'zod';
import { RecommendationAgent } from '@/lib/agents/recommendationAgent';
import { ok, parseJson, route } from '@/server/http';
import { enforceRateLimit } from '@/server/rate-limit';

export const dynamic = 'force-dynamic';

const RecommendRequestSchema = z.object({
  customerId: z.string().min(1).max(64).optional(),
  targetCategory: z.string().min(1).max(64).optional(),
  currentProductId: z.string().min(1).max(64).optional(),
});

export const POST = route(async (req: Request) => {
  await enforceRateLimit(req, 'ai');
  const { customerId, targetCategory, currentProductId } = await parseJson(req, RecommendRequestSchema);
  return ok(await RecommendationAgent.getRecommendations(customerId ?? 'guest', targetCategory, currentProductId));
});
