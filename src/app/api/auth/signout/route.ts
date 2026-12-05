import { isAuthEnabled } from '@/server/auth';
import { ok, route } from '@/server/http';
import { sessionClient } from '@/server/supabase-clients';

export const dynamic = 'force-dynamic';

export const POST = route(async () => {
  if (isAuthEnabled()) await sessionClient().auth.signOut();
  return ok({ signedOut: true });
});
