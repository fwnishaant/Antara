import { afterEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { getAiStatus } from '@/server/ai/mode';
import { GET as getHealth } from '@/app/api/health/route';

afterEach(async () => {
  vi.unstubAllEnvs();
  await repo.resetDemoData();
});

describe('AI mode rule', () => {
  it('starts live when AI_MODE=live and a key is set', async () => {
    vi.stubEnv('AI_MODE', 'live');
    vi.stubEnv('GEMINI_API_KEY', 'k');
    await repo.resetDemoData();
    expect((await repo.getSettings()).aiMode).toBe('live');
    expect(await getAiStatus()).toEqual({ live: true, reason: 'live', model: 'gemini-3.5-flash' });
  });

  it('starts switched off when AI_MODE is not live', async () => {
    vi.stubEnv('AI_MODE', 'demo');
    vi.stubEnv('GEMINI_API_KEY', 'k');
    await repo.resetDemoData();
    expect((await repo.getSettings()).aiMode).toBe('demo');
    expect((await getAiStatus()).reason).toBe('switched_off');
  });

  it('is off when the key is missing even if the switch is live', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    await repo.updateSettings({ aiMode: 'live' });
    expect(await getAiStatus()).toMatchObject({ live: false, reason: 'no_key' });
  });

  it('treats a whitespace-only key as missing', async () => {
    vi.stubEnv('GEMINI_API_KEY', '   ');
    await repo.updateSettings({ aiMode: 'live' });
    expect((await getAiStatus()).reason).toBe('no_key');
  });

  it('health reports the effective AI mode, not the env var', async () => {
    vi.stubEnv('AI_MODE', 'live');
    vi.stubEnv('GEMINI_API_KEY', '');
    await repo.resetDemoData();
    const body = await (await getHealth(new Request('http://localhost/api/health'))).json();
    expect(body.mode.ai).toBe('off');
    expect(body.mode.aiReason).toBe('no_key');
    expect(body.mode.aiModel).toBe('gemini-3.5-flash');

    vi.stubEnv('GEMINI_API_KEY', 'k');
    const live = await (await getHealth(new Request('http://localhost/api/health'))).json();
    expect(live.mode.ai).toBe('live');
  });
});
