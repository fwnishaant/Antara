import 'server-only';
import { createHash } from 'node:crypto';
import type { z } from 'zod';
import { repo } from '@/server/repo';
import { uniqueId } from '@/server/repo/ids';
import { callGemini, GeminiError } from '@/server/ai/gemini';
import { takeBudget } from '@/server/ai/budget';
import { getAiStatus } from '@/server/ai/mode';
import type { AiTask, Decision, DecisionMeta, FallbackReason } from '@/server/ai/types';

const RETRY_DELAY_MS = 400;
/** Below this much time before a deadline, a Gemini call is not worth starting. */
const MIN_CALL_MS = 500;
const LOG_TEXT_LIMIT = 4000;

export interface DecisionRequest<T> {
  task: AiTask;
  systemPrompt: string;
  prompt: string;
  /** Validates the model's JSON. Anything it rejects counts as a failed call. */
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  /** The same contract as JSON Schema, sent to Gemini to constrain its output. */
  jsonSchema: Record<string, unknown>;
  /** The built-in rules answer, used whenever the model is off, failing or invalid. */
  fallback: () => T;
  timeoutMs?: number;
  maxAttempts?: number;
  /** Epoch ms by which the whole decision must be done (for example, one chat message's time limit). */
  deadlineAt?: number;
}

const clip = (text: string) => (text.length > LOG_TEXT_LIMIT ? `${text.slice(0, LOG_TEXT_LIMIT)}…` : text);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Which version of a task's instructions made a decision: the first 8 hex characters of the
 * SHA-256 of the task and its system prompt. Computed, so editing a prompt can't forget to bump
 * it. The message and catalog are data, not instructions, so they are not part of it.
 */
export function promptVersion(task: AiTask, systemPrompt: string): string {
  return createHash('sha256').update(`${task}
${systemPrompt}`).digest('hex').slice(0, 8);
}

/**
 * Asks Gemini for a decision that must match `schema`, and falls back to the rules answer
 * when AI is off, over budget, failing or invalid. Every call is logged exactly once.
 */
export async function runDecision<T>(req: DecisionRequest<T>): Promise<Decision<T>> {
  const started = Date.now();
  const version = promptVersion(req.task, req.systemPrompt);
  const status = await getAiStatus();
  const maxAttempts = Math.max(1, req.maxAttempts ?? 2);

  let attempts = 0;
  let rawOutput: string | null = null;
  let error: string | null = null;
  let fallbackReason: FallbackReason | null = null;
  let modelAnswer: { value: T } | null = null;
  const timeLeft = () => (req.deadlineAt === undefined ? Infinity : req.deadlineAt - Date.now());

  if (!status.live) {
    fallbackReason = status.reason === 'no_key' ? 'no_key' : 'ai_off';
  } else if (timeLeft() < MIN_CALL_MS) {
    fallbackReason = 'timeout';
    error = 'No time left before the request deadline';
  } else if (!(await takeBudget())) {
    fallbackReason = 'budget_exceeded';
  } else {
    while (attempts < maxAttempts) {
      attempts++;
      try {
        const res = await callGemini({
          systemPrompt: req.systemPrompt,
          prompt: req.prompt,
          jsonSchema: req.jsonSchema,
          timeoutMs: Math.min(req.timeoutMs ?? 8000, timeLeft()),
        });
        rawOutput = res.text;
        const parsed = req.schema.safeParse(parseJson(res.text));
        if (parsed.success) {
          modelAnswer = { value: parsed.data };
        } else {
          const issue = parsed.error.issues[0];
          fallbackReason = 'invalid_output';
          error = `Model answer failed validation${issue ? ` at ${issue.path.join('.') || '(root)'}: ${issue.message}` : ''}`;
        }
        break;
      } catch (err) {
        const gErr = err instanceof GeminiError ? err : new GeminiError('network_error', null, 'Unexpected error calling Gemini');
        error = gErr.message;
        if (gErr.retryable && attempts < maxAttempts) {
          if (timeLeft() - RETRY_DELAY_MS < MIN_CALL_MS) {
            fallbackReason = gErr.kind;
            break;
          }
          // Every request to Gemini counts against the free-tier budget, retries included.
          if (!(await takeBudget())) {
            fallbackReason = 'budget_exceeded';
            error = `${error}; retry skipped: Gemini call budget spent`;
            break;
          }
          await sleep(RETRY_DELAY_MS);
          continue;
        }
        fallbackReason = gErr.kind;
        break;
      }
    }
  }

  const source = modelAnswer ? 'llm' : 'rules';
  const model = attempts > 0 ? status.model : null;
  const id = uniqueId('ailog');
  // The log is an audit trail: a failed write is reported, never allowed to fail the answer.
  const log = (latencyMs: number) =>
    repo
      .logAiCall({
      id,
      aiLogId: id,
      promptVersion: version,
      timestamp: new Date().toISOString(),
      task: req.task,
      source,
      model,
      fallbackReason: modelAnswer ? null : fallbackReason,
      latencyMs,
      attempts,
      systemPrompt: clip(req.systemPrompt),
      prompt: clip(req.prompt),
      rawOutput: rawOutput === null ? null : clip(rawOutput),
      error,
    })
      .catch((err) => console.error('[ai] writing the AI call log failed', err));

  let data: T;
  if (modelAnswer) {
    data = modelAnswer.value;
  } else {
    try {
      data = req.fallback();
    } catch (err) {
      error = `${error ? `${error}; ` : ''}rules fallback failed`;
      await log(Date.now() - started);
      throw err;
    }
  }

  const latencyMs = Date.now() - started;
  await log(latencyMs);
  return {
    data,
    source,
    model,
    fallbackReason: modelAnswer ? null : fallbackReason,
    aiLogId: id,
    promptVersion: version,
    latencyMs,
    attempts,
  };
}

/** The part of a decision that is stored on agent actions and shown in the UI. */
export function metaOf(d: DecisionMeta): DecisionMeta {
  return { source: d.source, model: d.model, fallbackReason: d.fallbackReason, aiLogId: d.aiLogId, promptVersion: d.promptVersion };
}
