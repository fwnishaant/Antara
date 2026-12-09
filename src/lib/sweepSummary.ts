/** The counts the sweep endpoint returns (a structural subset of the server's SweepResult). */
export interface SweepCounts {
  checked: number;
  recovered: unknown[];
  skipped: unknown[];
  errors: unknown[];
}

/** One-line result of the Orders-page sweep button. Antara creates and shows links; it does not send them. */
export function sweepSummary(r: SweepCounts): string {
  if (r.checked === 0) return 'No abandoned checkouts right now.';
  return `${r.checked} abandoned: ${r.recovered.length} recovery link(s) created, ${r.skipped.length} holdout, ${r.errors.length} failed (retried next run).`;
}
