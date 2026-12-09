import 'server-only';
import { HttpError } from '@/server/http';
import { repo } from '@/server/repo';

export type RateLimitGroup = 'ai' | 'checkout' | 'scenario' | 'auth' | 'public' | 'exposure';

/** Requests allowed per client IP per minute, by route group. The Razorpay webhook is never limited. */
export const RATE_LIMITS: Record<RateLimitGroup, number> = {
  ai: 10,
  checkout: 20,
  scenario: 5,
  auth: 10,
  public: 60,
  // Experiment exposure and arm lookups: a real tab needs about one per 10 minutes.
  exposure: 20,
};

const WINDOW_SECONDS = 60;

/** The caller's IP: Vercel puts the real client first in x-forwarded-for. */
export function clientIp(req: Request): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

/**
 * Counts this request against its group's per-IP limit. The counter lives in the database
 * (one shared window for every Vercel instance); over the limit → 429 RATE_LIMITED + Retry-After.
 */
export async function enforceRateLimit(req: Request, group: RateLimitGroup): Promise<void> {
  const { ok, retryAfterSeconds } = await repo.takeToken(`${group}:${clientIp(req)}`, RATE_LIMITS[group], WINDOW_SECONDS);
  if (!ok) {
    throw new HttpError(429, 'RATE_LIMITED', 'Too many requests. Please wait a moment and try again.', {
      'Retry-After': String(retryAfterSeconds),
    });
  }
}
