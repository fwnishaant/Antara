import { repo } from '@/server/repo';
import { HttpError, ok, route } from '@/server/http';

export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

/** One AI call (prompt, model output, source) for the Explainability drawer. */
export const GET = route(async (_req: Request, { params }: Ctx) => {
  const log = await repo.getAiLog(params.id);
  if (!log) throw new HttpError(404, 'NOT_FOUND', 'AI log entry not found');
  return ok(log);
});
