import { afterEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/lib/db/store';
import { getAiStatus } from '@/server/ai/mode';
import { GET as getHealth } from '@/app/api/health/route';

afterEach(() => {
  vi.unstubAllEnvs();
  store.resetDemoData();
});

describe('AI mode rule', () => {
  it('starts live when AI_MODE=live and a key is set', () => {
    vi.stubEnv('AI_MODE', 'live');
    vi.stubEnv('GEMINI_API_KEY', 'k');
    store.resetDemoData();
    expect(store.getSettings().aiMode).toBe('live');
    expect(getAiStatus()).toEqual({ live: true, reason: 'live', model: 'gemini-3.5-flash' });
  });

  it('starts switched off when AI_MODE is not live', () => {
    vi.stubEnv('AI_MODE', 'demo');
    vi.stubEnv('GEMINI_API_KEY', 'k');
    store.resetDemoData();
    expect(store.getSettings().aiMode).toBe('demo');
    expect(getAiStatus().reason).toBe('switched_off');
  });

  it('is off when the key is missing even if the switch is live', () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    store.updateSettings({ aiMode: 'live' });
    expect(getAiStatus()).toMatchObject({ live: false, reason: 'no_key' });
  });

  it('treats a whitespace-only key as missing', () => {
    vi.stubEnv('GEMINI_API_KEY', '   ');
    store.updateSettings({ aiMode: 'live' });
    expect(getAiStatus().reason).toBe('no_key');
  });

  it('health reports the effective AI mode, not the env var', async () => {
    vi.stubEnv('AI_MODE', 'live');
    vi.stubEnv('GEMINI_API_KEY', '');
    store.resetDemoData();
    const body = await (await getHealth()).json();
    expect(body.mode.ai).toBe('off');
    expect(body.mode.aiReason).toBe('no_key');
    expect(body.mode.aiModel).toBe('gemini-3.5-flash');

    vi.stubEnv('GEMINI_API_KEY', 'k');
    const live = await (await getHealth()).json();
    expect(live.mode.ai).toBe('live');
  });
});
