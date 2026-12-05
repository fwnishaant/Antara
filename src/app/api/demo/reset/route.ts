import { repo } from '@/server/repo';
import { assertSimulatorAvailable } from '@/server/demo';
import { ok, route } from '@/server/http';

export const dynamic = 'force-dynamic';

export const POST = route(async () => {
  assertSimulatorAvailable();
  await repo.resetDemoData();
  return ok({ reset: true });
});
