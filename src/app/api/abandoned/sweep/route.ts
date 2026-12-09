import { ok, route } from '@/server/http';
import { withRole } from '@/server/auth';
import { sweepAbandonedCheckouts } from '@/server/abandoned';

export const dynamic = 'force-dynamic';

/** The merchant's "Run abandoned-checkout sweep" button: the same sweep the scheduled job runs. */
export const POST = route(withRole('merchant', async (_req: Request) => ok(await sweepAbandonedCheckouts())));
