import { vi } from 'vitest';
import { repo } from '@/server/repo';
import { resetBudget } from '@/server/ai/budget';
import type { MemoryRepo } from '@/server/repo/memory';

/** Every AI call log entry in the (memory) test repo, newest first. */
export const aiLogs = () => (repo as MemoryRepo).listAiLogs();

/** Fresh store with AI switched on and a fake key. Pair with stubGemini(). */
export async function enableLiveAi() {
  vi.stubEnv('GEMINI_API_KEY', 'test-key');
  vi.stubEnv('GEMINI_MODEL', '');
  vi.stubEnv('GEMINI_MAX_CALLS_PER_MINUTE', '1000');
  await repo.resetDemoData();
  await repo.updateSettings({ aiMode: 'live' });
  resetBudget();
}

/** A Gemini `generateContent` success body whose single candidate text is `text`. */
export function geminiBody(text: string, finishReason = 'STOP') {
  return { candidates: [{ content: { parts: [{ text }] }, finishReason }] };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Replies to Gemini calls in order; each entry is a JSON value (model answer) or an HTTP status. */
export function stubGemini(...replies: Array<unknown | { status: number }>) {
  const fetchMock = vi.fn(async (..._args: unknown[]) => {
    const next = replies.length > 1 ? replies.shift() : replies[0];
    if (next && typeof next === 'object' && 'status' in (next as object)) {
      const status = (next as { status: number }).status;
      return jsonResponse({ error: { code: status, message: 'stubbed failure' } }, status);
    }
    return jsonResponse(geminiBody(typeof next === 'string' ? next : JSON.stringify(next)));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** A fetch that never answers until its abort signal fires. */
export function stubGeminiHang() {
  const fetchMock = vi.fn(
    (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new Error('aborted')));
      })
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
