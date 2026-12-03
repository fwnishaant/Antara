'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, Sparkles, ShoppingBag, LayoutDashboard } from 'lucide-react';
import { Navbar } from '@/components/layout/Navbar';
import { useApi } from '@/lib/api/hooks';
import { formatINR } from '@/lib/utils';
import type { Order } from '@/types';

function OrderSuccessContent() {
  const searchParams = useSearchParams();
  const orderId = searchParams?.get('orderId') ?? null;
  const { data: order, error, isLoading } = useApi<Order>(orderId ? `/api/orders/${encodeURIComponent(orderId)}` : null, {
    refreshMs: 0,
  });

  if (!orderId || (error && !order)) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-black text-zinc-900">We couldn&apos;t find that order</h1>
        <Link href="/shop" className="text-xs font-bold text-teal-700 underline">
          Return to the store
        </Link>
      </div>
    );
  }

  if (isLoading || !order) {
    return <div className="text-xs font-mono text-zinc-500 animate-pulse">Loading order confirmation...</div>;
  }

  const paid = order.status === 'completed' || order.status === 'recovered';

  return (
    <div className="space-y-6">
      <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto shadow-md">
        <CheckCircle2 className="w-10 h-10 stroke-[2.5]" />
      </div>

      <h1 className="text-3xl font-black text-zinc-900 tracking-tight">
        {paid ? 'Payment Verified & Order Confirmed!' : 'Order Received'}
      </h1>

      <p className="text-xs text-zinc-500 max-w-md mx-auto leading-relaxed">
        {order.status === 'recovered' ? 'Paid via Razorpay Payment Link.' : `Paid via ${order.paymentMethod}.`} Order{' '}
        <strong className="font-mono text-zinc-800">{order.orderNumber}</strong> for {order.customerName}.
      </p>

      <div className="bg-white border border-zinc-200 rounded-2xl p-4 text-xs text-left max-w-md mx-auto space-y-2">
        {order.items.map((item) => (
          <div key={item.product.id} className="flex items-center justify-between text-zinc-700">
            <span className="truncate pr-2">
              {item.product.name} (x{item.quantity})
            </span>
            <span className="font-bold shrink-0">{formatINR((item.unitPrice ?? item.product.price) * item.quantity)}</span>
          </div>
        ))}
        <div className="pt-2 border-t border-zinc-100 flex items-center justify-between text-sm font-black text-zinc-900">
          <span>Total Paid</span>
          <span>{formatINR(order.totalAmount)}</span>
        </div>
      </div>

      {order.isAiAttributed && (
        <div className="p-4 rounded-2xl bg-teal-500/10 border border-teal-500/30 text-teal-950 text-xs text-left space-y-1 max-w-md mx-auto">
          <div className="flex items-center gap-1.5 font-bold text-teal-800 font-mono">
            <Sparkles className="w-4 h-4 text-teal-600" />
            AI Revenue Attribution Logged
          </div>
          <p className="text-[11px] text-teal-900 leading-relaxed font-medium">
            {order.status === 'recovered'
              ? `The Recovery Agent recovered this ${formatINR(order.totalAmount)} order after a failed payment.`
              : `${formatINR(order.aiInfluencedAmount)} of this order came from an AI bundle recommendation.`}{' '}
            It is now reflected on the merchant dashboard.
          </p>
        </div>
      )}

      <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-4">
        <Link
          href="/shop"
          className="w-full sm:w-auto px-6 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm"
        >
          <ShoppingBag className="w-4 h-4" />
          Continue Shopping
        </Link>

        <Link
          href="/dashboard"
          className="w-full sm:w-auto px-6 py-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm"
        >
          <LayoutDashboard className="w-4 h-4" />
          View Merchant Dashboard Impact
        </Link>
      </div>
    </div>
  );
}

export default function OrderSuccessPage() {
  return (
    <div className="min-h-screen bg-[#faf9f6] text-[#111318] font-sans pb-16">
      <Navbar />

      <main className="max-w-2xl mx-auto px-4 py-16 text-center">
        <Suspense fallback={<div className="text-xs font-mono text-zinc-500 animate-pulse">Loading order confirmation...</div>}>
          <OrderSuccessContent />
        </Suspense>
      </main>
    </div>
  );
}
