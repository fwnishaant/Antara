import { z } from 'zod';
import { AgentOrchestrator } from '@/lib/agents/orchestrator';
import { ok, parseJson, route } from '@/server/http';
import { enforceRateLimit } from '@/server/rate-limit';
import { HOLDOUT_ANSWER, isHoldout } from '@/server/experiment';

export const dynamic = 'force-dynamic';

// No customerId: the caller is not authenticated, so a client-sent id would let anyone act on another
// customer's record (for example, flag a failed payment on it). Chat always runs as 'guest'.
const ChatRequestSchema = z.object({
  query: z.string().trim().min(1).max(500),
  sessionId: z.string().min(8).max(64).optional(),
});

export const POST = route(async (req: Request) => {
  await enforceRateLimit(req, 'ai');
  const { query, sessionId } = await parseJson(req, ChatRequestSchema);
  if (await isHoldout(sessionId)) return ok(HOLDOUT_ANSWER);
  return ok(await AgentOrchestrator.orchestrate(query));
});
