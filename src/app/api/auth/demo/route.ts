import { assertAuthEnabled, DEMO_VIEWER_EMAIL } from '@/server/auth';
import { HttpError, ok, route } from '@/server/http';
import { sessionClient } from '@/server/supabase-clients';
import { enforceRateLimit } from '@/server/rate-limit';

export const dynamic = 'force-dynamic';

/** The first reads the dashboard makes after sign-in (see src/lib/api/prefetch.ts). */
const DASHBOARD_READS = ['/api/analytics/overview', '/api/agents/activity', '/api/opportunities'];

/**
 * Warm-up ping: the login page calls this on load, which boots this function (so the sign-in
 * skips a cold start) and, from here, the dashboard's first read routes. Signed out, those
 * answer 401 without touching data; only the start-up matters. Done server-side so the
 * visitor's console shows no failed requests.
 */
export async function GET(req: Request) {
  const origin = new URL(req.url).origin;
  await Promise.allSettled(
    DASHBOARD_READS.map((p) => fetch(origin + p, { cache: 'no-store', signal: AbortSignal.timeout(5000) })),
  );
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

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
