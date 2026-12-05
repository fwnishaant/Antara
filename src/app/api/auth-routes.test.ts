import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const signInWithPassword = vi.fn();
const signOut = vi.fn();
vi.mock('@/server/supabase-clients', () => ({
  sessionClient: () => ({ auth: { signInWithPassword, signOut, getUser: vi.fn() } }),
  adminClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: 'viewer' } }) }) }) }),
  }),
}));

import { POST as login } from '@/app/api/auth/login/route';
import { POST as demo } from '@/app/api/auth/demo/route';
import { GET as me } from '@/app/api/auth/me/route';
import { DEMO_VIEWER_EMAIL } from '@/server/auth';

const DEMO_PASSWORD = 'super-secret-demo-password-123';

const post = (body?: unknown) =>
  new Request('http://localhost/api/auth/x', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.1.0.${Math.floor(Math.random() * 250)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

function enableAuth() {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'sb_publishable_test');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'sb_secret_test');
  vi.stubEnv('DEMO_VIEWER_PASSWORD', DEMO_PASSWORD);
}

beforeEach(() => {
  signInWithPassword.mockReset();
  signOut.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('auth routes', () => {
  it('me reports authEnabled false without keys (everyone is the merchant locally)', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    const body = await (await me()).json();
    expect(body.data).toEqual({ role: 'merchant', authEnabled: false });
  });

  it('login and demo answer 404 AUTH_DISABLED without keys', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    expect((await login(post({ email: 'a@b.co', password: 'x' }))).status).toBe(404);
    expect((await demo(post())).status).toBe(404);
  });

  it('login rejects a missing password with 400', async () => {
    enableAuth();
    const res = await login(post({ email: 'owner@example.com' }));
    expect(res.status).toBe(400);
    expect(signInWithPassword).not.toHaveBeenCalled();
  });

  it('login answers 401 INVALID_CREDENTIALS for a wrong password', async () => {
    enableAuth();
    signInWithPassword.mockResolvedValue({ data: { user: null }, error: { message: 'Invalid login credentials' } });
    const res = await login(post({ email: 'owner@example.com', password: 'wrong-password' }));
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('INVALID_CREDENTIALS');
  });

  it('demo login signs in as the demo viewer and never returns or logs its password', async () => {
    enableAuth();
    signInWithPassword.mockResolvedValue({ data: { user: { id: 'user_demo' } }, error: null });
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'warn')];

    const res = await demo(post());
    const text = await res.text();

    expect(res.status).toBe(200);
    expect(JSON.parse(text).data).toEqual({ role: 'viewer' });
    expect(signInWithPassword).toHaveBeenCalledWith({ email: DEMO_VIEWER_EMAIL, password: DEMO_PASSWORD });
    expect(text).not.toContain(DEMO_PASSWORD);
    for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toContain(DEMO_PASSWORD);
  });

  it('demo login answers 503 when the demo account is not configured', async () => {
    enableAuth();
    vi.stubEnv('DEMO_VIEWER_PASSWORD', '');
    const res = await demo(post());
    expect(res.status).toBe(503);
    expect(signInWithPassword).not.toHaveBeenCalled();
  });
});
