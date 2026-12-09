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
/** Failed attempts after which an order is flagged and left alone, so it cannot block newer ones. */
export const MAX_SWEEP_ATTEMPTS = 3;
/** Older pending orders are not chased (no backfill of checkouts from before the sweep existed). */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface SweepResult {
  checked: number;
  recovered: string[];
  skipped: string[];
  errors: { orderId: string; code: string }[];
}

function isAbandonable(order: Order, cutoff: number, oldest: number): boolean {
  return (
    order.status === 'pending' &&
    !order.abandonedAt &&
    !order.recovery &&
    !order.recoveryStatus &&
    !order.recoverySkipped &&
    Date.parse(order.createdAt) <= cutoff &&
    Date.parse(order.createdAt) >= oldest
  );
}

export async function sweepAbandonedCheckouts(now: Date = new Date()): Promise<SweepResult> {
  const { abandonAfterMinutes } = await repo.getSettings();
  const cutoff = now.getTime() - abandonAfterMinutes * 60_000;
  const orders = await repo.getOrders();
  const due = orders
    .filter((o) => isAbandonable(o, cutoff, now.getTime() - MAX_AGE_MS))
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

      // The shopper started again and paid a later order: chasing this one could charge them twice.
      const paidLater = orders.some(
        (o) =>
          o.id !== order.id &&
          (o.status === 'completed' || o.status === 'recovered') &&
          Date.parse(o.createdAt) > Date.parse(order.createdAt) &&
          (o.customerId === order.customerId || (!!order.sessionId && o.sessionId === order.sessionId)),
      );
      if (paidLater) {
        await repo.updateOrder(order.id, { abandonedAt: now.toISOString(), recoverySkipped: 'superseded' });
        result.skipped.push(order.id);
        continue;
      }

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
      const code = err instanceof HttpError ? err.code : 'INTERNAL';
      result.errors.push({ orderId: order.id, code });
      // Retried next run, up to MAX_SWEEP_ATTEMPTS; then flagged so it stops taking a batch slot.
      const attempts = (order.recoveryAttempts ?? 0) + 1;
      await repo
        .updateOrder(order.id, {
          recoveryAttempts: attempts,
          ...(attempts >= MAX_SWEEP_ATTEMPTS ? { abandonedAt: now.toISOString(), recoveryError: code } : {}),
        })
        .catch(() => undefined);
    }
  }
  return result;
}
