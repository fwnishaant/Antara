'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Sparkles, Star, ShoppingBag, ArrowLeft, Tag } from 'lucide-react';
import { useApi } from '@/lib/api/hooks';
import { apiSend } from '@/lib/api/client';
import { trackEvent } from '@/lib/api/track';
import { addLines, loadCart, writeCart, type CartLine } from '@/lib/cart';
import { getSessionId } from '@/lib/session';
import { holdoutResponse } from '@/lib/api/arm';
import { formatINR } from '@/lib/utils';
import { Product, type DecisionSource } from '@/types';
import { SourceBadge } from '@/components/common/SourceBadge';
import { Navbar } from '@/components/layout/Navbar';

import { ProductImage } from '@/components/common/ProductImage';

interface BundleOffer {
  actionId: string;
  primary: Product;
  companions: Product[];
  totalBefore: number;
  bundlePrice: number;
}

export default function ProductDetailPage() {
  const params = useParams();
  const router = useRouter();
  const productId = params?.id as string;

  const { data: product, error, isLoading } = useApi<Product>(productId ? `/api/products/${productId}` : null, {
    refreshMs: 30000,
  });
  const [bundle, setBundle] = useState<BundleOffer | null>(null);
  const [isAdded, setIsAdded] = useState(false);
  const [aiReason, setAiReason] = useState<{ text: string; source: DecisionSource } | null>(null);

  // Once per product: record the view, ask the Intent Agent, and get the Growth Agent's bundle.
  const loadedId = product?.id;
  const loadedName = product?.name;
  useEffect(() => {
    if (!loadedId || !loadedName) return;
    let cancelled = false;
    setBundle(null);
    setAiReason(null);

    trackEvent('PRODUCT_VIEWED', { productId: loadedId });

    const sessionId = getSessionId();
    // A holdout shopper gets { arm: 'holdout' } from both routes and sees no AI on this page.
    apiSend<{ summary: string; decision: { source: DecisionSource } } | { arm: 'holdout' }>('/api/ai/analyze-intent', 'POST', {
      searchQuery: loadedName,
      viewedProductIds: [loadedId],
      sessionId,
    })
      .then((intent) => {
        if (cancelled || holdoutResponse(intent) || !intent.summary) return;
        setAiReason({ text: intent.summary, source: intent.decision.source });
      })
      .catch(() => {});

    apiSend<BundleOffer | { arm: 'holdout' }>('/api/bundles', 'POST', { productId: loadedId, sessionId })
      .then((offer) => {
        if (cancelled || holdoutResponse(offer) || offer.companions.length === 0) return;
        setBundle(offer);
        trackEvent('AI_RECOMMENDATION_SHOWN', { productId: loadedId, actionId: offer.actionId });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [loadedId, loadedName]);

  if (isLoading && !product) {
    return (
      <div className="min-h-screen bg-[#faf9f6] font-sans">
        <Navbar />
        <p className="max-w-md mx-auto py-24 text-center text-xs font-mono text-zinc-500 animate-pulse">Loading product...</p>
      </div>
    );
  }

  if (!product) {
    return (
      <div className="min-h-screen bg-[#faf9f6] flex flex-col justify-between font-sans">
        <Navbar />
        <div className="max-w-md mx-auto py-24 text-center">
          <p className="text-sm font-bold text-zinc-600">
            {error && error.status !== 404 ? `Could not load this product: ${error.message}` : 'Product item not found.'}
          </p>
          <button onClick={() => router.push('/shop')} className="mt-4 text-xs font-bold text-teal-700 underline">
            Return to Storefront
          </button>
        </div>
      </div>
    );
  }

  const inStock = product.inventory > 0;

  const handleAddToCart = (includeBundle = false) => {
    const lines: CartLine[] =
      includeBundle && bundle
        ? [bundle.primary, ...bundle.companions].map((p) => ({ productId: p.id, quantity: 1, bundleActionId: bundle.actionId }))
        : [{ productId: product.id, quantity: 1 }];

    writeCart(addLines(loadCart(), lines));
    trackEvent(includeBundle ? 'AI_BUNDLE_ACCEPTED' : 'PRODUCT_ADDED_TO_CART', {
      productId: product.id,
      includeBundle,
      ...(includeBundle && bundle ? { actionId: bundle.actionId } : {}),
    });

    setIsAdded(true);
    setTimeout(() => {
      router.push('/cart');
    }, 800);
  };

  return (
    <div className="min-h-screen bg-[#faf9f6] text-[#111318] font-sans pb-16">
      <Navbar />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        <button
          onClick={() => router.push('/shop')}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-600 hover:text-zinc-900 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Storefront
        </button>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 items-start">
          {/* Left: Product Image */}
          <div className="rounded-3xl bg-white border border-zinc-200/80 p-4 shadow-subtle overflow-hidden">
            <div className="aspect-4/3 relative rounded-2xl overflow-hidden bg-zinc-100">
              <ProductImage
                src={product.image}
                alt={product.name}
                category={product.category}
                sizes="(min-width: 1024px) 50vw, 100vw"
                className="w-full h-full object-cover"
              />
            </div>
          </div>

          {/* Right: Product Details & AI Interventions */}
          <div className="space-y-6">
            <div>
              <span className="text-xs font-mono font-bold uppercase tracking-wider text-teal-700 bg-teal-50 px-3 py-1 rounded-full border border-teal-200">
                {product.category}
              </span>

              <h1 className="text-2xl sm:text-3xl font-black text-zinc-900 tracking-tight mt-3">
                {product.name}
              </h1>

              <div className="flex items-center gap-2 mt-2 text-xs text-zinc-500 font-medium">
                <div className="flex items-center gap-1 text-amber-500 font-bold">
                  <Star className="w-4 h-4 fill-current" />
                  <span>{product.rating}</span>
                </div>
                <span>•</span>
                <span>{product.reviewsCount} Verified Reviews</span>
                <span>•</span>
                {inStock ? (
                  <span className="text-emerald-600 font-bold">In Stock ({product.inventory} units)</span>
                ) : (
                  <span className="text-rose-600 font-bold">Out of Stock</span>
                )}
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-white border border-zinc-200 shadow-subtle space-y-2">
              <div className="flex items-baseline gap-3">
                <span className="text-3xl font-black text-zinc-900">
                  {formatINR(product.price)}
                </span>
                {product.originalPrice && (
                  <span className="text-sm text-zinc-400 line-through font-mono">
                    {formatINR(product.originalPrice)}
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-600 leading-relaxed">{product.description}</p>
            </div>

            {/* AI Intent Intelligence Note */}
            {aiReason && (
              <div className="p-4 rounded-2xl bg-teal-500/10 border border-teal-500/30 text-xs text-teal-900 space-y-1">
                <span className="font-bold uppercase text-[10px] tracking-wider text-teal-700 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  AI Intent Agent Rationale
                  <SourceBadge source={aiReason.source} className="ml-1" />
                </span>
                <p className="leading-relaxed font-medium">{aiReason.text}</p>
              </div>
            )}

            {/* AI Dynamic Bundle Cross-Sell Card */}
            {bundle && inStock && (
              <div className="p-5 rounded-2xl bg-zinc-900 text-white shadow-xl space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-bold uppercase tracking-widest text-teal-400 flex items-center gap-1.5">
                    <Tag className="w-4 h-4" />
                    AI Revenue Growth Bundle Offer (15% OFF)
                  </span>
                </div>

                <div className="space-y-2">
                  <div className="text-xs text-zinc-300 font-medium">
                    Combine <strong>{product.name}</strong> with complementary accessories:
                  </div>
                  {bundle.companions.map((b) => (
                    <div key={b.id} className="p-2.5 rounded-xl bg-zinc-800 flex items-center justify-between text-xs">
                      <span className="truncate">{b.name}</span>
                      <span className="font-bold text-teal-300 shrink-0 ml-2">{formatINR(b.price)}</span>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-zinc-800">
                  <div>
                    <span className="text-xs text-zinc-400 block font-mono">Bundle Special:</span>
                    <span className="text-xl font-black text-emerald-400">{formatINR(bundle.bundlePrice)}</span>
                    <span className="text-xs text-zinc-500 line-through ml-2 font-mono">{formatINR(bundle.totalBefore)}</span>
                  </div>

                  <button
                    onClick={() => handleAddToCart(true)}
                    className="px-4 py-2.5 rounded-xl bg-teal-500 hover:bg-teal-400 text-zinc-950 font-extrabold text-xs transition-all shadow-md"
                  >
                    Add Complete Bundle
                  </button>
                </div>
              </div>
            )}

            {/* Standard Add to Cart CTA */}
            <button
              onClick={() => handleAddToCart(false)}
              disabled={isAdded || !inStock}
              className="w-full py-3.5 px-6 rounded-2xl bg-zinc-900 hover:bg-zinc-800 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <ShoppingBag className="w-4 h-4" />
              {isAdded ? 'Added to Cart!' : inStock ? 'Add Single Item to Cart' : 'Out of Stock'}
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
