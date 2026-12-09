import { repo } from '@/server/repo';
import { ok, route } from '@/server/http';
import { withRole } from '@/server/auth';
import { assertSimulatorAvailable } from '@/server/demo';
import { SIMULATED_SESSIONS_PER_RUN, generateSyntheticTraffic } from '@/server/experiment-traffic';

export const dynamic = 'force-dynamic';

/** Demo tool: adds labelled synthetic shoppers to the current experiment (excluded from real numbers). */
export const POST = route(withRole('merchant', async (_req: Request) => {
  assertSimulatorAvailable();
  const { experiment } = await repo.getSettings();
  const events = generateSyntheticTraffic(experiment, SIMULATED_SESSIONS_PER_RUN);
  await repo.recordEvents(events);
  return ok({ inserted: events.length });
}));
