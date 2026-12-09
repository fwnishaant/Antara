import { repo } from '@/server/repo';
import { ok, route } from '@/server/http';
import { withRole } from '@/server/auth';
import { buildReport } from '@/server/experiment';

export const dynamic = 'force-dynamic';

/** The holdout experiment's report. Simulated traffic counts only with ?includeSimulated=true. */
export const GET = route(withRole('viewer', async (req: Request) => {
  const includeSimulated = new URL(req.url).searchParams.get('includeSimulated') === 'true';
  const { experiment } = await repo.getSettings();
  const totals = await repo.experimentTotals(experiment.id, includeSimulated);
  return ok(buildReport(totals, experiment, includeSimulated));
}));
