import crypto from 'crypto';

/** Constant-time check of the Authorization header against `Bearer <CRON_SECRET>`. No secret set: nobody passes. */
export function isCronAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(req.headers.get('authorization') ?? '');
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}
