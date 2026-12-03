import { z } from 'zod';
import { ok, parseJson, route } from '@/server/http';
import { CheckoutCustomerSchema } from '@/server/customers';
import { createCheckout } from '@/server/payments';

export const dynamic = 'force-dynamic';

// Only ids and quantities are read; any price or amount a client sends is dropped by the schema.
const CreateOrderSchema = z.object({
  lines: z
    .array(
      z.object({
        productId: z.string().min(1).max(64),
        quantity: z.number(),
        bundleActionId: z.string().min(1).max(64).optional(),
      })
    )
    .min(1)
    .max(20),
  customer: CheckoutCustomerSchema,
});

export const POST = route(async (req: Request) => {
  const input = await parseJson(req, CreateOrderSchema);
  return ok(await createCheckout(input));
});
