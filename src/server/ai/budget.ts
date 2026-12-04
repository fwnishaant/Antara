import 'server-only';

const WINDOW_MS = 60_000;
const DEFAULT_LIMIT = 20;

// Kept on globalThis so every route bundle in the process shares one budget.
const g = globalThis as unknown as { __antaraAiCalls?: number[] };

function limit(): number {
  const n = Number(process.env.GEMINI_MAX_CALLS_PER_MINUTE);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_LIMIT;
}

/**
 * Reserves one Gemini call in a sliding one-minute window. Returns false when the
 * free-tier budget is spent, so the caller answers with rules instead of calling Gemini.
 */
export function takeBudget(now = Date.now()): boolean {
  const recent = (g.__antaraAiCalls ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= limit()) {
    g.__antaraAiCalls = recent;
    return false;
  }
  recent.push(now);
  g.__antaraAiCalls = recent;
  return true;
}

export function resetBudget(): void {
  g.__antaraAiCalls = [];
}
