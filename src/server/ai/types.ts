// Shared AI types. Types only (no imports), so the store can use them without an import cycle.

/** Where a decision came from: a validated Gemini answer, or the built-in rules. */
export type DecisionSource = 'llm' | 'rules';

export type FallbackReason =
  | 'ai_off'
  | 'no_key'
  | 'budget_exceeded'
  | 'timeout'
  | 'http_error'
  | 'network_error'
  | 'invalid_output';

export type AiTask = 'intent' | 'recommendation' | 'growth' | 'recovery' | 'analyst' | 'chat_router';

/** What the UI shows about a decision. Stored on AgentAction.decision. */
export interface DecisionMeta {
  source: DecisionSource;
  /** null when source is 'rules' and no model call was made. */
  model: string | null;
  fallbackReason: FallbackReason | null;
  aiLogId: string;
  /** Short hash of the task and its system prompt (see promptVersion). Absent on decisions stored before it existed. */
  promptVersion?: string;
}

export interface Decision<T> extends DecisionMeta {
  data: T;
  latencyMs: number;
  attempts: number;
}

export interface AiCallLog extends DecisionMeta {
  id: string;
  timestamp: string;
  task: AiTask;
  latencyMs: number;
  attempts: number;
  systemPrompt: string;
  prompt: string;
  rawOutput: string | null;
  error: string | null;
}
