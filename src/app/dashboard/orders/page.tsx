'use client';

import React, { useState } from 'react';
import { Clock, RefreshCw } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Status } from '@/components/ui/Status';
import { useApi } from '@/lib/api/hooks';
import { useRole } from '@/lib/api/useRole';
import { ApiError, apiSend } from '@/lib/api/client';
import { LoadError } from '@/components/common/LoadError';
import { formatINR, formatDate } from '@/lib/utils';
import { Order } from '@/types';
import { sweepSummary, type SweepCounts } from '@/lib/sweepSummary';
import { reconcileSummary, type ReconcileCounts } from '@/lib/reconcileSummary';

const STATUS: Record<Order['status'], { label: string; tone: 'good' | 'warn' | 'bad' | 'idle' }> = {
  completed: { label: 'Paid', tone: 'good' },
  recovered: { label: 'Recovered', tone: 'good' },
  processing: { label: 'Processing', tone: 'warn' },
  pending: { label: 'Pending', tone: 'idle' },
  failed: { label: 'Failed', tone: 'bad' },
};

export default function OrdersDashboardPage() {
  const { data: orders = [], error, mutate } = useApi<Order[]>('/api/orders');
  const { isViewer } = useRole();
  const [sweeping, setSweeping] = useState(false);
  const [sweepMessage, setSweepMessage] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [reconcileMessage, setReconcileMessage] = useState<string | null>(null);

  const runReconcile = async () => {
    setReconciling(true);
    setReconcileMessage(null);
    try {
      setReconcileMessage(reconcileSummary(await apiSend<ReconcileCounts>('/api/reconcile', 'POST')));
      await mutate();
    } catch (err) {
      setReconcileMessage(err instanceof ApiError ? err.message : 'Reconciliation failed. Please try again.');
    } finally {
      setReconciling(false);
    }
  };

  const runSweep = async () => {
    setSweeping(true);
    setSweepMessage(null);
    try {
      setSweepMessage(sweepSummary(await apiSend<SweepCounts>('/api/abandoned/sweep', 'POST')));
      await mutate();
    } catch (err) {
      setSweepMessage(err instanceof ApiError ? err.message : 'The sweep failed. Please try again.');
    } finally {
      setSweeping(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10 space-y-6 pb-12">
      <LoadError error={error} />
      <div className="flex flex-col gap-6 pb-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-[28px] sm:text-4xl font-light leading-tight tracking-[-0.02em] text-ink">Orders</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-600">
            Every order, its payment status and whether the AI group placed it.
          </p>
        </div>

        {!isViewer && (
          <div className="grid gap-3 sm:grid-cols-2 md:w-[560px]">
            <div>
              <Button variant="ink" onClick={runSweep} disabled={sweeping} className="w-full">
                <Clock className="h-4 w-4" strokeWidth={1.5} /> Sweep abandoned checkouts
              </Button>
              <p className="mt-2 text-[12px] leading-relaxed text-zinc-500">
                Runs every 10 minutes. Abandoned means details entered, never paid.
              </p>
              {sweepMessage && <p className="mt-1 text-[12px] text-forest-700">{sweepMessage}</p>}
            </div>
            <div>
              <Button variant="line" onClick={runReconcile} disabled={reconciling} className="w-full">
                <RefreshCw className="h-4 w-4" strokeWidth={1.5} /> Reconcile with Razorpay
              </Button>
              <p className="mt-2 text-[12px] leading-relaxed text-zinc-500">
                Runs hourly. Finds paid orders whose webhook never arrived.
              </p>
              {reconcileMessage && <p className="mt-1 text-[12px] text-forest-700">{reconcileMessage}</p>}
            </div>
          </div>
        )}
      </div>

      <Card className="overflow-hidden">
        <div className="flex items-baseline justify-between border-b border-ink/[0.06] px-6 py-5">
          <h2 className="text-lg font-normal tracking-[-0.01em]">All orders</h2>
          <span className="font-mono text-[13px] text-zinc-500">{orders.length}</span>
        </div>

        {orders.length === 0 && !error && <p className="px-6 py-10 text-sm text-zinc-500">No orders yet.</p>}

        <div className="divide-y divide-ink/[0.06]">
          {orders.map((ord) => {
            const status = STATUS[ord.status];
            const tags = [
              ord.isAiAttributed && { text: `AI group · ${ord.attributionType}`, title: 'Placed by a shopper in the AI group' },
              ord.simulated && {
                text: 'Simulated',
                title: 'Paid through the built-in payment simulator (demo scenario), not a real Razorpay checkout',
              },
              ord.abandonedAt && { text: 'Abandoned', title: `Checkout left unpaid; flagged ${formatDate(ord.abandonedAt)}` },
              ord.abandonedAt &&
                ord.recovery && {
                  text: 'Recovery link ready',
                  title: 'Antara made a payment link for this checkout. Share it with the customer yourself; Antara does not send it.',
                },
              ord.recoverySkipped === 'holdout' && {
                text: 'Holdout, no recovery',
                title: "This shopper is in the experiment's holdout group, which never sees AI",
              },
            ].filter(Boolean) as { text: string; title: string }[];
            return (
              <div key={ord.id} className="flex flex-col justify-between gap-4 px-6 py-5 md:flex-row md:items-start">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="font-mono text-sm text-ink">{ord.orderNumber}</span>
                    <Status tone={status.tone}>{status.label}</Status>
                    {tags.map((t) => (
                      <span key={t.text} title={t.title} className="text-[13px] text-zinc-500">
                        {t.text}
                      </span>
                    ))}
                  </div>
                  <p className="mt-2 text-[13px] text-zinc-600">
                    {ord.customerName} · {ord.paymentMethod.replace('Razorpay ', '')} · {formatDate(ord.createdAt)}
                  </p>
                  <p className="mt-1 text-[13px] leading-relaxed text-zinc-500">
                    {ord.items.map((i) => (i.quantity > 1 ? `${i.product.name} ×${i.quantity}` : i.product.name)).join(', ')}
                  </p>
                </div>
                <div className="shrink-0 md:text-right">
                  <span className="block text-lg tabular-nums text-ink">{formatINR(ord.totalAmount)}</span>
                  {ord.aiInfluencedAmount > 0 && (
                    <span className="mt-0.5 block text-[12px] tabular-nums text-zinc-500">
                      {formatINR(ord.aiInfluencedAmount)} from the agents
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
