import 'server-only';
import { repo } from '@/server/repo';
import { RazorpayService } from '@/lib/razorpay';
import { finalizeCapturedPayment, handlePaymentLinkPaid } from '@/server/payments';
import type { Order } from '@/types';

/*
 * Payment reconciliation: a safety net for lost webhooks. Asks Razorpay about orders our records
 * say are unpaid and repairs only the ones Razorpay says were already paid, through the same
 * payment path the webhook takes (idempotent, so a webhook arriving at the same time is harmless).
 * It never creates recovery links and never moves money. Run hourly by
 * .github/workflows/reconcile.yml and by a merchant button on the Orders page.
 */

/** Orders checked per run, oldest first; the rest wait for the next run. */
export const RECONCILE_BATCH = 20;
/** Younger orders may still be mid-checkout, and their webhook may simply not have arrived yet. */
export const RECONCILE_MIN_AGE_MS = 15 * 60_000;
/** Older orders are not chased. */
export const RECONCILE_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

export interface ReconcileResult {
  checked: number;
  repaired: number;
  /** Checked and left as they were: Razorpay has no paid payment for them (or someone else repaired them first). */
  untouched: number;
  errors: number;
  skippedReason?: 'no_razorpay_keys';
}

function isCandidate(o: Order, now: number): boolean {
  if (o.simulated) return false;
  const age = now - Date.parse(o.createdAt);
  if (age < RECONCILE_MIN_AGE_MS || age > RECONCILE_MAX_AGE_MS) return false;
  if (o.status === 'pending') return !!o.razorpayOrderId;
  if (o.status === 'failed') return !!o.paymentLinkId;
  return false;
}

/** Returns true when the order was repaired, false when it was left alone. */
async function reconcileOne(order: Order): Promise<boolean> {
  if (order.status === 'pending') {
    const payments = await RazorpayService.fetchOrderPayments(order.razorpayOrderId!);
    const captured = payments.find((p) => p.status === 'captured');
    if (!captured) return false;
    const r = await finalizeCapturedPayment({
      razorpayOrderId: order.razorpayOrderId!,
      razorpayPaymentId: captured.id,
      method: captured.method,
      source: 'reconcile',
    });
    return !r.alreadyProcessed;
  }
  const link = await RazorpayService.fetchPaymentLink(order.paymentLinkId!);
  if (link.status !== 'paid' || !link.paymentId) return false;
  const r = await handlePaymentLinkPaid({
    paymentLinkId: order.paymentLinkId!,
    razorpayPaymentId: link.paymentId,
    referenceId: order.id,
    source: 'reconcile',
  });
  return !r.alreadyProcessed;
}

export async function reconcilePayments(now: Date = new Date()): Promise<ReconcileResult> {
  if (RazorpayService.getMode() !== 'live') {
    return { checked: 0, repaired: 0, untouched: 0, errors: 0, skippedReason: 'no_razorpay_keys' };
  }
  const since = new Date(now.getTime() - RECONCILE_MAX_AGE_MS).toISOString();
  const due = (await repo.getOrdersByStatus(['pending', 'failed'], since))
    .filter((o) => isCandidate(o, now.getTime()))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .slice(0, RECONCILE_BATCH);

  const result: ReconcileResult = { checked: due.length, repaired: 0, untouched: 0, errors: 0 };
  for (const order of due) {
    try {
      if (await reconcileOne(order)) result.repaired++;
      else result.untouched++;
    } catch (err) {
      console.error(`[reconcile] order ${order.id} could not be checked`, err);
      result.errors++;
    }
  }
  return result;
}
