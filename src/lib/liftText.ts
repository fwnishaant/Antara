import type { LiftEstimate } from '@/types';

/** The Experiment page's method line. */
export const METHOD_TEXT =
  'Lift = treatment − holdout. The verdict uses an always-valid 95% interval (a confidence sequence), so it stays valid however often you check this page; the fixed-sample interval (Wald for conversion, Welch for order value) is shown for reference.';

/** The interval part of one lift row: always-valid first, fixed-sample second. */
export function intervalText(lift: LiftEstimate, format: (v: number) => string): string {
  const fixed = `fixed-sample [${format(lift.ciLow)}, ${format(lift.ciHigh)}]`;
  if (lift.seqLow === null || lift.seqHigh === null) return `always-valid interval: not enough data or variation yet · ${fixed}`;
  return `always-valid 95% interval [${format(lift.seqLow)}, ${format(lift.seqHigh)}] · ${fixed}`;
}

/** The headline verdict once there is enough data. */
export function verdictText(significant: boolean): string {
  return significant
    ? 'Significant: the always-valid 95% interval excludes zero (valid however often you check)'
    : 'Not significant yet: the always-valid 95% interval includes zero';
}
