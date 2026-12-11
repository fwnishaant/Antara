'use client';

import React from 'react';
import { CreditCard, ShieldCheck, AlertCircle, ArrowUpRight } from 'lucide-react';
import { useApi } from '@/lib/api/hooks';
import { LoadError } from '@/components/common/LoadError';
import { formatINR, formatDate } from '@/lib/utils';
import { PaymentTransaction } from '@/types';

export default function PaymentsDashboardPage() {
  const { data: payments = [], error } = useApi<PaymentTransaction[]>('/api/payments');

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10 space-y-6 pb-12">
      <LoadError error={error} />
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4">
        <div>
          <h1 className="text-[28px] sm:text-4xl font-light leading-tight tracking-[-0.02em] text-ink">Payments</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-600">
            Razorpay webhook events, captures, failures and recovery links.
          </p>
        </div>

        <div className="flex items-center gap-2 font-mono text-xs px-3 py-1.5 rounded-xl bg-teal-50 text-teal-700 border border-teal-200">
          ● Razorpay Webhook Connected
        </div>
      </div>

      {/* Transactions List */}
      <div className="bg-white border border-ink/[0.08] rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-ink/[0.06] flex items-center justify-between">
          <h3 className="text-sm font-normal text-zinc-900">
            Payment Event Stream ({payments.length})
          </h3>
        </div>

        <div className="divide-y divide-ink/[0.06]">
          {payments.map((pay) => (
            <div key={pay.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div
                  className={`p-2.5 rounded-xl shrink-0 mt-0.5 ${
                    pay.status === 'captured'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-rose-50 text-rose-700'
                  }`}
                >
                  <CreditCard className="w-5 h-5 stroke-[2]" />
                </div>

                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-normal text-zinc-900">
                      {pay.razorpayPaymentId}
                    </span>
                    <span
                      className={`text-[12px] font-normal px-2 py-0.5 rounded ${
                        pay.status === 'captured'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {pay.status}
                    </span>
                    {pay.isRecovery && (
                      <span className="text-[12px] font-normal font-mono px-2 py-0.5 rounded bg-amber-100 text-amber-800 flex items-center gap-1">
                        Recovered payment link
                      </span>
                    )}
                    {pay.simulated && (
                    <span
                      className="text-[12px] font-normal font-mono px-2 py-0.5 rounded bg-zinc-100 text-zinc-600 border border-zinc-200"
                      title="Recorded by the built-in payment simulator (demo scenario), not by Razorpay"
                    >
                      Simulated
                    </span>
                  )}
                  </div>

                  <p className="text-xs text-zinc-500 mt-1">
                    Customer: <strong>{pay.customerName}</strong> • Order ID: {pay.razorpayOrderId} • Method: {pay.method.toUpperCase()}
                  </p>

                  {pay.errorDescription && (
                    <p className="text-xs font-mono text-rose-600 mt-1 bg-rose-50 p-2 rounded border border-rose-200">
                      Error [{pay.errorCode}]: {pay.errorDescription}
                    </p>
                  )}
                </div>
              </div>

              <div className="text-right shrink-0">
                <span className="text-base text-zinc-900 block">
                  {formatINR(pay.amount)}
                </span>
                <span className="text-[12px] text-zinc-400 font-mono block mt-0.5">
                  {formatDate(pay.createdAt)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
