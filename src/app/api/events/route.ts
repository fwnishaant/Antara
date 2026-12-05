import { z } from 'zod';
import { repo } from '@/server/repo';
import { ok, parseJson, route } from '@/server/http';
import { enforceRateLimit } from '@/server/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * Only behavioural events may come from the browser. Payment and order events are
 * emitted by the server itself, so a client can never forge a sale.
 */
const CLIENT_EVENT_TYPES = [
  'PRODUCT_VIEWED',
  'SEARCH_PERFORMED',
  'PRODUCT_ADDED_TO_CART',
  'CHECKOUT_STARTED',
  'AI_RECOMMENDATION_SHOWN',
  'AI_BUNDLE_ACCEPTED',
] as const;

const metadataValue = z.union([
  z.string().max(500),
  z.number(),
  z.boolean(),
  z.array(z.string().max(100)).max(50),
]);

const ClientEventSchema = z
  .object({
    type: z.enum(CLIENT_EVENT_TYPES),
    sessionId: z.string().min(8).max(64),
    customerId: z.string().min(1).max(64).optional(),
    metadata: z.record(metadataValue).optional(),
  })
  .strict();

export const POST = route(async (req: Request) => {
  await enforceRateLimit(req, 'public');
  const input = await parseJson(req, ClientEventSchema);
  const event = await repo.recordEvent({
    type: input.type,
    sessionId: input.sessionId,
    customerId: input.customerId ?? 'guest',
    metadata: input.metadata ?? {},
  });
  return ok({ id: event.id }, 201);
});
