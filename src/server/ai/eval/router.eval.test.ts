import { describe, expect, it, vi } from 'vitest';
import { loadEnv } from 'vite';
import { repo } from '@/server/repo';
import { resetBudget } from '@/server/ai/budget';
import { promptVersion } from '@/server/ai/decision';
import { ROUTABLE_CATEGORIES, ROUTER_SYSTEM_PROMPT, routeMessage, rulesRoute, type RouterAnswer } from '@/lib/agents/router';
import { ROUTER_CASES, RULES_BASELINE, type RouterCase } from '@/server/ai/eval/router-cases';

/*
 * Router eval. The rules are scored on every test run (and in CI) and must not drop below the
 * measured baseline. Gemini is scored only on request:
 *   GEMINI_LIVE_TEST=1 npm run eval
 * Gemini's score is reported, not gated: it varies run to run.
 */

const passes = (c: RouterCase, a: RouterAnswer) => a.category === c.category && a.budgetRupees === c.budgetRupees;

function score(answers: RouterAnswer[]) {
  const rows = ROUTER_CASES.map((c, i) => ({
    message: c.message,
    expected: `${c.category}${c.budgetRupees ? ` ₹${c.budgetRupees}` : ''}`,
    got: `${answers[i].category}${answers[i].budgetRupees ? ` ₹${answers[i].budgetRupees}` : ''}`,
    pass: passes(c, answers[i]) ? 'yes' : 'NO',
  }));
  return { rows, accuracy: rows.filter((r) => r.pass === 'yes').length / rows.length };
}

describe('router eval set', () => {
  it('has 30 cases covering every routable category at least twice', () => {
    expect(ROUTER_CASES).toHaveLength(30);
    for (const cat of ROUTABLE_CATEGORIES) expect(ROUTER_CASES.filter((c) => c.category === cat).length, cat).toBeGreaterThanOrEqual(2);
  });

  it('rules: accuracy does not drop below the baseline', () => {
    const { rows, accuracy } = score(ROUTER_CASES.map((c) => rulesRoute(c.message)));
    if (process.env.EVAL_VERBOSE === '1') console.table(rows);
    console.log(`[eval] rules accuracy ${(accuracy * 100).toFixed(1)}% (${Math.round(accuracy * 30)}/30), baseline ${(RULES_BASELINE * 100).toFixed(1)}%`);
    expect(accuracy).toBeGreaterThanOrEqual(RULES_BASELINE);
  });
});

describe.skipIf(process.env.GEMINI_LIVE_TEST !== '1')('router eval: Gemini', () => {
  it('scores Gemini on every case', async () => {
    const env = loadEnv('development', process.cwd(), '');
    if (!env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not set in .env.local');
    vi.stubEnv('GEMINI_API_KEY', env.GEMINI_API_KEY);
    vi.stubEnv('GEMINI_MODEL', env.GEMINI_MODEL ?? '');
    vi.stubEnv('GEMINI_MAX_CALLS_PER_MINUTE', '1000');
    await repo.resetDemoData();
    await repo.updateSettings({ aiMode: 'live' });
    resetBudget();
    const catalog = await repo.getProducts();

    const answers: RouterAnswer[] = [];
    const latencies: number[] = [];
    let fallbacks = 0;
    for (const c of ROUTER_CASES) {
      const d = await routeMessage(c.message, catalog, Date.now() + 15_000);
      if (d.source !== 'llm') fallbacks++;
      answers.push(d.data);
      latencies.push(d.latencyMs);
      await new Promise((r) => setTimeout(r, 4_000)); // stay under the free tier's requests per minute
    }
    const { rows, accuracy } = score(answers);
    latencies.sort((a, b) => a - b);
    console.table(rows);
    console.log(
      `[eval] gemini accuracy ${(accuracy * 100).toFixed(1)}% · prompt ${promptVersion('chat_router', ROUTER_SYSTEM_PROMPT)} · ` +
        `median ${latencies[Math.floor(latencies.length / 2)]} ms · ${fallbacks} answered by rules (model failed or timed out)`,
    );
    vi.unstubAllEnvs();
  }, 300_000);
});
