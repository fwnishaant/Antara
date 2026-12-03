import { z } from 'zod';
import { ok, parseJson, route } from '@/server/http';
import { CheckoutCustomerSchema } from '@/server/customers';
import { createCheckout } from '@/server/payments';
import { CartLinesSchema } from '@/server/pricing';

export const dynamic = 'force-dynamic';

const CreateOrderSchema = z.object({
  lines: CartLinesSchema,
  customer: CheckoutCustomerSchema,
});

export const POST = route(async (req: Request) => {
  const input = await parseJson(req, CreateOrderSchema);
  return ok(await createCheckout(input));
});
