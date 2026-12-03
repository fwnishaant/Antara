import { z } from 'zod';
import { store } from '@/lib/db/store';
import { ok, parseJson, route } from '@/server/http';

export const dynamic = 'force-dynamic';

const UpdateSettingsSchema = z
  .object({
    aiMode: z.enum(['demo', 'live']),
    autonomyLevel: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    merchantName: z.string().trim().min(1).max(80),
    storeName: z.string().trim().min(1).max(80),
  })
  .partial()
  .strict();

export const GET = route(async () => ok(store.getSettings()));

export const PATCH = route(async (req: Request) => {
  const updates = await parseJson(req, UpdateSettingsSchema);
  store.updateSettings(updates);
  return ok(store.getSettings());
});
