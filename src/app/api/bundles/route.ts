import { z } from 'zod';
import { ok, parseJson, route } from '@/server/http';
import { proposeBundle } from '@/server/bundles';

export const dynamic = 'force-dynamic';

const BundleRequestSchema = z
  .object({
    productId: z.string().min(1).max(64),
    sessionId: z.string().min(8).max(64),
    customerId: z.string().min(1).max(64).optional(),
  })
  .strict();

export const POST = route(async (req: Request) => {
  const input = await parseJson(req, BundleRequestSchema);
  return ok(await proposeBundle(input));
});
