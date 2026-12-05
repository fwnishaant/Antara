import 'server-only';
import { MemoryRepo } from '@/server/repo/memory';
import type { Repo } from '@/server/repo/types';

export type { Repo } from '@/server/repo/types';

/** Supabase is used only when both its URL and the server-side secret key are set. */
export function supabaseConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
}

/** Memory when forced (tests: ANTARA_STORAGE=memory) or when Supabase keys are missing. */
export function createRepo(env: NodeJS.ProcessEnv = process.env): Repo {
  if (env.ANTARA_STORAGE === 'memory' || !supabaseConfigured(env)) return new MemoryRepo();
  // Wired in Task 5 (SupabaseRepo).
  return new MemoryRepo();
}

// One repo per server process. Cached on globalThis so Next.js dev hot-reload and every
// route bundle share it (the memory repo would otherwise split into several copies).
const g = globalThis as unknown as { __antaraRepo?: Repo };
export const repo: Repo = (g.__antaraRepo ??= createRepo());
