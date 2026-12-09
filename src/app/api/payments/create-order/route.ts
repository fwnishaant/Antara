import { z } from 'zod';
import { ok, parseJson, route } from '@/server/http';
import { CheckoutCustomerSchema } from '@/server/customers';
import { createCheckout } from '@/server/payments';
import { CartLinesSchema } from '@/server/pricing';
import { enforceRateLimit } from '@/server/rate-limit';

export const dynamic = 'force-dynamic';

const CreateOrderSchema = z.object({
  lines: CartLinesSchema,
  customer: CheckoutCustomerSchema,
  sessionId: z.string().min(8).max(64).optional(),
});

export const POST = route(async (req: Request) => {
  await enforceRateLimit(req, 'checkout');
  const input = await parseJson(req, CreateOrderSchema);
  return ok(await createCheckout(input));
});
