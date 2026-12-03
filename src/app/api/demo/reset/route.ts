import { store } from '@/lib/db/store';
import { assertDemoEnabled } from '@/server/demo';
import { ok, route } from '@/server/http';

export const dynamic = 'force-dynamic';

export const POST = route(async () => {
  assertDemoEnabled();
  store.resetDemoData();
  return ok({ reset: true });
});
