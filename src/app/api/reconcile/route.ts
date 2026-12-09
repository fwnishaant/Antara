import { ok, route } from '@/server/http';
import { withRole } from '@/server/auth';
import { reconcilePayments } from '@/server/reconcile';

export const dynamic = 'force-dynamic';
// Up to 20 Razorpay lookups per batch can outlast the default timeout.
export const maxDuration = 60;

/** The merchant's "Reconcile with Razorpay" button: the same run the hourly job does. */
export const POST = route(withRole('merchant', async (_req: Request) => ok(await reconcilePayments())));
