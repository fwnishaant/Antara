import { auth, authState } from '@/server/auth';
import { ok, route } from '@/server/http';

export const dynamic = 'force-dynamic';

/**
 * Who is viewing the dashboard: drives the read-only badge and disabled controls in the UI.
 * authEnabled is true whenever login is required (including a misconfigured deployment).
 */
export const GET = route(async () => ok({ role: await auth.currentRole(), authEnabled: authState() !== 'disabled' }));
