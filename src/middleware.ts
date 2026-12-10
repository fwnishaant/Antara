import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';

/**
 * Dashboard pages need a signed-in user (merchant or demo viewer). This only redirects; the
 * real permission checks happen in every API route (src/server/auth.ts), so a crafted request
 * cannot skip them. With Supabase not configured (zero-keys local demo) login is off.
 */
export async function middleware(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const usesDatabase = !!url && !!process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!usesDatabase) return NextResponse.next(); // local in-memory demo: no login
  if (!publishableKey) return redirectToLogin(request); // half-configured: fail closed

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        // Keep refreshed session cookies on both the request (for this render) and the response.
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });

  // getClaims() checks the login token's signature locally (ES256 keys, cached), so a dashboard
  // click no longer waits on a round trip to Supabase Auth. It still refreshes an expired session.
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) return redirectToLogin(request);
  return response;
}

function redirectToLogin(request: NextRequest) {
  const login = request.nextUrl.clone();
  login.pathname = '/login';
  login.search = `?next=${encodeURIComponent(request.nextUrl.pathname)}`;
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ['/dashboard/:path*', '/dashboard'],
};
