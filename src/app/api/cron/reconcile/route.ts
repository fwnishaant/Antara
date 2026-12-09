import { HttpError, ok, route } from '@/server/http';
import { isCronAuthorized } from '@/server/cron-auth';
import { reconcilePayments } from '@/server/reconcile';

export const dynamic = 'force-dynamic';
// Up to 20 Razorpay lookups per batch can outlast the default timeout.
export const maxDuration = 60;

/**
 * Payment reconciliation, called hourly by .github/workflows/reconcile.yml with
 * `Authorization: Bearer <CRON_SECRET>`.
 */
export const GET = route(async (req: Request) => {
  if (!isCronAuthorized(req)) throw new HttpError(401, 'UNAUTHORIZED', 'Missing or invalid cron secret');
  return ok(await reconcilePayments());
});
