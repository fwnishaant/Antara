'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Search } from 'lucide-react';
import { useApi } from '@/lib/api/hooks';
import { trackEvent } from '@/lib/api/track';
import { formatINR } from '@/lib/utils';
import { Product } from '@/types';
import { Navbar } from '@/components/layout/Navbar';
import { AiShoppingAssistant } from '@/components/storefront/AiAssistant';
import { ProductImage } from '@/components/common/ProductImage';

export default function StorefrontPage() {
  const { data, error, isLoading } = useApi<Product[]>('/api/products', { refreshMs: 30000 });
  const products = data ?? [];
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [maxPrice] = useState<number>(15000);

  // Record a search once the shopper pauses typing.
  useEffect(() => {
    const query = searchQuery.trim();
    if (query.length < 3) return;
    const timer = setTimeout(() => trackEvent('SEARCH_PERFORMED', { query }), 800);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const categories = ['All', 'Electronics', 'Fashion', 'Fitness', 'Accessories', 'Home'];

  const filteredProducts = products.filter((p) => {
    const matchesCat = selectedCategory === 'All' || p.category === selectedCategory;
    const matchesQuery =
      p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.tags.some((t) => t.toLowerCase().includes(searchQuery.toLowerCase()));
    const matchesPrice = p.price <= maxPrice;
    return matchesCat && matchesQuery && matchesPrice;
  });

  return (
    <div className="min-h-screen bg-paper text-ink pb-16">
      <Navbar />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-8">
        <div className="flex flex-col justify-between gap-6 border-b border-ink/[0.08] pb-10 md:flex-row md:items-end">
          <div>
            <span className="text-[13px] text-zinc-500">AeroCraft · a demo store</span>
            <h1 className="mt-3 max-w-3xl text-[40px] font-light leading-[1.05] tracking-[-0.03em] sm:text-[56px]">
              Gear for runs, desks
              <br />
              <span className="text-zinc-400">and long trips.</span>
            </h1>
          </div>
          <p className="max-w-sm text-sm leading-relaxed text-zinc-600">
            Browse as a shopper. Depending on your group, agents may suggest bundles, offers and help at checkout, or leave you
            alone.
          </p>
        </div>

        <div className="z-20 -mx-4 md:sticky md:top-[104px] flex flex-col items-center justify-between gap-4 bg-paper px-4 py-4 sm:-mx-6 sm:px-6 md:flex-row lg:-mx-8 lg:px-8">
          <div className="flex w-full items-center gap-1 overflow-x-auto md:w-auto">
            {categories.map((cat) => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`h-9 whitespace-nowrap rounded-full px-4 text-[13px] transition-colors ${
                  selectedCategory === cat ? 'bg-ink text-cream' : 'text-zinc-600 hover:bg-stone hover:text-ink'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
          <div className="relative w-full md:w-80">
            <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" strokeWidth={1.5} />
            <input
              type="text"
              placeholder="Search, or describe what you need"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-10 w-full rounded-xl bg-stone pl-11 pr-4 text-sm placeholder:text-zinc-400 focus:outline-none"
            />
          </div>
        </div>

        {isLoading && <p className="py-6 text-[13px] text-zinc-500">Loading the catalogue…</p>}
        {error && !data && <p className="py-6 text-[13px] text-clay-700">Could not load products: {error.message}</p>}
        {data && filteredProducts.length === 0 && <p className="py-6 text-[13px] text-zinc-500">No products match your filters.</p>}

        <div className="mt-2 grid grid-cols-1 gap-x-4 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
          {filteredProducts.map((product, index) => (
            <Link key={product.id} href={`/shop/product/${product.id}`} className="group flex flex-col">
              <div className="relative aspect-[4/5] overflow-hidden rounded-2xl bg-stone">
                <ProductImage
                  src={product.image}
                  alt={product.name}
                  category={product.category}
                  priority={index < 4}
                  className="h-full w-full object-cover transition-transform duration-700 ease-[cubic-bezier(.22,1,.36,1)] group-hover:scale-[1.03]"
                />
                {product.originalPrice && (
                  <span className="absolute left-3 top-3 rounded-full bg-paper px-3 py-1 text-[12px] text-ink">
                    Save {formatINR(product.originalPrice - product.price)}
                  </span>
                )}
              </div>
              <div className="mt-4 flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="line-clamp-1 text-[15px] font-normal text-ink">{product.name}</h3>
                  <p className="mt-1 text-[13px] text-zinc-500">
                    {product.category} · {product.rating} ({product.reviewsCount})
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <span className="block text-[15px] tabular-nums">{formatINR(product.price)}</span>
                  {product.originalPrice && (
                    <span className="text-[12px] tabular-nums text-zinc-400 line-through">{formatINR(product.originalPrice)}</span>
                  )}
                </div>
              </div>
            </Link>
          ))}
        </div>
      </main>

      <AiShoppingAssistant />
    </div>
  );
}
