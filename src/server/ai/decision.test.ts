import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { repo } from '@/server/repo';
import { metaOf, promptVersion, runDecision } from '@/server/ai/decision';
import { resetBudget } from '@/server/ai/budget';
import { aiLogs, stubGemini, stubGeminiHang } from '@/server/ai/test-helpers';

const schema = z.object({ n: z.number() }).strict();
const jsonSchema = { type: 'object', properties: { n: { type: 'number' } }, required: ['n'] };
const fallback = () => ({ n: -1 });
const opts = { task: 'intent' as const, systemPrompt: 'sys', prompt: 'user prompt', schema, jsonSchema, fallback };

beforeEach(async () => {
  vi.stubEnv('GEMINI_API_KEY', 'test-key');
  vi.stubEnv('GEMINI_MODEL', '');
  vi.stubEnv('GEMINI_MAX_CALLS_PER_MINUTE', '');
  await repo.resetDemoData();
  await repo.updateSettings({ aiMode: 'live' });
  resetBudget();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('runDecision', () => {
  it('returns the validated model answer with source llm', async () => {
    stubGemini({ n: 3 });
    const d = await runDecision(opts);
    expect(d.data).toEqual({ n: 3 });
    expect(d.source).toBe('llm');
    expect(d.model).toBe('gemini-3.5-flash');
    expect(d.fallbackReason).toBeNull();
    expect(d.attempts).toBe(1);
  });

  it('sends the key in the x-goog-api-key header, never in the URL', async () => {
    const fetchMock = stubGemini({ n: 3 });
    await runDecision(opts);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).not.toContain('test-key');
    expect(String(url)).toContain('/models/gemini-3.5-flash:generateContent');
    expect(new Headers(init.headers).get('x-goog-api-key')).toBe('test-key');
  });

  it('retries a 503 once, then succeeds', async () => {
    const fetchMock = stubGemini({ status: 503 }, { n: 4 });
    const d = await runDecision(opts);
    expect(d.source).toBe('llm');
    expect(d.data).toEqual({ n: 4 });
    expect(d.attempts).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('falls back to rules after two 429s', async () => {
    stubGemini({ status: 429 });
    const d = await runDecision(opts);
    expect(d.source).toBe('rules');
    expect(d.fallbackReason).toBe('http_error');
    expect(d.data).toEqual(fallback());
    expect(d.attempts).toBe(2);
  });

  it('does not retry a 400', async () => {
    const fetchMock = stubGemini({ status: 400 });
    const d = await runDecision(opts);
    expect(d.fallbackReason).toBe('http_error');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back on timeout', async () => {
    stubGeminiHang();
    const started = Date.now();
    const d = await runDecision({ ...opts, timeoutMs: 50, maxAttempts: 1 });
    expect(d.source).toBe('rules');
    expect(d.fallbackReason).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('stops at deadlineAt even when the per-call timeout is longer', async () => {
    const fetchMock = stubGeminiHang();
    const started = Date.now();
    const d = await runDecision({ ...opts, timeoutMs: 8000, maxAttempts: 2, deadlineAt: started + 800 });
    expect(d.source).toBe('rules');
    expect(d.fallbackReason).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(1500);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('skips the call when no time is left before deadlineAt', async () => {
    const fetchMock = stubGemini({ n: 1 });
    const d = await runDecision({ ...opts, deadlineAt: Date.now() + 100 });
    expect(d.source).toBe('rules');
    expect(d.fallbackReason).toBe('timeout');
    expect(d.attempts).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects output that fails the schema', async () => {
    const fetchMock = stubGemini({ n: 'x' });
    const d = await runDecision(opts);
    expect(d.source).toBe('rules');
    expect(d.fallbackReason).toBe('invalid_output');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects output that is not JSON', async () => {
    stubGemini('not json at all');
    const d = await runDecision(opts);
    expect(d.fallbackReason).toBe('invalid_output');
  });

  it('does not call Gemini when the switch is off', async () => {
    const fetchMock = stubGemini({ n: 3 });
    await repo.updateSettings({ aiMode: 'demo' });
    const d = await runDecision(opts);
    expect(d.source).toBe('rules');
    expect(d.fallbackReason).toBe('ai_off');
    expect(d.model).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not call Gemini when the key is missing', async () => {
    const fetchMock = stubGemini({ n: 3 });
    vi.stubEnv('GEMINI_API_KEY', '');
    const d = await runDecision(opts);
    expect(d.fallbackReason).toBe('no_key');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stops calling Gemini once the per-minute budget is spent', async () => {
    vi.stubEnv('GEMINI_MAX_CALLS_PER_MINUTE', '2');
    const fetchMock = stubGemini({ n: 3 });
    await runDecision(opts);
    await runDecision(opts);
    const third = await runDecision(opts);
    expect(third.source).toBe('rules');
    expect(third.fallbackReason).toBe('budget_exceeded');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('a retry takes a second budget token', async () => {
    vi.stubEnv('GEMINI_MAX_CALLS_PER_MINUTE', '1');
    const fetchMock = stubGemini({ status: 503 }, { n: 5 });
    const d = await runDecision(opts);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(d.source).toBe('rules');
    expect(d.fallbackReason).toBe('budget_exceeded');
    expect(d.attempts).toBe(1);
  });

  it('logs exactly one entry per decision, retrievable by aiLogId', async () => {
    stubGemini({ status: 503 }, { n: 5 });
    const before = aiLogs().length;
    const d = await runDecision(opts);
    expect(aiLogs()).toHaveLength(before + 1);
    const log = await repo.getAiLog(d.aiLogId);
    expect(log).toMatchObject({
      id: d.aiLogId,
      task: 'intent',
      source: 'llm',
      prompt: 'user prompt',
      systemPrompt: 'sys',
      rawOutput: '{"n":5}',
      attempts: 2,
    });
  });

  it('logs rules decisions too, with no model output', async () => {
    await repo.updateSettings({ aiMode: 'demo' });
    const d = await runDecision(opts);
    expect(await repo.getAiLog(d.aiLogId)).toMatchObject({ source: 'rules', fallbackReason: 'ai_off', rawOutput: null });
  });

  it('keeps at most 500 log entries, newest first', async () => {
    await repo.updateSettings({ aiMode: 'demo' });
    let last = '';
    for (let i = 0; i < 505; i++) last = (await runDecision(opts)).aiLogId;
    expect(aiLogs()).toHaveLength(500);
    expect(aiLogs()[0].id).toBe(last);
  });

  it('clears the log when demo data is reset', async () => {
    await repo.updateSettings({ aiMode: 'demo' });
    await runDecision(opts);
    await repo.resetDemoData();
    expect(aiLogs()).toHaveLength(0);
  });

  it('uses GEMINI_MODEL when set', async () => {
    vi.stubEnv('GEMINI_MODEL', 'gemini-3.7-flash');
    const fetchMock = stubGemini({ n: 1 });
    const d = await runDecision(opts);
    expect(d.model).toBe('gemini-3.7-flash');
    expect(String(fetchMock.mock.calls[0][0])).toContain('/models/gemini-3.7-flash:generateContent');
  });
});

describe('promptVersion', () => {
  it('is 8 hex characters and stable', () => {
    expect(promptVersion('chat_router', 'abc')).toMatch(/^[0-9a-f]{8}$/);
    expect(promptVersion('chat_router', 'abc')).toBe(promptVersion('chat_router', 'abc'));
  });
  it('changes when the prompt changes by one character or the task differs', () => {
    expect(promptVersion('chat_router', 'abc')).not.toBe(promptVersion('chat_router', 'abd'));
    expect(promptVersion('chat_router', 'abc')).not.toBe(promptVersion('intent', 'abc'));
  });
  it('is on the decision, its log entry and the stored meta', async () => {
    await repo.updateSettings({ aiMode: 'demo' });
    const d = await runDecision(opts);
    expect(d.source).toBe('rules');
    expect(d.promptVersion).toBe(promptVersion('intent', 'sys'));
    const log = (await aiLogs()).find((l) => l.id === d.aiLogId);
    expect(log?.promptVersion).toBe(d.promptVersion);
    expect(metaOf(d).promptVersion).toBe(d.promptVersion);
  });
});
