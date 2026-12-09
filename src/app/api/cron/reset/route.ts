import { HttpError, ok, route } from '@/server/http';
import { repo } from '@/server/repo';
import { isCronAuthorized } from '@/server/cron-auth';

export const dynamic = 'force-dynamic';

/**
 * Nightly demo reset (Vercel cron, 03:00 IST — see vercel.json). Vercel cron sends a GET with
 * `Authorization: Bearer <CRON_SECRET>`. Puts the demo data back; login accounts are untouched.
 */
export const GET = route(async (req: Request) => {
  if (!isCronAuthorized(req)) throw new HttpError(401, 'UNAUTHORIZED', 'Missing or invalid cron secret');
  await repo.resetDemoData();
  return ok({ reset: true });
});
