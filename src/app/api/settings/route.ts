import { z } from 'zod';
import { repo } from '@/server/repo';
import { HttpError, ok, parseJson, route } from '@/server/http';
import { hasGeminiKey } from '@/server/ai/mode';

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

export const GET = route(async () => ok(await repo.getSettings()));

export const PATCH = route(async (req: Request) => {
  const updates = await parseJson(req, UpdateSettingsSchema);
  if (updates.aiMode === 'live' && !hasGeminiKey()) {
    throw new HttpError(409, 'AI_KEY_MISSING', 'Add GEMINI_API_KEY to .env.local and restart the server');
  }
  await repo.updateSettings(updates);
  return ok(await repo.getSettings());
});
