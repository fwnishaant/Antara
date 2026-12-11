'use client';

import React, { useState } from 'react';
import { ShoppingBag, CheckCircle2, AlertTriangle, CreditCard, ArrowUpRight, Clock, RefreshCw } from 'lucide-react';
import { useApi } from '@/lib/api/hooks';
import { useRole } from '@/lib/api/useRole';
import { ApiError, apiSend } from '@/lib/api/client';
import { LoadError } from '@/components/common/LoadError';
import { formatINR, formatDate } from '@/lib/utils';
import { Order } from '@/types';
import { sweepSummary, type SweepCounts } from '@/lib/sweepSummary';
import { reconcileSummary, type ReconcileCounts } from '@/lib/reconcileSummary';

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
      setReconcileMessage(err instanceof ApiError ? err.message : 'Reconciliation failed — please try again.');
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
      setSweepMessage(err instanceof ApiError ? err.message : 'The sweep failed — please try again.');
    } finally {
      setSweeping(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10 space-y-6 pb-12">
      <LoadError error={error} />
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4">
        <div>
          <h1 className="text-[28px] sm:text-4xl font-light leading-tight tracking-[-0.02em] text-ink">Orders</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-600">
            Every order, its payment status and whether the AI group placed it.
          </p>
        </div>

        {!isViewer && (
          <div className="flex flex-col items-start md:items-end gap-1">
            <button
              onClick={runSweep}
              disabled={sweeping}
              className="flex items-center gap-1.5 text-xs font-normal px-3 py-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-50"
            >
              <Clock className="w-3.5 h-3.5" /> Run abandoned-checkout sweep
            </button>
            <span className="text-[12px] text-zinc-500">Also runs every 10 minutes. Abandoned = details entered, never paid.</span>
            {sweepMessage && <span className="text-[12px] font-normal text-teal-700">{sweepMessage}</span>}
            <button
              onClick={runReconcile}
              disabled={reconciling}
              className="mt-2 flex items-center gap-1.5 text-xs font-normal px-3 py-2 rounded-xl border border-zinc-300 text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Reconcile with Razorpay
            </button>
            <span className="text-[12px] text-zinc-500">Also runs hourly. Finds paid orders whose webhook never arrived.</span>
            {reconcileMessage && <span className="text-[12px] font-normal text-teal-700">{reconcileMessage}</span>}
          </div>
        )}
      </div>

      {/* Orders Table */}
      <div className="bg-white border border-ink/[0.08] rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-ink/[0.06] flex items-center justify-between">
          <h3 className="text-sm font-normal text-zinc-900">
            Total Logged Orders ({orders.length})
          </h3>
        </div>

        <div className="divide-y divide-ink/[0.06]">
          {orders.map((ord) => (
            <div key={ord.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-sm text-zinc-900">
                    {ord.orderNumber}
                  </span>
                  <span
                    className={`text-[12px] font-normal px-2 py-0.5 rounded-full ${
                      ord.status === 'completed'
                        ? 'bg-emerald-100 text-emerald-800'
                        : ord.status === 'recovered'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    ● {ord.status}
                  </span>

                  {ord.isAiAttributed && (
                    <span className="text-[12px] font-normal font-mono px-2 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200 flex items-center gap-1">
                      AI Attributed ({ord.attributionType})
                    </span>
                  )}
                  {ord.simulated && (
                    <span
                      className="text-[12px] font-normal font-mono px-2 py-0.5 rounded bg-zinc-100 text-zinc-600 border border-zinc-200"
                      title="Paid through the built-in payment simulator (demo scenario), not a real Razorpay checkout"
                    >
                      Simulated
                    </span>
                  )}
                  {ord.abandonedAt && (
                    <span
                      className="text-[12px] font-normal font-mono px-2 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-200"
                      title={`Checkout left unpaid; flagged ${formatDate(ord.abandonedAt)}`}
                    >
                      Abandoned
                    </span>
                  )}
                  {ord.abandonedAt && ord.recovery && (
                    <span
                      className="text-[12px] font-normal font-mono px-2 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200"
                      title="Antara made a payment link for this checkout. Share it with the customer yourself; Antara does not send it."
                    >
                      Recovery link ready
                    </span>
                  )}
                  {ord.recoverySkipped === 'holdout' && (
                    <span
                      className="text-[12px] font-normal font-mono px-2 py-0.5 rounded bg-zinc-100 text-zinc-600 border border-zinc-200"
                      title="This shopper is in the experiment's holdout group, which never sees AI"
                    >
                      Holdout — no recovery
                    </span>
                  )}
                </div>

                <div className="text-xs text-zinc-500 mt-1.5 flex flex-wrap items-center gap-3">
                  <span>Customer: <strong className="text-zinc-700">{ord.customerName}</strong></span>
                  <span>•</span>
                  <span>Method: {ord.paymentMethod}</span>
                  <span>•</span>
                  <span>Date: {formatDate(ord.createdAt)}</span>
                </div>

                <div className="mt-2 text-xs text-zinc-600">
                  Items: {ord.items.map((i) => `${i.product.name} (x${i.quantity})`).join(', ')}
                </div>
              </div>

              <div className="text-right shrink-0">
                <span className="text-lg text-zinc-900 block">
                  {formatINR(ord.totalAmount)}
                </span>
                {ord.aiInfluencedAmount > 0 && (
                  <span className="text-xs font-normal text-emerald-600 block mt-0.5">
                    +{formatINR(ord.aiInfluencedAmount)} AI Lift
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
