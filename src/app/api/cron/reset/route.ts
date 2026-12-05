import crypto from 'crypto';
import { HttpError, ok, route } from '@/server/http';
import { repo } from '@/server/repo';

export const dynamic = 'force-dynamic';

/** Constant-time check of the Authorization header against `Bearer <CRON_SECRET>`. */
function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // no secret configured: nobody may reset
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(req.headers.get('authorization') ?? '');
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

/**
 * Nightly demo reset (Vercel cron, 03:00 IST — see vercel.json). Vercel cron sends a GET with
 * `Authorization: Bearer <CRON_SECRET>`. Puts the demo data back; login accounts are untouched.
 */
export const GET = route(async (req: Request) => {
  if (!authorized(req)) throw new HttpError(401, 'UNAUTHORIZED', 'Missing or invalid cron secret');
  await repo.resetDemoData();
  return ok({ reset: true });
});
