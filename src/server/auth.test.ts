import { afterEach, describe, expect, it, vi } from 'vitest';
import { auth, isAuthEnabled, requireRole } from '@/server/auth';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('requireRole', () => {
  it('allows viewers and merchants to read', async () => {
    for (const role of ['viewer', 'merchant'] as const) {
      vi.spyOn(auth, 'currentRole').mockResolvedValue(role);
      await expect(requireRole('viewer')).resolves.toBe(role);
    }
  });

  it('rejects a viewer on a merchant action with 403 READ_ONLY_DEMO', async () => {
    vi.spyOn(auth, 'currentRole').mockResolvedValue('viewer');
    await expect(requireRole('merchant')).rejects.toMatchObject({ status: 403, code: 'READ_ONLY_DEMO' });
  });

  it('rejects a signed-out visitor with 401 UNAUTHENTICATED', async () => {
    vi.spyOn(auth, 'currentRole').mockResolvedValue(null);
    await expect(requireRole('viewer')).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
  });
});

describe('auth configuration', () => {
  it('is disabled unless the Supabase URL, publishable key and secret key are all set', () => {
    expect(isAuthEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(
      isAuthEnabled({ NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 's' } as unknown as NodeJS.ProcessEnv)
    ).toBe(false);
    expect(
      isAuthEnabled({
        NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 's',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'p',
      } as unknown as NodeJS.ProcessEnv)
    ).toBe(true);
  });

  it('treats everyone as the merchant when auth is disabled (zero-keys local demo)', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    await expect(auth.currentRole()).resolves.toBe('merchant');
  });
});

describe('fail closed on a half-configured deployment', () => {
  it('nobody is let in when the database is Supabase but the publishable key is missing', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'sb_secret_test');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');
    await expect(auth.currentRole()).resolves.toBeNull();
    await expect(requireRole('viewer')).rejects.toMatchObject({ status: 401 });
  });
});
