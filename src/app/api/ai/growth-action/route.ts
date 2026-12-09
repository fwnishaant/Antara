import { z } from 'zod';
import { GrowthAgent } from '@/lib/agents/growthAgent';
import { repo } from '@/server/repo';
import { HttpError, ok, parseJson, route } from '@/server/http';
import type { CartItem } from '@/types';
import { enforceRateLimit } from '@/server/rate-limit';
import { HOLDOUT_ANSWER, isHoldout } from '@/server/experiment';

export const dynamic = 'force-dynamic';

// The browser sends ids only; products (and prices) are looked up on the server.
const GrowthRequestSchema = z.object({
  customerId: z.string().min(1).max(64).optional(),
  sessionId: z.string().min(8).max(64).optional(),
  lines: z
    .array(z.object({ productId: z.string().min(1).max(64), quantity: z.number().int().min(1).max(10) }))
    .max(20),
});

export const POST = route(async (req: Request) => {
  await enforceRateLimit(req, 'ai');
  const { customerId, lines, sessionId } = await parseJson(req, GrowthRequestSchema);
  if (await isHoldout(sessionId)) return ok(HOLDOUT_ANSWER);

  const catalog = new Map((await repo.getProducts()).map((p) => [p.id, p]));
  const cartItems: CartItem[] = lines.map((line) => {
    const product = catalog.get(line.productId);
    if (!product) throw new HttpError(400, 'UNKNOWN_PRODUCT', `Unknown product ${line.productId}`);
    return { product, quantity: line.quantity };
  });

  return ok(await GrowthAgent.evaluateGrowthIntervention(customerId ?? 'guest', cartItems));
});
