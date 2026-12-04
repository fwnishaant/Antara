import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callGemini, GeminiError } from '@/server/ai/gemini';
import { geminiBody, jsonResponse, stubGemini } from '@/server/ai/test-helpers';

const req = { systemPrompt: 'sys', prompt: 'p', jsonSchema: { type: 'object' }, timeoutMs: 1000 };

beforeEach(() => vi.stubEnv('GEMINI_API_KEY', 'test-key-123'));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function errorOf(p: Promise<unknown>): Promise<GeminiError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(GeminiError);
    return err as GeminiError;
  }
  throw new Error('expected callGemini to throw');
}

describe('callGemini', () => {
  it('sends system instruction, prompt and the JSON generation config', async () => {
    const fetchMock = stubGemini({ ok: true });
    const res = await callGemini(req);
    expect(res).toEqual({ text: '{"ok":true}', model: 'gemini-3.5-flash' });
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body.systemInstruction.parts[0].text).toBe('sys');
    expect(body.contents[0].parts[0].text).toBe('p');
    expect(body.generationConfig).toMatchObject({
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseJsonSchema: { type: 'object' },
      thinkingConfig: { thinkingLevel: 'minimal' },
    });
  });

  it('throws invalid_output when finishReason is MAX_TOKENS', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(geminiBody('{"a"', 'MAX_TOKENS'))));
    const err = await errorOf(callGemini(req));
    expect(err.kind).toBe('invalid_output');
    expect(err.retryable).toBe(false);
  });

  it('throws invalid_output when there is no candidate', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ candidates: [] })));
    expect((await errorOf(callGemini(req))).kind).toBe('invalid_output');
  });

  it('marks 400 and 403 as not retryable, 429 and 503 as retryable', async () => {
    for (const [status, retryable] of [[400, false], [403, false], [429, true], [503, true]] as const) {
      stubGemini({ status });
      const err = await errorOf(callGemini(req));
      expect(err.kind).toBe('http_error');
      expect(err.status).toBe(status);
      expect(err.retryable).toBe(retryable);
    }
  });

  it('marks a network failure as retryable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    const err = await errorOf(callGemini(req));
    expect(err.kind).toBe('network_error');
    expect(err.retryable).toBe(true);
  });

  it('never includes the key in error messages', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: { message: 'bad key test-key-123' } }, 400)));
    const err = await errorOf(callGemini(req));
    expect(err.message).not.toContain('test-key-123');
  });
});
