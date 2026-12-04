import { z } from 'zod';
import { GrowthAgent } from '@/lib/agents/growthAgent';
import { store } from '@/lib/db/store';
import { HttpError, ok, parseJson, route } from '@/server/http';
import type { CartItem } from '@/types';

export const dynamic = 'force-dynamic';

// The browser sends ids only; products (and prices) are looked up on the server.
const GrowthRequestSchema = z.object({
  customerId: z.string().min(1).max(64).optional(),
  lines: z
    .array(z.object({ productId: z.string().min(1).max(64), quantity: z.number().int().min(1).max(10) }))
    .max(20),
});

export const POST = route(async (req: Request) => {
  const { customerId, lines } = await parseJson(req, GrowthRequestSchema);

  const cartItems: CartItem[] = lines.map((line) => {
    const product = store.getProductById(line.productId);
    if (!product) throw new HttpError(400, 'UNKNOWN_PRODUCT', `Unknown product ${line.productId}`);
    return { product, quantity: line.quantity };
  });

  return ok(await GrowthAgent.evaluateGrowthIntervention(customerId ?? 'guest', cartItems));
});
