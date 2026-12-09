import { z } from 'zod';
import { repo } from '@/server/repo';
import { ok, parseJson, route } from '@/server/http';
import { enforceRateLimit } from '@/server/rate-limit';
import { currentArm } from '@/server/experiment';

export const dynamic = 'force-dynamic';

const ExposureSchema = z.object({ sessionId: z.string().min(8).max(64) }).strict();

/**
 * A shopper session entering the store: tells the browser its arm and records the exposure
 * (the experiment's denominator). The browser calls it once per session per experiment; a repeat
 * is harmless because sessions are counted distinct.
 */
export const POST = route(async (req: Request) => {
  await enforceRateLimit(req, 'exposure');
  const { sessionId } = await parseJson(req, ExposureSchema);
  const { arm, experimentId } = await currentArm(sessionId);
  await repo.recordEvent({ type: 'EXPERIMENT_EXPOSED', customerId: 'guest', sessionId, metadata: { experimentId, arm } });
  return ok({ arm, experimentId });
});
