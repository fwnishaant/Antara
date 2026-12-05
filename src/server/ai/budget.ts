import 'server-only';
import { repo } from '@/server/repo';

const DEFAULT_LIMIT = 20;
const WINDOW_SECONDS = 60;

// Bumped by resetBudget() so tests can start from a fresh budget without touching other counters.
const g = globalThis as unknown as { __antaraBudgetGeneration?: number };

function limit(): number {
  const n = Number(process.env.GEMINI_MAX_CALLS_PER_MINUTE);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_LIMIT;
}

/**
 * Reserves one Gemini request in the current one-minute window. The counter is in the database,
 * so the free-tier budget is shared by every server instance. Returns false when it is spent, and
 * the caller answers with rules instead of calling Gemini.
 */
export async function takeBudget(): Promise<boolean> {
  const key = `gemini:global:${g.__antaraBudgetGeneration ?? 0}`;
  return (await repo.takeToken(key, limit(), WINDOW_SECONDS)).ok;
}

/** Test helper: starts a fresh budget window. */
export function resetBudget(): void {
  g.__antaraBudgetGeneration = (g.__antaraBudgetGeneration ?? 0) + 1;
}
