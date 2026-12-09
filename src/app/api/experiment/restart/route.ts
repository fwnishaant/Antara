import { z } from 'zod';
import { repo } from '@/server/repo';
import { ok, parseJson, route } from '@/server/http';
import { withRole } from '@/server/auth';
import { buildReport } from '@/server/experiment';

export const dynamic = 'force-dynamic';

const RestartSchema = z.object({ holdoutPercent: z.number().int().min(0).max(50) }).strict();

/** A new experiment id reshuffles every session into new arms and starts the numbers from zero. */
export const POST = route(withRole('merchant', async (req: Request) => {
  const { holdoutPercent } = await parseJson(req, RestartSchema);
  const experiment = { id: `exp_${Date.now().toString(36)}`, holdoutPercent, startedAt: new Date().toISOString(), keyed: true };
  await repo.updateSettings({ experiment });
  return ok(buildReport(await repo.experimentTotals(experiment.id, false), experiment, false));
}));
