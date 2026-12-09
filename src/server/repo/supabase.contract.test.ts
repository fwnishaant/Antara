import { describe, vi } from 'vitest';
import { runRepoContract } from '@/server/repo/contract';
import { SupabaseRepo } from '@/server/repo/supabase';

/*
 * Runs the shared Repo contract against the real Supabase project.
 * Opt-in (it WIPES and reseeds the project's data, which is the demo database):
 *   SUPABASE_CONTRACT_TEST=1 npx vitest run src/server/repo/supabase.contract.test.ts
 */
const enabled = process.env.SUPABASE_CONTRACT_TEST === '1';

describe.skipIf(!enabled)('SupabaseRepo (live project)', () => {
  if (!enabled) return;
  // Every call is a network round trip to the hosted project: allow for a slow connection.
  vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
  process.loadEnvFile('.env.local');
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local');
  const repo = new SupabaseRepo(url, key);
  runRepoContract('supabase', async () => repo);
});
