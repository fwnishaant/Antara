import React from 'react';
import type { DecisionSource, FallbackReason } from '@/types';

/** Why the rules answered instead of Gemini, in plain words. */
export const FALLBACK_REASON_TEXT: Record<FallbackReason, string> = {
  ai_off: 'AI switched off',
  no_key: 'no Gemini key',
  budget_exceeded: 'free-tier budget reached',
  timeout: 'Gemini timed out',
  http_error: 'Gemini unavailable',
  network_error: 'network error',
  invalid_output: 'model answer failed validation',
};

/** Small tag saying whether Gemini or the built-in rules made an AI decision. */
export function SourceBadge({ source, className = '' }: { source: DecisionSource | undefined; className?: string }) {
  if (!source) return null;
  const llm = source === 'llm';
  return (
    <span
      title={llm ? 'Decided by Gemini' : 'Decided by the built-in rules (Gemini off or unavailable)'}
      className={`inline-flex items-center font-mono text-[10px] font-bold px-1.5 py-0.5 rounded ${
        llm ? 'bg-teal-600/15 text-teal-800 dark:text-teal-300' : 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-300'
      } ${className}`}
    >
      {llm ? 'Gemini' : 'Rules'}
    </span>
  );
}
