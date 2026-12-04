import 'server-only';
import { geminiModel } from '@/server/ai/mode';

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

export type GeminiErrorKind = 'timeout' | 'http_error' | 'network_error' | 'invalid_output';

export class GeminiError extends Error {
  public readonly retryable: boolean;

  constructor(
    public readonly kind: GeminiErrorKind,
    public readonly status: number | null,
    message: string
  ) {
    super(redactKey(message));
    this.name = 'GeminiError';
    this.retryable =
      kind === 'timeout' || kind === 'network_error' || (kind === 'http_error' && status !== null && RETRYABLE_STATUS.has(status));
  }
}

function redactKey(text: string): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  return key ? text.split(key).join('[redacted]') : text;
}

export interface GeminiRequest {
  systemPrompt: string;
  prompt: string;
  jsonSchema: Record<string, unknown>;
  timeoutMs: number;
}

/** One `generateContent` call that must answer with JSON matching `jsonSchema`. */
export async function callGemini(req: GeminiRequest): Promise<{ text: string; model: string }> {
  const model = geminiModel();
  const signal = AbortSignal.timeout(req.timeoutMs);

  let res: Response;
  let body: any;
  try {
    res = await fetch(`${API_BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      // The key travels in a header, never in the URL, so it cannot leak into request logs.
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY?.trim() ?? '' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
          responseJsonSchema: req.jsonSchema,
          thinkingConfig: { thinkingLevel: 'minimal' },
        },
      }),
      signal,
    });
    body = await res.json().catch(() => null);
  } catch (err) {
    const name = (err as { name?: string } | null)?.name;
    if (name === 'TimeoutError' || name === 'AbortError' || signal.aborted) {
      throw new GeminiError('timeout', null, `Gemini did not answer within ${req.timeoutMs} ms`);
    }
    throw new GeminiError('network_error', null, 'Could not reach Gemini');
  }

  if (!res.ok) {
    const detail = typeof body?.error?.message === 'string' ? `: ${body.error.message.slice(0, 200)}` : '';
    throw new GeminiError('http_error', res.status, `Gemini returned HTTP ${res.status}${detail}`);
  }

  const candidate = body?.candidates?.[0];
  const text: unknown = candidate?.content?.parts
    ?.map((p: { text?: string }) => p.text ?? '')
    .join('');
  if (typeof text !== 'string' || text.length === 0) {
    throw new GeminiError('invalid_output', null, 'Gemini returned no answer');
  }
  if (candidate.finishReason !== 'STOP') {
    throw new GeminiError('invalid_output', null, `Gemini stopped early (${candidate.finishReason ?? 'unknown'})`);
  }
  return { text, model };
}
