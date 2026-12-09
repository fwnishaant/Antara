'use client';

import React, { useState } from 'react';
import { FlaskConical, Info, RotateCcw, Users } from 'lucide-react';
import { useApi } from '@/lib/api/hooks';
import { useRole } from '@/lib/api/useRole';
import { ApiError, apiSend } from '@/lib/api/client';
import { LoadError } from '@/components/common/LoadError';
import { formatINR } from '@/lib/utils';
import { splitCheckText } from '@/lib/splitCheck';
import type { Arm, ExperimentReport, LiftEstimate } from '@/types';

const pct = (v: number, digits = 2) => `${(v * 100).toFixed(digits)}%`;
const signed = (s: string, v: number) => (v > 0 ? `+${s}` : s);

function SimChip({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span className="ml-1.5 text-[9px] font-bold font-mono uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
      simulated
    </span>
  );
}

function Verdict({ report }: { report: ExperimentReport }) {
  if (!report.enoughData) {
    return (
      <span className="text-xs font-bold px-3 py-1.5 rounded-xl bg-zinc-100 text-zinc-700 border border-zinc-200">
        Not enough data yet (needs ≥100 sessions and ≥10 conversions per group)
      </span>
    );
  }
  return report.conversionLift.significant ? (
    <span className="text-xs font-bold px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200">
      Significant: the 95% interval excludes zero
    </span>
  ) : (
    <span className="text-xs font-bold px-3 py-1.5 rounded-xl bg-amber-50 text-amber-800 border border-amber-200">
      Not significant: the 95% interval includes zero
    </span>
  );
}

function ArmCard({ arm, report }: { arm: Arm; report: ExperimentReport }) {
  const a = report.arms[arm];
  const sim = report.includeSimulated;
  const title = arm === 'treatment' ? 'Treatment: sees AI' : 'Holdout: never sees AI';
  const share = arm === 'holdout' ? report.experiment.holdoutPercent : 100 - report.experiment.holdoutPercent;
  return (
    <div className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-5 shadow-subtle">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">{title}</h3>
        <span className="text-[10px] font-mono text-zinc-500">{share}% of shoppers</span>
      </div>
      <dl className="grid grid-cols-2 gap-4 text-xs">
        {[
          ['Sessions', a.sessions.toLocaleString('en-IN')],
          ['Conversion', pct(a.conversionRate)],
          ['Avg. order value', formatINR(Math.round(a.aov))],
          ['Revenue', formatINR(Math.round(a.revenue))],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-zinc-500">{label}</dt>
            <dd className="text-lg font-black text-zinc-900 dark:text-zinc-100">
              {value}
              <SimChip show={sim} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The sample-ratio check: a red notice when the split is broken, a quiet line when it is fine. */
function SplitCheck({ report }: { report: ExperimentReport }) {
  const line = splitCheckText(report.sampleRatio);
  if (!line) return null;
  return line.tone === 'alarm' ? (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
      {line.text}
    </div>
  ) : (
    <p className="text-[11px] font-mono text-zinc-500">{line.text}</p>
  );
}

function LiftRow({ label, lift, format }: { label: string; lift: LiftEstimate; format: (v: number) => string }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 py-3">
      <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">{label}</span>
      <span className="text-xs font-mono text-zinc-900 dark:text-zinc-100">
        {signed(format(lift.diff), lift.diff)}
        {lift.relative !== null && <span className="text-zinc-500"> ({signed(pct(lift.relative, 1), lift.relative)} relative)</span>}
        <span className="text-zinc-500">
          {' '}
          · 95% CI [{format(lift.ciLow)}, {format(lift.ciHigh)}]
        </span>
      </span>
    </div>
  );
}

export default function ExperimentPage() {
  const [includeSimulated, setIncludeSimulated] = useState(false);
  const { data: report, error, mutate } = useApi<ExperimentReport>(`/api/experiment?includeSimulated=${includeSimulated}`, { refreshMs: 30000 });
  const { isViewer } = useRole();
  const [holdout, setHoldout] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage(await fn());
      await mutate();
    } catch (err) {
      setMessage(err instanceof ApiError ? err.message : 'Something went wrong — please try again.');
    } finally {
      setBusy(false);
    }
  };

  const simulate = () =>
    run(async () => {
      const { inserted } = await apiSend<{ inserted: number }>('/api/demo/experiment-traffic', 'POST');
      setIncludeSimulated(true);
      return `Added ${inserted} simulated events (200 shoppers). Showing simulated traffic.`;
    });

  const restart = () => {
    const percent = holdout ?? report?.experiment.holdoutPercent ?? 20;
    if (!confirm(`Restart the experiment with ${percent}% holdout? The numbers so far start again from zero.`)) return;
    return run(async () => {
      await apiSend<ExperimentReport>('/api/experiment/restart', 'POST', { holdoutPercent: percent });
      return `New experiment started with ${percent}% holdout. Numbers start from zero.`;
    });
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-8 font-sans pb-12">
      <LoadError error={error} />
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-zinc-200/80 dark:border-zinc-800 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-teal-700 dark:text-teal-400 mb-1">
            <FlaskConical className="w-4 h-4" />
            <span>A/B holdout experiment</span>
          </div>
          <h1 className="text-2xl font-black text-zinc-900 dark:text-zinc-100 tracking-tight">Measured AI Impact</h1>
          <p className="text-xs text-zinc-500 mt-0.5 max-w-2xl">
            Holdout shoppers never see AI: no bundles, intent summaries, cart suggestions, assistant or recovery links. Lift = treatment −
            holdout, with a 95% confidence interval (Wald for conversion, Welch for order value).
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer select-none">
          <input type="checkbox" checked={includeSimulated} onChange={(e) => setIncludeSimulated(e.target.checked)} className="accent-teal-600" />
          Include simulated traffic
        </label>
      </div>

      {report && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Verdict report={report} />
            <span className="text-[11px] font-mono text-zinc-500">
              Experiment {report.experiment.id} · started {new Date(report.experiment.startedAt).toLocaleDateString('en-IN')}
            </span>
            {report.includeSimulated && (
              <span className="text-[11px] font-semibold text-amber-700">Numbers include simulated shoppers. They are not real results.</span>
            )}
          </div>

          <SplitCheck report={report} />

          <div className="grid md:grid-cols-2 gap-4">
            <ArmCard arm="treatment" report={report} />
            <ArmCard arm="holdout" report={report} />
          </div>

          <div className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-5 shadow-subtle">
            <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 mb-1">
              Lift from AI
              <SimChip show={report.includeSimulated} />
            </h3>
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
              <LiftRow label="Conversion rate (percentage points)" lift={report.conversionLift} format={(v) => `${(v * 100).toFixed(2)} pp`} />
              <LiftRow label="Average order value" lift={report.aovLift} format={(v) => formatINR(Math.round(v))} />
              <LiftRow label="Revenue per session" lift={report.rpsLift} format={(v) => formatINR(Math.round(v))} />
            </div>
          </div>

          {!isViewer && (
            <div className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-5 shadow-subtle space-y-4">
              <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">Merchant controls</h3>
              <div className="flex flex-wrap items-center gap-3">
                <label className="text-xs text-zinc-600 dark:text-zinc-400 flex items-center gap-2">
                  Holdout %
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={holdout ?? report.experiment.holdoutPercent}
                    onChange={(e) => setHoldout(Math.max(0, Math.min(50, Math.round(Number(e.target.value) || 0))))}
                    className="w-16 px-2 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-transparent font-mono"
                  />
                </label>
                <button
                  onClick={restart}
                  disabled={busy}
                  className="flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Restart experiment
                </button>
                <button
                  onClick={simulate}
                  disabled={busy}
                  className="flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                >
                  <Users className="w-3.5 h-3.5" /> Simulate 200 shoppers
                </button>
              </div>
              <p className="flex items-start gap-1.5 text-[11px] text-zinc-500">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                Restarting reshuffles every shopper into new groups and starts the numbers from zero. Simulated shoppers use assumed
                rates (4.5% vs 3.5% conversion) and are always labelled.
              </p>
              {message && <p className="text-xs font-semibold text-teal-700 dark:text-teal-400">{message}</p>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
