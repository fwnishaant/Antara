import type { SampleRatioCheck } from '@/types';

const pct = (share: number) => `${Number((share * 100).toFixed(1))}%`;

/** The Experiment page's line about the sample-ratio check, or null when it was not judged. */
export function splitCheckText(check: SampleRatioCheck): { tone: 'alarm' | 'ok'; text: string } | null {
  if (check.pValue === null) return null;
  if (check.mismatch) {
    return {
      tone: 'alarm',
      text: `Sample ratio mismatch: expected ${pct(check.expectedHoldoutShare)} holdout, got ${pct(check.observedHoldoutShare ?? 0)} (p < 0.001). The split is broken; don't trust these numbers.`,
    };
  }
  return { tone: 'ok', text: `split check: ok (p = ${check.pValue.toFixed(2)})` };
}
