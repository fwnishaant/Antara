/** The counts the reconciliation endpoint returns (a structural copy of the server's ReconcileResult). */
export interface ReconcileCounts {
  checked: number;
  repaired: number;
  untouched: number;
  errors: number;
  skippedReason?: 'no_razorpay_keys';
}

/** One-line result of the Orders-page reconciliation button. */
export function reconcileSummary(r: ReconcileCounts): string {
  if (r.skippedReason === 'no_razorpay_keys') return 'Nothing to reconcile: no Razorpay keys (simulated payments only)';
  const base = `Checked ${r.checked} · repaired ${r.repaired} · left ${r.untouched}`;
  return r.errors ? `${base} · ${r.errors} failed` : base;
}
