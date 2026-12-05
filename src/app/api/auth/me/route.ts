import { auth, isAuthEnabled } from '@/server/auth';
import { ok, route } from '@/server/http';

export const dynamic = 'force-dynamic';

/** Who is looking at the dashboard: drives the read-only badge and disabled controls in the UI. */
export const GET = route(async () => ok({ role: await auth.currentRole(), authEnabled: isAuthEnabled() }));
