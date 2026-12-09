import { HttpError, ok, route } from '@/server/http';
import { isCronAuthorized } from '@/server/cron-auth';
import { sweepAbandonedCheckouts } from '@/server/abandoned';

export const dynamic = 'force-dynamic';
// Up to 20 payment-link calls per batch can outlast the default timeout.
export const maxDuration = 60;

/**
 * The abandoned-checkout sweep, called every 10 minutes by .github/workflows/abandoned-sweep.yml
 * with `Authorization: Bearer <CRON_SECRET>`.
 */
export const GET = route(async (req: Request) => {
  if (!isCronAuthorized(req)) throw new HttpError(401, 'UNAUTHORIZED', 'Missing or invalid cron secret');
  return ok(await sweepAbandonedCheckouts());
});
