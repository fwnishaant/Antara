'use client';

import React from 'react';
import { LineChart, TrendingUp, Filter, BarChart2, PieChart } from 'lucide-react';
import dynamic from 'next/dynamic';
import { ChartPlaceholder } from '@/components/charts/ChartPlaceholder';
import { useApi } from '@/lib/api/hooks';
import { LoadError } from '@/components/common/LoadError';
import { formatINR } from '@/lib/utils';
import { AnalyticsSummary } from '@/types';

// The chart library is large: load it after the page shows, not before.
const AttributionPieChart = dynamic(() => import('@/components/charts/AttributionPieChart'), { ssr: false, loading: ChartPlaceholder });

const ATTRIBUTION_BREAKDOWN = [
  { name: 'Accessory Bundles', value: 42800, color: '#f4cb8d' },
  { name: 'Razorpay Payment Links', value: 31450, color: '#131311' },
  { name: 'Cross-Sell Addons', value: 13070, color: '#c58a79' },
];

export default function AnalyticsDashboardPage() {
  // The overview also runs the Analyst agent (an LLM call in live mode), so poll it gently.
  const { data, error } = useApi<{ analytics: AnalyticsSummary }>('/api/analytics/overview', { refreshMs: 30000 });
  const analytics = data?.analytics;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10 space-y-6 pb-12">
      <LoadError error={error} />
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4">
        <div>
          <h1 className="text-[28px] sm:text-4xl font-light leading-tight tracking-[-0.02em] text-ink">Analytics</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-600">
            Revenue by channel, the conversion funnel and recovered carts.
          </p>
        </div>
      </div>

      {/* Attribution Pie Chart & Funnel Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Pie Breakdown */}
        <div className="bg-white border border-ink/[0.08] rounded-2xl p-6">
          <h3 className="text-base font-normal text-zinc-900 mb-1">
            AI revenue contribution channels
          </h3>
          <p className="text-xs text-zinc-500 mb-6">
            Total AI Attributed: {analytics ? formatINR(analytics.aiAttributedRevenue) : '—'}
          </p>

          <div className="h-64 w-full flex items-center justify-center">
            <AttributionPieChart data={ATTRIBUTION_BREAKDOWN} />
          </div>

          <div className="grid grid-cols-3 gap-2 mt-4 text-center">
            {ATTRIBUTION_BREAKDOWN.map((item) => (
              <div key={item.name} className="p-2 rounded-xl bg-zinc-50">
                <span className="w-2 h-2 rounded-full inline-block mr-1" style={{ backgroundColor: item.color }} />
                <span className="text-[12px] text-zinc-500 font-normal block">{item.name}</span>
                <span className="text-xs text-zinc-900">{formatINR(item.value)}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Funnel conversion stats */}
        <div className="bg-white border border-ink/[0.08] rounded-2xl p-6 flex flex-col justify-between">
          <div>
            <h3 className="text-base font-normal text-zinc-900 mb-1">
              Conversion funnel
            </h3>
            <p className="text-xs text-zinc-500 mb-6">
              Conversion progression across intent detection to Razorpay order capture
            </p>

            <div className="space-y-4 text-xs">
              <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200">
                <div className="flex justify-between font-normal text-zinc-900 mb-1">
                  <span>Storefront sessions & search queries</span>
                  <span>1,842 sessions</span>
                </div>
                <div className="w-full h-2 rounded-full bg-zinc-200">
                  <div className="h-2 rounded-full bg-zinc-900 w-full" />
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-teal-500/10 border border-teal-500/30">
                <div className="flex justify-between font-normal text-teal-900 mb-1">
                  <span>AI intent decoded & bundle offered</span>
                  <span>1,290 interventions</span>
                </div>
                <div className="w-full h-2 rounded-full bg-teal-200">
                  <div className="h-2 rounded-full bg-teal-600 w-[70%]" />
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30">
                <div className="flex justify-between font-normal text-amber-900 mb-1">
                  <span>Razorpay payment links deployed</span>
                  <span>246 links</span>
                </div>
                <div className="w-full h-2 rounded-full bg-amber-200">
                  <div className="h-2 rounded-full bg-amber-600 w-[35%]" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
