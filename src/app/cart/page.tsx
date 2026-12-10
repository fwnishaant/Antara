'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ShoppingBag, Trash2, ArrowRight, Sparkles } from 'lucide-react';
import { formatINR } from '@/lib/utils';
import { Product, type DecisionSource } from '@/types';
import { SourceBadge } from '@/components/common/SourceBadge';
import { Navbar } from '@/components/layout/Navbar';
import { ProductImage } from '@/components/common/ProductImage';
import { useApi } from '@/lib/api/hooks';
import { apiSend } from '@/lib/api/client';
import { holdoutResponse } from '@/lib/api/arm';
import { getSessionId } from '@/lib/session';
import { loadCart, writeCart, type CartLine } from '@/lib/cart';

interface Quote {
  lines: Array<{ productId: string; quantity: number; unitPrice: number; lineTotal: number; aiInfluenced: boolean }>;
  subtotal: number;
  discount: number;
  total: number;
}

interface GrowthIntervention {
  action: string;
  expectedAdditionalRevenue: number;
  reasoning: string;
  decision: { source: DecisionSource };
}

const MAX_QTY = 10;

export default function CartPage() {
  const router = useRouter();
  const { data: products } = useApi<Product[]>('/api/products', { refreshMs: 30000 });
  const [lines, setLines] = useState<CartLine[] | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [growthIntervention, setGrowthIntervention] = useState<GrowthIntervention | null>(null);

  useEffect(() => {
    setLines(loadCart());
  }, []);

  const updateLines = (next: CartLine[]) => {
    setLines(next);
    writeCart(next);
  };

  // Rows the shopper sees: stored lines joined with live catalog data (unknown products dropped).
  const rows = useMemo(() => {
    if (!lines || !products) return [];
    return lines
      .map((line, idx) => ({ line, idx, product: products.find((p) => p.id === line.productId) }))
      .filter((r): r is { line: CartLine; idx: number; product: Product } => !!r.product);
  }, [lines, products]);

  // Drop lines whose product no longer exists in the catalog.
  useEffect(() => {
    if (lines && products && rows.length !== lines.length) updateLines(rows.map((r) => r.line));
  }, [lines, products, rows]); // eslint-disable-line react-hooks/exhaustive-deps

  // Server quote: the exact amount checkout will charge, including verified bundle discounts.
  const linesKey = JSON.stringify(lines ?? []);
  useEffect(() => {
    const current: CartLine[] = JSON.parse(linesKey);
    if (current.length === 0) {
      setQuote(null);
      return;
    }
    let cancelled = false;
    apiSend<Quote>('/api/cart/quote', 'POST', { lines: current })
      .then((q) => {
        if (!cancelled) {
          setQuote(q);
          setQuoteError(null);
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setQuoteError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [linesKey]);

  // Growth Agent suggestion, once per page visit.
  const hasLines = (lines?.length ?? 0) > 0;
  useEffect(() => {
    if (!hasLines) return;
    const current = loadCart().map(({ productId, quantity }) => ({ productId, quantity }));
    // A holdout shopper gets { arm: 'holdout' } and sees no Growth Agent suggestion.
    apiSend<GrowthIntervention | { arm: 'holdout' }>('/api/ai/growth-action', 'POST', { lines: current, sessionId: getSessionId() })
      .then((reply) => setGrowthIntervention(holdoutResponse(reply) ? null : reply))
      .catch(() => {});
  }, [hasLines]);

  const updateQuantity = (idx: number, delta: number) => {
    if (!lines) return;
    const target = lines[idx];
    const product = products?.find((p) => p.id === target.productId);
    const max = Math.min(MAX_QTY, product?.inventory ?? MAX_QTY);
    const quantity = Math.min(max, target.quantity + delta);
    const next = quantity <= 0 ? lines.filter((_, i) => i !== idx) : lines.map((l, i) => (i === idx ? { ...l, quantity } : l));
    updateLines(next);
  };

  const removeItem = (idx: number) => {
    if (!lines) return;
    updateLines(lines.filter((_, i) => i !== idx));
  };

  const quotedLine = (productId: string) => quote?.lines.find((l) => l.productId === productId);
  const hasBundleLines = rows.some((r) => r.line.bundleActionId);

  if (lines === null || (lines.length > 0 && !products)) {
    return (
      <div className="min-h-screen bg-[#faf9f6] text-[#111318] font-sans pb-16">
        <Navbar />
        <p className="max-w-6xl mx-auto px-4 py-16 text-xs font-mono text-zinc-500 animate-pulse">Loading your cart...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#faf9f6] text-[#111318] font-sans pb-16">
      <Navbar />

      <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        <h1 className="text-2xl sm:text-3xl font-black text-zinc-900 tracking-tight">
          Shopping Cart ({rows.length} items)
        </h1>

        {rows.length === 0 ? (
          <div className="bg-white border border-zinc-200 rounded-3xl p-12 text-center space-y-4">
            <ShoppingBag className="w-12 h-12 text-zinc-300 mx-auto" />
            <h3 className="text-base font-bold text-zinc-900">Your cart is currently empty</h3>
            <Link
              href="/shop"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-900 text-white font-bold text-xs"
            >
              Browse Catalog Products
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
            {/* Left: Cart Items List */}
            <div className="lg:col-span-2 space-y-4">
              <div className="bg-white border border-zinc-200/80 rounded-2xl divide-y divide-zinc-100 shadow-subtle">
                {rows.map(({ line, idx, product }) => {
                  const priced = quotedLine(product.id);
                  const unitPrice = priced?.unitPrice ?? product.price;
                  return (
                    <div key={`${line.productId}-${line.bundleActionId ?? 'single'}`} className="p-4 sm:p-5 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-4">
                        <ProductImage
                          src={product.image}
                          alt={product.name}
                          category={product.category}
                          sizes="64px"
                          className="w-16 h-16 rounded-xl object-cover border border-zinc-100 shrink-0"
                        />
                        <div>
                          <h3 className="text-sm font-bold text-zinc-900 line-clamp-1">{product.name}</h3>
                          <span className="text-xs font-mono text-zinc-500 block mt-0.5">
                            {formatINR(unitPrice)} each
                            {unitPrice < product.price && (
                              <span className="ml-2 line-through text-zinc-400">{formatINR(product.price)}</span>
                            )}
                          </span>
                          {line.bundleActionId && (
                            <span className="text-[10px] font-bold text-teal-700 flex items-center gap-1 mt-0.5">
                              <Sparkles className="w-3 h-3" />
                              AI bundle item
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-4 shrink-0">
                        <div className="flex items-center gap-2 border border-zinc-200 rounded-lg p-1 text-xs font-bold">
                          <button
                            onClick={() => updateQuantity(idx, -1)}
                            aria-label={`Decrease quantity of ${product.name}`}
                            className="w-6 h-6 rounded hover:bg-zinc-100 flex items-center justify-center"
                          >
                            -
                          </button>
                          <span className="w-4 text-center font-mono">{line.quantity}</span>
                          <button
                            onClick={() => updateQuantity(idx, 1)}
                            aria-label={`Increase quantity of ${product.name}`}
                            className="w-6 h-6 rounded hover:bg-zinc-100 flex items-center justify-center"
                          >
                            +
                          </button>
                        </div>

                        <span className="text-sm font-extrabold text-zinc-900 w-20 text-right">
                          {formatINR(priced?.lineTotal ?? product.price * line.quantity)}
                        </span>

                        <button
                          onClick={() => removeItem(idx)}
                          aria-label={`Remove ${product.name}`}
                          className="p-1.5 text-zinc-400 hover:text-rose-600 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {hasBundleLines && quote && quote.discount === 0 && (
                <p className="text-xs text-amber-700 font-medium">
                  The AI bundle discount applies only while every item of the bundle is in your cart.
                </p>
              )}

              {/* Dynamic Growth Intervention Card */}
              {growthIntervention &&
                (growthIntervention.action === 'recommend_bundle' || growthIntervention.action === 'suggest_upsell') &&
                growthIntervention.expectedAdditionalRevenue > 0 && (
                <div className="p-5 rounded-2xl bg-teal-500/10 border border-teal-500/30 text-teal-950 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-teal-700 flex items-center gap-1.5 font-mono">
                      <Sparkles className="w-4 h-4" />
                      Revenue Growth Agent Bundle Recommendation
                      <SourceBadge source={growthIntervention.decision.source} />
                    </span>
                    <span className="text-xs font-extrabold text-teal-700">
                      +{formatINR(growthIntervention.expectedAdditionalRevenue)} AOV Lift
                    </span>
                  </div>

                  <p className="text-xs text-teal-900 font-medium leading-relaxed">{growthIntervention.reasoning}</p>
                </div>
              )}
            </div>

            {/* Right: Order Summary Card */}
            <div className="bg-white border border-zinc-200/80 rounded-2xl p-6 shadow-subtle space-y-6">
              <h3 className="text-base font-extrabold text-zinc-900">Order Summary</h3>

              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between text-zinc-600">
                  <span>Items Subtotal</span>
                  <span className="font-bold text-zinc-900">{quote ? formatINR(quote.subtotal) : '—'}</span>
                </div>
                {quote && quote.discount > 0 && (
                  <div className="flex items-center justify-between text-zinc-600">
                    <span>AI Bundle Discount</span>
                    <span className="font-bold text-emerald-600">−{formatINR(quote.discount)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between text-zinc-600">
                  <span>Estimated Express Delivery</span>
                  <span className="font-bold text-emerald-600">FREE</span>
                </div>
                <div className="pt-3 border-t border-zinc-100 flex items-center justify-between text-sm font-black text-zinc-900">
                  <span>Total Amount</span>
                  <span className="text-lg">{quote ? formatINR(quote.total) : '—'}</span>
                </div>
                {quoteError && <p className="text-rose-600 font-bold">{quoteError}</p>}
              </div>

              <button
                onClick={() => router.push('/checkout')}
                disabled={!quote || !!quoteError}
                className="w-full py-3.5 px-6 rounded-2xl bg-zinc-900 hover:bg-zinc-800 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Proceed to Checkout
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
