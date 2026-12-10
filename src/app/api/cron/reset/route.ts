import { HttpError, ok, route } from '@/server/http';
import { repo } from '@/server/repo';
import { isCronAuthorized } from '@/server/cron-auth';
import { isDemoEnabled } from '@/server/env';

export const dynamic = 'force-dynamic';

/**
 * Nightly demo reset (Vercel cron, 03:00 IST — see vercel.json). Vercel cron sends a GET with
 * `Authorization: Bearer <CRON_SECRET>`. In demo mode it puts the demo data back (login accounts
 * are untouched). With DEMO_MODE=false the store holds real data, so it never resets; it applies
 * the retention policy instead (see RETENTION in repo/types.ts).
 */
export const GET = route(async (req: Request) => {
  if (!isCronAuthorized(req)) throw new HttpError(401, 'UNAUTHORIZED', 'Missing or invalid cron secret');
  if (!isDemoEnabled()) return ok({ purged: await repo.purgeOldData(new Date()) });
  await repo.resetDemoData();
  return ok({ reset: true });
});
