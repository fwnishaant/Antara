import 'server-only';
import { repo } from '@/server/repo';
import { HttpError } from '@/server/http';
import { createRecoveryLink } from '@/server/payments';
import type { Order } from '@/types';

/*
 * Abandoned checkouts. Carts live in the shopper's browser, so the server only learns about a
 * purchase attempt when the shopper enters their details and taps Pay (a pending order). One that
 * stays pending longer than `abandonAfterMinutes` is abandoned: treatment shoppers get the Recovery
 * Agent's payment link, holdout shoppers get nothing (the experiment's control). Triggered every
 * 10 minutes by a GitHub Action (Vercel Hobby cron runs only daily) and by a merchant button.
 */

/** Orders handled per run, oldest first; the rest wait for the next run. */
export const SWEEP_BATCH = 20;

export interface SweepResult {
  checked: number;
  recovered: string[];
  skipped: string[];
  errors: { orderId: string; code: string }[];
}

function isAbandonable(order: Order, cutoff: number): boolean {
  return (
    order.status === 'pending' &&
    !order.abandonedAt &&
    !order.recovery &&
    !order.recoveryStatus &&
    !order.recoverySkipped &&
    Date.parse(order.createdAt) <= cutoff
  );
}

export async function sweepAbandonedCheckouts(now: Date = new Date()): Promise<SweepResult> {
  const { abandonAfterMinutes } = await repo.getSettings();
  const cutoff = now.getTime() - abandonAfterMinutes * 60_000;
  const due = (await repo.getOrders())
    .filter((o) => isAbandonable(o, cutoff))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .slice(0, SWEEP_BATCH);

  const result: SweepResult = { checked: due.length, recovered: [], skipped: [], errors: [] };
  for (const order of due) {
    try {
      const abandoned = (extra: Record<string, unknown> = {}) =>
        repo.recordEvent({
          type: 'CART_ABANDONED',
          customerId: order.customerId,
          customerName: order.customerName,
          sessionId: order.sessionId ?? `sess_${order.id}`,
          metadata: { orderId: order.id, amount: order.totalAmount, idleMinutes: abandonAfterMinutes, ...extra },
        });

      if (order.arm === 'holdout') {
        await repo.updateOrder(order.id, { abandonedAt: now.toISOString(), recoverySkipped: 'holdout' });
        await abandoned({ recoverySkipped: 'holdout' });
        result.skipped.push(order.id);
        continue;
      }

      await createRecoveryLink(order, 'Checkout abandoned');
      // Flagged only after the link exists, so a failure here is retried by the next run.
      await repo.updateOrder(order.id, { abandonedAt: now.toISOString() });
      await abandoned();
      result.recovered.push(order.id);
    } catch (err) {
      result.errors.push({ orderId: order.id, code: err instanceof HttpError ? err.code : 'INTERNAL' });
    }
  }
  return result;
}
