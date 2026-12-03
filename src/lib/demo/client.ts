'use client';

import { mutate } from 'swr';
import { apiSend } from '@/lib/api/client';
import type { ScenarioStep } from '@/lib/demo/scenario';

const REPLAY_INTERVAL_MS = 1200;

/** Re-fetches every `/api` resource on screen (dashboard KPIs, lists) immediately. */
export function refreshAllData() {
  return mutate(() => true);
}

/**
 * Runs a guided scenario on the server, then replays its steps one by one so the audience
 * can follow along. The data changes have already happened when the replay starts.
 */
export async function runDemoScenario(
  scenario: 'growth' | 'recovery',
  onStep: (step: ScenarioStep) => void
): Promise<ScenarioStep[]> {
  const { steps } = await apiSend<{ steps: ScenarioStep[] }>('/api/demo/run', 'POST', { scenario });
  await refreshAllData();
  for (const step of steps) {
    onStep(step);
    await new Promise((res) => setTimeout(res, REPLAY_INTERVAL_MS));
  }
  return steps;
}

export async function resetDemoData() {
  await apiSend('/api/demo/reset', 'POST');
  await refreshAllData();
}
