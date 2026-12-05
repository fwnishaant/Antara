import { assertAuthEnabled, DEMO_VIEWER_EMAIL } from '@/server/auth';
import { HttpError, ok, route } from '@/server/http';
import { sessionClient } from '@/server/supabase-clients';
import { enforceRateLimit } from '@/server/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * "Try the demo": signs the visitor in as the shared read-only viewer. The password is read
 * from server env and used only here, so it never reaches the browser.
 */
export const POST = route(async (req: Request) => {
  await enforceRateLimit(req, 'auth');
  assertAuthEnabled();
  const password = process.env.DEMO_VIEWER_PASSWORD;
  if (!password) throw new HttpError(503, 'DEMO_LOGIN_UNAVAILABLE', 'The demo account is not set up yet');
  const { data, error } = await sessionClient().auth.signInWithPassword({ email: DEMO_VIEWER_EMAIL, password });
  if (error || !data.user) throw new HttpError(503, 'DEMO_LOGIN_UNAVAILABLE', 'The demo account is not set up yet');
  return ok({ role: 'viewer' as const });
});
