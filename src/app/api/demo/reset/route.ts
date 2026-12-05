import { repo } from '@/server/repo';
import { assertSimulatorAvailable } from '@/server/demo';
import { ok, route } from '@/server/http';
import { withRole } from '@/server/auth';

export const dynamic = 'force-dynamic';

export const POST = route(withRole('merchant', async () => {
  assertSimulatorAvailable();
  await repo.resetDemoData();
  return ok({ reset: true });
}));
