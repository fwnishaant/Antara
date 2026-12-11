'use client';

import React, { useState } from 'react';
import { Users, Search, Filter, ShieldAlert, ShoppingCart, ArrowRight, Eye, ChevronRight } from 'lucide-react';
import { useApi } from '@/lib/api/hooks';
import { LoadError } from '@/components/common/LoadError';
import { formatINR, formatDate } from '@/lib/utils';
import { Customer, CustomerSegment, Product } from '@/types';

export default function CustomersDashboardPage() {
  const { data, error } = useApi<{ customers: Customer[]; segments: CustomerSegment[] }>('/api/customers');
  const customers = data?.customers ?? [];
  const segments = data?.segments ?? [];
  const { data: products = [] } = useApi<Product[]>('/api/products', { refreshMs: 30000 });
  // Track the selection by id so the profile panel shows live numbers on every refresh.
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId) ?? customers[0] ?? null;
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSegmentFilter, setSelectedSegmentFilter] = useState<string>('All');

  const filteredCustomers = customers.filter((c) => {
    const matchesQuery = c.name.toLowerCase().includes(searchQuery.toLowerCase()) || c.email.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesSegment = selectedSegmentFilter === 'All' || c.segment === selectedSegmentFilter;
    return matchesQuery && matchesSegment;
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10 space-y-6 pb-12">
      <LoadError error={error} />
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4">
        <div>
          <h1 className="text-[28px] sm:text-4xl font-light leading-tight tracking-[-0.02em] text-ink">Customers</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-600">
            Each shopper&apos;s intent, cart history and what the agents did for them.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by name or email..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 pr-4 py-1.5 rounded-xl border border-zinc-200 bg-white text-xs font-medium focus:outline-none focus:ring-2 focus:ring-teal-500 w-64"
            />
          </div>
        </div>
      </div>

      {/* Customer Segments Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {segments.map((seg) => {
          const isSelected = selectedSegmentFilter === seg.name;
          return (
            <div
              key={seg.id}
              onClick={() => setSelectedSegmentFilter(isSelected ? 'All' : seg.name)}
              className={`p-5 rounded-2xl bg-white border transition-colors cursor-pointer ${
                isSelected ? 'border-teal-500 ring-2 ring-teal-500/20 bg-teal-50/20' : 'border-ink/[0.08] hover:border-zinc-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-normal text-zinc-500">
                <span className="">{seg.name}</span>
                <span className="font-mono bg-zinc-100 px-2 py-0.5 rounded text-zinc-700">
                  {seg.customerCount} customers
                </span>
              </div>

              <div className="mt-3 flex items-baseline justify-between">
                <div>
                  <span className="text-lg text-zinc-900 block">
                    {formatINR(seg.averageOrderValue)}
                  </span>
                  <span className="text-[12px] text-zinc-400 font-medium">Avg order value</span>
                </div>
                <div className="text-right">
                  <span className="text-xs text-emerald-600 block">
                    {seg.conversionRate}%
                  </span>
                  <span className="text-[12px] text-zinc-400 font-medium">Conv rate</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Main Customers List & Detail Split Screen */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Customers Table */}
        <div className="lg:col-span-2 bg-white border border-ink/[0.08] rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-ink/[0.06] flex items-center justify-between">
            <h3 className="text-sm font-normal text-zinc-900">
              Customer Profiles ({filteredCustomers.length})
            </h3>
            {selectedSegmentFilter !== 'All' && (
              <span className="text-xs text-teal-600 font-normal">
                Filter: {selectedSegmentFilter} (
                <button onClick={() => setSelectedSegmentFilter('All')} className="underline">
                  Clear
                </button>
                )
              </span>
            )}
          </div>

          <div className="divide-y divide-ink/[0.06]">
            {filteredCustomers.map((cust) => {
              const isSelected = selectedCustomer?.id === cust.id;
              return (
                <div
                  key={cust.id}
                  onClick={() => setSelectedCustomerId(cust.id)}
                  className={`p-4 flex items-center justify-between hover:bg-zinc-50 transition-colors cursor-pointer ${
                    isSelected ? 'bg-teal-50/40 border-l-4 border-l-teal-600' : ''
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-full bg-zinc-900 text-white font-normal text-xs flex items-center justify-center shrink-0">
                      {cust.name.substring(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-normal text-zinc-900">
                          {cust.name}
                        </span>
                        {cust.hasFailedPayment && (
                          <span className="text-[12px] font-normal px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">
                            Failed payment
                          </span>
                        )}
                      </div>
                      <span className="text-[12px] text-zinc-500 block mt-0.5">
                        {cust.email} • {cust.segment}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-6 text-right">
                    <div>
                      <span className="text-xs font-mono text-teal-600 block">
                        Intent {cust.intentScore}/100
                      </span>
                      <span className="text-[12px] text-zinc-400">
                        {cust.intentCategory || 'Browsing'}
                      </span>
                    </div>
                    <div className="hidden sm:block">
                      <span className="text-xs text-zinc-900 block">
                        {formatINR(cust.lifetimeValue)}
                      </span>
                      <span className="text-[12px] text-zinc-400">{cust.ordersCount} orders</span>
                    </div>
                    <ChevronRight className="w-4 h-4 text-zinc-400" />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Selected Customer Profile Detail Drawer */}
        {selectedCustomer && (
          <div className="bg-white border border-ink/[0.08] rounded-2xl p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-ink/[0.06]">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-teal-700 text-white text-sm flex items-center justify-center">
                    {selectedCustomer.name.substring(0, 2).toUpperCase()}
                  </div>
                  <div>
                    <h3 className="text-sm font-normal text-zinc-900">
                      {selectedCustomer.name}
                    </h3>
                    <span className="text-xs text-zinc-500 font-mono">{selectedCustomer.id}</span>
                  </div>
                </div>
                <span className="text-xs text-teal-700 font-mono px-2.5 py-1 rounded-full bg-teal-50 border border-teal-200">
                  {selectedCustomer.intentScore} Intent Score
                </span>
              </div>

              {/* Customer Stats Grid */}
              <div className="grid grid-cols-2 gap-3 my-5">
                <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200">
                  <span className="text-[12px] text-zinc-400 font-normal block">Lifetime value</span>
                  <span className="text-base text-zinc-900 mt-0.5 block">
                    {formatINR(selectedCustomer.lifetimeValue)}
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200">
                  <span className="text-[12px] text-zinc-400 font-normal block">AI attributed</span>
                  <span className="text-base text-emerald-600 mt-0.5 block">
                    {formatINR(selectedCustomer.aiAttributedRevenue)}
                  </span>
                </div>
              </div>

              {/* Behavioral Profile Details */}
              <div className="space-y-4 text-xs">
                <div>
                  <span className="font-normal text-zinc-900 block mb-1">
                    Price sensitivity
                  </span>
                  <span className="capitalize font-mono px-2 py-0.5 rounded bg-zinc-100 text-zinc-700">
                    {selectedCustomer.priceSensitivity} Sensitivity
                  </span>
                </div>

                <div>
                  <span className="font-normal text-zinc-900 block mb-1">
                    Recently viewed products
                  </span>
                  <div className="space-y-1">
                    {selectedCustomer.viewedProductIds.map((pId) => {
                      const prod = products.find((p) => p.id === pId);
                      return (
                        <div key={pId} className="p-2 rounded bg-zinc-50 flex items-center justify-between">
                          <span className="truncate">{prod ? prod.name : pId}</span>
                          <span className="font-normal text-zinc-700">{prod ? formatINR(prod.price) : ''}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {selectedCustomer.hasFailedPayment && (
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 space-y-1">
                    <span className="font-normal flex items-center gap-1.5 text-xs text-rose-700">
                      <ShieldAlert className="w-4 h-4" />
                      Failed payment recovery opportunity
                    </span>
                    <p className="text-[12px] leading-relaxed">
                      Attempted ₹{selectedCustomer.failedPaymentAmount?.toLocaleString('en-IN')} checkout. Razorpay Payment Link recovery initiated.
                    </p>
                  </div>
                )}
              </div>
            </div>

            <div className="pt-4 border-t border-ink/[0.06] text-[12px] text-zinc-400 flex items-center justify-between">
              <span>Segment: {selectedCustomer.segment}</span>
              <span>Last Active: {formatDate(selectedCustomer.lastActive)}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
