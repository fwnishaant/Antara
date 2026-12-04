import { z } from 'zod';
import { AgentOrchestrator } from '@/lib/agents/orchestrator';
import { ok, parseJson, route } from '@/server/http';

export const dynamic = 'force-dynamic';

const ChatRequestSchema = z.object({
  query: z.string().trim().min(1).max(500),
  customerId: z.string().min(1).max(64).optional(),
});

export const POST = route(async (req: Request) => {
  const { query, customerId } = await parseJson(req, ChatRequestSchema);
  return ok(await AgentOrchestrator.orchestrate(query, customerId ?? 'guest'));
});
