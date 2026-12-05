import { describe, expect, it, vi } from 'vitest';
import { loadEnv } from 'vite';
import { repo } from '@/server/repo';
import { AgentOrchestrator } from '@/lib/agents/orchestrator';
import { resetBudget } from '@/server/ai/budget';

/**
 * Opt-in check against the real Gemini API (one call, uses the key in .env.local):
 *   GEMINI_LIVE_TEST=1 npx vitest run src/server/ai/live.test.ts
 * Skipped in normal runs and CI, so tests never need network access.
 */
describe.skipIf(process.env.GEMINI_LIVE_TEST !== '1')('Gemini live', () => {
  it('routes a real chat message with Gemini', async () => {
    const env = loadEnv('development', process.cwd(), '');
    if (!env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not set in .env.local');
    vi.stubEnv('GEMINI_API_KEY', env.GEMINI_API_KEY);
    vi.stubEnv('GEMINI_MODEL', env.GEMINI_MODEL ?? '');
    await repo.resetDemoData();
    await repo.updateSettings({ aiMode: 'live' });
    resetBudget();

    const res = await AgentOrchestrator.orchestrate('running shoes under 3k');
    const log = await repo.getAiLog(res.decision.aiLogId);

    expect(log?.error ?? null, `Gemini call failed: ${log?.error}`).toBeNull();
    expect(res.decision.source).toBe('llm');
    expect(res.detectedCategory).toBe('BUDGET_FILTER');
    for (const p of res.dataPayload?.products ?? []) expect(p.price).toBeLessThanOrEqual(3000);
    vi.unstubAllEnvs();
  }, 30_000);
});
