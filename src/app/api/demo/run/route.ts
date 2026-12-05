import { z } from 'zod';
import { DemoScenarioRunner } from '@/lib/demo/scenario';
import { assertSimulatorAvailable } from '@/server/demo';
import { ok, parseJson, route } from '@/server/http';
import { enforceRateLimit } from '@/server/rate-limit';

export const dynamic = 'force-dynamic';

const RunSchema = z.object({ scenario: z.enum(['growth', 'recovery']) }).strict();

/** Runs a guided scenario on the server and returns its steps for the page to replay. */
export const POST = route(async (req: Request) => {
  await enforceRateLimit(req, 'scenario');
  const { scenario } = await parseJson(req, RunSchema);
  assertSimulatorAvailable();
  const steps =
    scenario === 'growth' ? await DemoScenarioRunner.runGrowthDemo() : await DemoScenarioRunner.runRecoveryDemo();
  return ok({ steps });
});
