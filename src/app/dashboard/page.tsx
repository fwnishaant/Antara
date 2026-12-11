'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Metric } from '@/components/ui/Metric';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Status } from '@/components/ui/Status';
import dynamic from 'next/dynamic';
import { ChartPlaceholder } from '@/components/charts/ChartPlaceholder';
import { useApi } from '@/lib/api/hooks';
import { LoadError } from '@/components/common/LoadError';
import { formatINR } from '@/lib/utils';

// The chart library is large: load it after the page shows, not before.
const RevenueAreaChart = dynamic(() => import('@/components/charts/RevenueAreaChart'), { ssr: false, loading: ChartPlaceholder });
import { AgentAction, AnalyticsSummary, GrowthOpportunity } from '@/types';
import { ExplainabilityDrawer } from '@/components/common/ExplainabilityDrawer';
import { AgentFlowDiagram } from '@/components/common/AgentFlowDiagram';

const MOCK_REVENUE_CHART = [
  { day: 'Mon', totalRevenue: 54000, aiAttributed: 9800 },
  { day: 'Tue', totalRevenue: 62000, aiAttributed: 12400 },
  { day: 'Wed', totalRevenue: 78000, aiAttributed: 18900 },
  { day: 'Thu', totalRevenue: 71000, aiAttributed: 14200 },
  { day: 'Fri', totalRevenue: 89000, aiAttributed: 21500 },
  { day: 'Sat', totalRevenue: 94000, aiAttributed: 24800 },
  { day: 'Sun', totalRevenue: 108000, aiAttributed: 31200 },
];

export default function DashboardOverviewPage() {
  // The overview also runs the Analyst agent (an LLM call in live mode), so poll it gently;
  // demo runs refresh it immediately through refreshAllData().
  const { data: overview, error: overviewError } = useApi<{ analytics: AnalyticsSummary }>('/api/analytics/overview', {
    refreshMs: 30000,
  });
  const { data: activity, error: activityError } = useApi<{ actions: AgentAction[] }>('/api/agents/activity');
  const { data: opportunities = [], error: opportunitiesError } = useApi<GrowthOpportunity[]>('/api/opportunities');
  const analytics = overview?.analytics;
  const actions = activity?.actions ?? [];
  const [selectedAction, setSelectedAction] = useState<AgentAction | null>(null);
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10 space-y-3 pb-16">
      <LoadError error={overviewError ?? activityError ?? opportunitiesError} />
      <PageHeader
        title="Overview"
        description="What the store earned, how much of it came from the agents, and what they did today."
        actions={
          <Button variant="line" href="/dashboard/experiment">
            Is the lift real? <ArrowUpRight className="h-4 w-4" strokeWidth={1.5} />
          </Button>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Metric label="Revenue" value={analytics ? formatINR(analytics.totalRevenue) : '—'} note="All orders, both groups" />
        <Metric
          label="From the agents"
          value={analytics ? formatINR(analytics.aiAttributedRevenue) : '—'}
          note={analytics ? `${analytics.aiRevenueContributionPercentage}% of revenue` : undefined}
        />
        <Metric label="Conversion" value={analytics ? `${analytics.conversionRate}%` : '—'} note="Sessions that ended in an order" />
        <Metric label="Average order" value={analytics ? formatINR(analytics.averageOrderValue) : '—'} note="Across paid orders" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Metric label="Recovered from failed payments" value={analytics ? formatINR(analytics.recoveredRevenue) : '—'} note="Through new payment links" />
        <Metric
          label="Agents running"
          value={analytics ? `${analytics.activeAgentsCount} of 5` : '—'}
          note={<Status tone={analytics && analytics.activeAgentsCount === 5 ? 'good' : 'warn'}>{analytics && analytics.activeAgentsCount === 5 ? 'All on' : 'Some paused'}</Status>}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 pt-3">
        <Card className="lg:col-span-2 p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
            <div>
              <h2 className="text-lg font-normal tracking-[-0.01em]">Revenue this week</h2>
              <p className="text-[13px] text-zinc-600 mt-1">All revenue against the part the agents brought in</p>
            </div>
            <div className="flex items-center gap-5 text-[13px] text-zinc-600">
              <span className="inline-flex items-center gap-2"><span className="h-2 w-4 rounded-full bg-ink" />All revenue</span>
              <span className="inline-flex items-center gap-2"><span className="h-2 w-4 rounded-full bg-honey" />From agents</span>
            </div>
          </div>
          <div className="h-72 w-full">
            <RevenueAreaChart data={MOCK_REVENUE_CHART} />
          </div>
        </Card>

        <Card tone="stone" className="p-6 sm:p-8 flex flex-col">
          <h2 className="text-lg font-normal tracking-[-0.01em]">Opportunities</h2>
          <p className="text-[13px] text-zinc-600 mt-1">Found by the rules in today&apos;s data</p>
          <div className="mt-5 flex-1 divide-y divide-ink/10">
            {opportunities.map((opp) => (
              <div key={opp.id} className="py-4 first:pt-0">
                <div className="flex items-center justify-between gap-3 text-[13px]">
                  <Status tone={opp.priority === 'high' ? 'bad' : 'warn'}>{opp.priority === 'high' ? 'High priority' : 'Worth a look'}</Status>
                  <span className="font-mono text-ink">+{formatINR(opp.potentialRevenue)}</span>
                </div>
                <p className="mt-2 text-sm font-normal leading-snug">{opp.title}</p>
                <p className="mt-1 text-[13px] leading-relaxed text-zinc-600">{opp.recommendedAction}</p>
              </div>
            ))}
          </div>
          <Button variant="ink" href="/dashboard/campaigns" className="mt-4 w-full">
            Open campaigns
          </Button>
        </Card>
      </div>

      <div className="pt-3">
        <AgentFlowDiagram activeStepId="growth" />
      </div>

      <Card className="p-6 sm:p-8">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-4">
          <div>
            <h2 className="text-lg font-normal tracking-[-0.01em]">Latest decisions</h2>
            <p className="text-[13px] text-zinc-600 mt-1">Open one to see why the agent did it</p>
          </div>
          <Link href="/dashboard/activity" className="text-[13px] text-zinc-600 underline decoration-ink/20 underline-offset-4 hover:text-ink">
            All activity
          </Link>
        </div>
        <div className="divide-y divide-ink/[0.08]">
          {actions.slice(0, 4).map((act) => (
            <button
              key={act.id}
              onClick={() => setSelectedAction(act)}
              className="group flex w-full flex-col gap-3 py-4 text-left sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-sm font-normal text-ink">{act.title}</span>
                  <span className="text-[13px] text-zinc-500">{act.agentName}</span>
                </div>
                <p className="mt-1 line-clamp-1 text-[13px] text-zinc-600">
                  {act.customerName} · {act.reason}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-4">
                <div className="text-right">
                  <span className="block font-mono text-sm text-ink">+{formatINR(act.attributedRevenue || act.expectedRevenue)}</span>
                  <span className="font-mono text-[12px] text-zinc-500">{act.confidence}% confidence</span>
                </div>
                <ChevronRight className="h-4 w-4 text-zinc-400 transition-transform group-hover:translate-x-0.5" strokeWidth={1.5} />
              </div>
            </button>
          ))}
        </div>
      </Card>

      <ExplainabilityDrawer action={selectedAction} isOpen={!!selectedAction} onClose={() => setSelectedAction(null)} />
    </div>
  );
}
