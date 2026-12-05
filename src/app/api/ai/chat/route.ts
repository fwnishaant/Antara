import { z } from 'zod';
import { AgentOrchestrator } from '@/lib/agents/orchestrator';
import { ok, parseJson, route } from '@/server/http';

export const dynamic = 'force-dynamic';

// No customerId: the caller is not authenticated, so a client-sent id would let anyone act on another
// customer's record (for example, flag a failed payment on it). Chat always runs as 'guest'.
const ChatRequestSchema = z.object({
  query: z.string().trim().min(1).max(500),
});

export const POST = route(async (req: Request) => {
  const { query } = await parseJson(req, ChatRequestSchema);
  return ok(await AgentOrchestrator.orchestrate(query));
});
