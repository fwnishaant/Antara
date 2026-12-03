import { store } from '@/lib/db/store';
import { assertSimulatorAvailable } from '@/server/demo';
import { ok, route } from '@/server/http';

export const dynamic = 'force-dynamic';

export const POST = route(async () => {
  assertSimulatorAvailable();
  store.resetDemoData();
  return ok({ reset: true });
});
