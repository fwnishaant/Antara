'use client';

import React, { useMemo, useState } from 'react';
import { Activity, BrainCircuit, UserCheck, ShieldAlert, CheckCircle2 } from 'lucide-react';
import { useApi } from '@/lib/api/hooks';
import { useLiveEvents } from '@/lib/api/useLiveUpdates';
import { LoadError } from '@/components/common/LoadError';
import { formatINR, formatDate } from '@/lib/utils';
import { AgentAction, CommerceEvent } from '@/types';
import { ExplainabilityDrawer } from '@/components/common/ExplainabilityDrawer';
import { SourceBadge } from '@/components/common/SourceBadge';
import { describeEvent } from '@/lib/eventLabels';

export default function ActivityDashboardPage() {
  const { data, error } = useApi<{ actions: AgentAction[]; events: CommerceEvent[] }>('/api/agents/activity');
  const actions = data?.actions ?? [];
  const live = useLiveEvents();
  // Pushed events show at once; the next fetch brings the same ids back, so dedupe by id.
  const events = useMemo(() => {
    const seen = new Set<string>();
    return [...live, ...(data?.events ?? [])]
      .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  }, [live, data?.events]);
  const [selectedAction, setSelectedAction] = useState<AgentAction | null>(null);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10 space-y-6 pb-12">
      <LoadError error={error} />
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4">
        <div>
          <h1 className="text-[28px] sm:text-4xl font-light leading-tight tracking-[-0.02em] text-ink">Activity</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-600">
            What shoppers did and what the agents decided, newest first.
          </p>
        </div>
      </div>

      {/* Customer events — live rows arrive over the stream */}
      <div className="bg-white border border-ink/[0.08] rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-ink/[0.06]">
          <h3 className="text-sm font-normal text-zinc-900">Customer events</h3>
        </div>
        {events.length === 0 ? (
          <p className="p-5 text-xs text-zinc-500">No customer events yet.</p>
        ) : (
          <ul className="divide-y divide-ink/[0.06] max-h-96 overflow-y-auto">
            {events.slice(0, 50).map((e) => {
              const { label, detail } = describeEvent(e);
              return (
                <li key={e.id} className="px-5 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <span className="text-xs font-normal text-zinc-900">{label}</span>
                    {detail && <span className="text-xs text-zinc-500 ml-2 truncate">{detail}</span>}
                    <span className="block text-[12px] text-zinc-400 font-mono truncate">
                      {e.customerName ?? e.customerId ?? 'guest'} · {e.sessionId}
                    </span>
                  </div>
                  <span className="text-[12px] text-zinc-400 font-mono shrink-0">{formatDate(e.timestamp)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Activity Timeline List */}
      <div className="bg-white border border-ink/[0.08] rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-ink/[0.06]">
          <h3 className="text-sm font-normal text-zinc-900">
            Log activity feed
          </h3>
        </div>

        <div className="divide-y divide-ink/[0.06]">
          {actions.map((act) => (
            <div
              key={act.id}
              onClick={() => setSelectedAction(act)}
              className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-teal-50/20 transition-colors cursor-pointer group"
            >
              <div className="flex items-start gap-4">
                <div className="p-2.5 rounded-xl bg-teal-50 text-teal-700 shrink-0 mt-0.5">
                  <BrainCircuit className="w-5 h-5 stroke-[2]" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-zinc-900">
                      {act.title}
                    </span>
                    <span className="text-[12px] font-mono px-2 py-0.5 rounded bg-zinc-100 text-zinc-600">
                      {act.agentName}
                    </span>
                    <SourceBadge source={act.decision?.source} />
                  </div>
                  <p className="text-xs text-zinc-500 mt-1">
                    Customer: <strong>{act.customerName}</strong> • {act.reason}
                  </p>
                </div>
              </div>

              <div className="text-right shrink-0">
                {act.attributedRevenue > 0 ? (
                  <span className="text-sm text-emerald-600 block">+{formatINR(act.attributedRevenue)}</span>
                ) : (
                  <span className="text-xs font-normal text-zinc-500 block" title="Expected, not yet earned">
                    exp. {formatINR(act.expectedRevenue)}
                  </span>
                )}
                <span className="text-[12px] text-zinc-400 font-mono block mt-0.5">
                  {formatDate(act.timestamp)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <ExplainabilityDrawer
        action={selectedAction}
        isOpen={!!selectedAction}
        onClose={() => setSelectedAction(null)}
      />
    </div>
  );
}
