import { z } from 'zod';
import { store } from '@/lib/db/store';
import { HttpError, ok, parseJson, route } from '@/server/http';

export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

const UpdateCampaignSchema = z
  .object({ status: z.enum(['active', 'paused', 'draft', 'completed']) })
  .strict();

export const PATCH = route(async (req: Request, { params }: Ctx) => {
  const { status } = await parseJson(req, UpdateCampaignSchema);
  if (!store.getCampaigns().some((c) => c.id === params.id)) {
    throw new HttpError(404, 'NOT_FOUND', 'Campaign not found');
  }
  store.updateCampaignStatus(params.id, status);
  return ok(store.getCampaigns().find((c) => c.id === params.id));
});
