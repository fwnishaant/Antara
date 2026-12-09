import { z } from 'zod';
import { ok, parseJson, route } from '@/server/http';
import { proposeBundle } from '@/server/bundles';
import { enforceRateLimit } from '@/server/rate-limit';
import { HOLDOUT_ANSWER, isHoldout } from '@/server/experiment';

export const dynamic = 'force-dynamic';

const BundleRequestSchema = z
  .object({
    productId: z.string().min(1).max(64),
    sessionId: z.string().min(8).max(64),
    customerId: z.string().min(1).max(64).optional(),
  })
  .strict();

export const POST = route(async (req: Request) => {
  await enforceRateLimit(req, 'public');
  const input = await parseJson(req, BundleRequestSchema);
  if (await isHoldout(input.sessionId)) return ok(HOLDOUT_ANSWER);
  return ok(await proposeBundle(input));
});
