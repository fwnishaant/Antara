import { z } from 'zod';
import { assertAuthEnabled, roleForUser } from '@/server/auth';
import { HttpError, ok, parseJson, route } from '@/server/http';
import { sessionClient } from '@/server/supabase-clients';
import { enforceRateLimit } from '@/server/rate-limit';

export const dynamic = 'force-dynamic';

const LoginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(1).max(200),
});

/** Merchant sign-in. The session lives in httpOnly cookies set by @supabase/ssr. */
export const POST = route(async (req: Request) => {
  await enforceRateLimit(req, 'auth');
  assertAuthEnabled();
  const { email, password } = await parseJson(req, LoginSchema);
  const { data, error } = await sessionClient().auth.signInWithPassword({ email, password });
  if (error || !data.user) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  return ok({ role: await roleForUser(data.user.id) });
});
