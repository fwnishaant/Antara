import { z } from 'zod';
import { repo } from '@/server/repo';
import { HttpError, ok, parseJson, route } from '@/server/http';
import { withRole } from '@/server/auth';

export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

const UpdateCampaignSchema = z
  .object({ status: z.enum(['active', 'paused', 'draft', 'completed']) })
  .strict();

export const PATCH = route(withRole('merchant', async (req: Request, { params }: Ctx) => {
  const { status } = await parseJson(req, UpdateCampaignSchema);
  if (!(await repo.getCampaigns()).some((c) => c.id === params.id)) {
    throw new HttpError(404, 'NOT_FOUND', 'Campaign not found');
  }
  await repo.updateCampaignStatus(params.id, status);
  return ok((await repo.getCampaigns()).find((c) => c.id === params.id));
}));
