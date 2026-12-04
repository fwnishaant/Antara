import 'server-only';
import { store } from '@/lib/db/store';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash';

export function geminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

export function hasGeminiKey(): boolean {
  return !!process.env.GEMINI_API_KEY?.trim();
}

export interface AiStatus {
  live: boolean;
  reason: 'live' | 'no_key' | 'switched_off';
  model: string;
}

/**
 * The single AI-mode rule: AI is live only when a Gemini key is configured AND the
 * merchant has switched AI on in Settings. Health, chat, agents and the dashboard all use this.
 */
export function getAiStatus(): AiStatus {
  const model = geminiModel();
  if (!hasGeminiKey()) return { live: false, reason: 'no_key', model };
  if (store.getSettings().aiMode !== 'live') return { live: false, reason: 'switched_off', model };
  return { live: true, reason: 'live', model };
}
