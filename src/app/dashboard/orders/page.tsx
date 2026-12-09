'use client';

import React, { useState } from 'react';
import { ShoppingBag, CheckCircle2, AlertTriangle, Sparkles, CreditCard, ArrowUpRight, Clock } from 'lucide-react';
import { useApi } from '@/lib/api/hooks';
import { useRole } from '@/lib/api/useRole';
import { ApiError, apiSend } from '@/lib/api/client';
import { LoadError } from '@/components/common/LoadError';
import { formatINR, formatDate } from '@/lib/utils';
import { Order } from '@/types';

interface SweepResult {
  checked: number;
  recovered: string[];
  skipped: string[];
  errors: { orderId: string; code: string }[];
}

export default function OrdersDashboardPage() {
  const { data: orders = [], error, mutate } = useApi<Order[]>('/api/orders');
  const { isViewer } = useRole();
  const [sweeping, setSweeping] = useState(false);
  const [sweepMessage, setSweepMessage] = useState<string | null>(null);

  const runSweep = async () => {
    setSweeping(true);
    setSweepMessage(null);
    try {
      const r = await apiSend<SweepResult>('/api/abandoned/sweep', 'POST');
      setSweepMessage(
        r.checked === 0
          ? 'No abandoned checkouts right now.'
          : `${r.checked} abandoned: ${r.recovered.length} recovery link(s) sent, ${r.skipped.length} holdout, ${r.errors.length} failed (retried next run).`,
      );
      await mutate();
    } catch (err) {
      setSweepMessage(err instanceof ApiError ? err.message : 'The sweep failed — please try again.');
    } finally {
      setSweeping(false);
    }
  };

  return (
    <div className="space-y-8 font-sans pb-12">
      <LoadError error={error} />
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-200/80 dark:border-zinc-800 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-teal-700 dark:text-teal-400 mb-1">
            <ShoppingBag className="w-4 h-4" />
            <span>Commerce Order Audit & Attribution</span>
          </div>
          <h1 className="text-2xl font-black text-zinc-900 dark:text-zinc-100 tracking-tight">
            Merchant Order Stream
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Audit customer orders, Razorpay payment verification statuses, and AI revenue attribution tags.
          </p>
        </div>

        {!isViewer && (
          <div className="flex flex-col items-start md:items-end gap-1">
            <button
              onClick={runSweep}
              disabled={sweeping}
              className="flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-50"
            >
              <Clock className="w-3.5 h-3.5" /> Run abandoned-checkout sweep
            </button>
            <span className="text-[10px] text-zinc-500">Also runs every 10 minutes. Abandoned = details entered, never paid.</span>
            {sweepMessage && <span className="text-[11px] font-semibold text-teal-700 dark:text-teal-400">{sweepMessage}</span>}
          </div>
        )}
      </div>

      {/* Orders Table */}
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl overflow-hidden shadow-subtle">
        <div className="p-4 border-b border-zinc-100 dark:border-zinc-800 flex items-center justify-between">
          <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
            Total Logged Orders ({orders.length})
          </h3>
        </div>

        <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {orders.map((ord) => (
            <div key={ord.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-3">
                  <span className="font-mono font-extrabold text-sm text-zinc-900 dark:text-zinc-100">
                    {ord.orderNumber}
                  </span>
                  <span
                    className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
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
                    <span className="text-[10px] font-bold font-mono px-2 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200 flex items-center gap-1">
                      <Sparkles className="w-3 h-3 text-teal-600" />
                      AI Attributed ({ord.attributionType})
                    </span>
                  )}
                  {ord.simulated && (
                    <span
                      className="text-[10px] font-bold font-mono px-2 py-0.5 rounded bg-zinc-100 text-zinc-600 border border-zinc-200"
                      title="Paid through the built-in payment simulator (demo scenario), not a real Razorpay checkout"
                    >
                      Simulated
                    </span>
                  )}
                  {ord.abandonedAt && (
                    <span
                      className="text-[10px] font-bold font-mono px-2 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-200"
                      title={`Checkout left unpaid; flagged ${formatDate(ord.abandonedAt)}`}
                    >
                      Abandoned
                    </span>
                  )}
                  {ord.abandonedAt && ord.recovery && (
                    <span className="text-[10px] font-bold font-mono px-2 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200">
                      Recovery link sent
                    </span>
                  )}
                  {ord.recoverySkipped === 'holdout' && (
                    <span
                      className="text-[10px] font-bold font-mono px-2 py-0.5 rounded bg-zinc-100 text-zinc-600 border border-zinc-200"
                      title="This shopper is in the experiment's holdout group, which never sees AI"
                    >
                      Holdout — no recovery
                    </span>
                  )}
                </div>

                <div className="text-xs text-zinc-500 mt-1.5 flex flex-wrap items-center gap-3">
                  <span>Customer: <strong className="text-zinc-700 dark:text-zinc-300">{ord.customerName}</strong></span>
                  <span>•</span>
                  <span>Method: {ord.paymentMethod}</span>
                  <span>•</span>
                  <span>Date: {formatDate(ord.createdAt)}</span>
                </div>

                <div className="mt-2 text-xs text-zinc-600 dark:text-zinc-400">
                  Items: {ord.items.map((i) => `${i.product.name} (x${i.quantity})`).join(', ')}
                </div>
              </div>

              <div className="text-right shrink-0">
                <span className="text-lg font-black text-zinc-900 dark:text-zinc-100 block">
                  {formatINR(ord.totalAmount)}
                </span>
                {ord.aiInfluencedAmount > 0 && (
                  <span className="text-xs font-bold text-emerald-600 block mt-0.5">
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
