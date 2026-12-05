import 'server-only';
import { HttpError } from '@/server/http';
import { adminClient, sessionClient } from '@/server/supabase-clients';

export type Role = 'merchant' | 'viewer';

/** The shared read-only account behind the "Try the demo" button. Its password stays in server env. */
export const DEMO_VIEWER_EMAIL = 'demo-viewer@antara.demo';

/** Login is on only when Supabase is fully configured (URL, publishable key and secret key). */
export function isAuthEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.NEXT_PUBLIC_SUPABASE_URL && env.NEXT_PUBLIC_SUPABASE_ANON_KEY && env.SUPABASE_SERVICE_ROLE_KEY);
}

export const auth = {
  /**
   * The signed-in visitor's role, or null when signed out.
   * Auth disabled (zero-keys local demo) → everyone is the merchant.
   * Signed in without a profiles row → 'viewer' (least privilege).
   */
  async currentRole(): Promise<Role | null> {
    if (!isAuthEnabled()) return 'merchant';
    // getUser() re-checks the token with Supabase; getSession() would trust the cookie as-is.
    const { data, error } = await sessionClient().auth.getUser();
    if (error || !data.user) return null;
    return roleForUser(data.user.id);
  },
};

/** The user's dashboard role from the profiles table; no row means 'viewer' (least privilege). */
export async function roleForUser(userId: string): Promise<Role> {
  const { data: profile } = await adminClient().from('profiles').select('role').eq('user_id', userId).maybeSingle();
  return profile?.role === 'merchant' ? 'merchant' : 'viewer';
}

/** Throws 404 AUTH_DISABLED for login routes when Supabase is not configured. */
export function assertAuthEnabled(): void {
  if (!isAuthEnabled()) throw new HttpError(404, 'AUTH_DISABLED', 'Login is off: Supabase is not configured');
}

/** Throws 401 when signed out and 403 when a viewer tries a merchant action. Returns the role. */
export async function requireRole(min: Role): Promise<Role> {
  const role = await auth.currentRole();
  if (!role) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to use the merchant dashboard');
  if (min === 'merchant' && role !== 'merchant') {
    throw new HttpError(403, 'READ_ONLY_DEMO', 'This is a read-only demo account');
  }
  return role;
}

/** Wraps a route handler so the role check runs before anything else (including body parsing). */
export function withRole<A extends unknown[], R>(min: Role, handler: (...args: A) => Promise<R>) {
  return async (...args: A): Promise<R> => {
    await requireRole(min);
    return handler(...args);
  };
}
