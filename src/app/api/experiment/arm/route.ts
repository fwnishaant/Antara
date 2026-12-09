import { z } from 'zod';
import { ok, parseJson, route } from '@/server/http';
import { enforceRateLimit } from '@/server/rate-limit';
import { currentArm } from '@/server/experiment';

export const dynamic = 'force-dynamic';

const ArmSchema = z.object({ sessionId: z.string().min(8).max(64) }).strict();

/**
 * This shopper session's arm, without recording an exposure. The AI assistant asks before it shows
 * on pages that do not record exposures, so a holdout shopper never sees it.
 */
export const POST = route(async (req: Request) => {
  await enforceRateLimit(req, 'exposure');
  const { sessionId } = await parseJson(req, ArmSchema);
  return ok(await currentArm(sessionId));
});
