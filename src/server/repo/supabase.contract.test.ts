import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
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

  it('purge_old_data survives an event with an impossible date and leaves it alone', async () => {
    const db = createClient(url, key, { auth: { persistSession: false } });
    const id = `evt_bad_date_${Date.now()}`;
    const data = { id, type: 'PRODUCT_VIEWED', timestamp: '2026-02-30T00:00:00.000Z', customerId: 'guest', sessionId: 's', metadata: {} };
    const ins = await db.from('events').insert({ id, data });
    expect(ins.error).toBeNull();
    try {
      await expect(repo.purgeOldData(new Date(Date.now() + 400 * 86_400_000))).resolves.toBeTruthy();
      const left = await db.from('events').select('id').eq('id', id);
      expect(left.data).toHaveLength(1);
    } finally {
      await db.from('events').delete().eq('id', id);
    }
  });
});
