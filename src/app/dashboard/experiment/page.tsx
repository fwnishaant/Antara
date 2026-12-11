'use client';

import React, { useState } from 'react';
import { RotateCcw, Users } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Status } from '@/components/ui/Status';
import { Segmented } from '@/components/ui/Segmented';
import { intervalGeometry } from '@/lib/intervalGeometry';
import { useApi } from '@/lib/api/hooks';
import { useRole } from '@/lib/api/useRole';
import { ApiError, apiSend } from '@/lib/api/client';
import { LoadError } from '@/components/common/LoadError';
import { formatINR } from '@/lib/utils';
import { splitCheckText } from '@/lib/splitCheck';
import { intervalText, METHOD_TEXT, verdictText } from '@/lib/liftText';
import type { Arm, ExperimentReport, LiftEstimate } from '@/types';

const pct = (v: number, digits = 2) => `${(v * 100).toFixed(digits)}%`;
const signed = (s: string, v: number) => (v > 0 ? `+${s}` : s);

function SimChip({ show }: { show: boolean }) {
  if (!show) return null;
  return <span className="ml-2 align-middle font-mono text-[11px] text-honey-700">simulated</span>;
}

function Verdict({ report }: { report: ExperimentReport }) {
  if (!report.enoughData) {
    return <Status tone="idle">Not enough data yet (needs ≥100 sessions and ≥10 conversions per group)</Status>;
  }
  const sig = report.conversionLift.significant;
  return <Status tone={sig ? 'good' : 'warn'}>{verdictText(sig)}</Status>;
}

/** The sentence at the top: what happened to conversion, in words. */
function Headline({ report }: { report: ExperimentReport }) {
  const l = report.conversionLift;
  if (!report.enoughData) {
    return <>Not enough shoppers yet to say whether the AI group converts better than the holdout.</>;
  }
  const pts = Math.abs(l.diff * 100).toFixed(2);
  const lo = l.seqLow ?? l.ciLow;
  const hi = l.seqHigh ?? l.ciHigh;
  return (
    <>
      AI shoppers convert{' '}
      <span className="bg-[linear-gradient(transparent_62%,#f4cb8d_62%)]">
        {pts} points {l.diff >= 0 ? 'better' : 'worse'}
      </span>{' '}
      than the holdout. The 95% interval runs from {(lo * 100).toFixed(2)} to {(hi * 100).toFixed(2)} points
      {l.significant ? ', so the lift is real.' : ', which still includes zero.'}
    </>
  );
}

function ArmCard({ arm, report }: { arm: Arm; report: ExperimentReport }) {
  const a = report.arms[arm];
  const sim = report.includeSimulated;
  const title = arm === 'treatment' ? 'AI group' : 'Holdout, never sees AI';
  const share = arm === 'holdout' ? report.experiment.holdoutPercent : 100 - report.experiment.holdoutPercent;
  return (
    <Card tone="stone" className="p-6">
      <div className="mb-5 flex items-center justify-between">
        <h3 className="text-base font-normal">{title}</h3>
        <span className="font-mono text-[12px] text-zinc-500">{share}% of shoppers</span>
      </div>
      <dl className="grid grid-cols-2 gap-5">
        {[
          ['Sessions', a.sessions.toLocaleString('en-IN')],
          ['Conversion', pct(a.conversionRate)],
          ['Avg. order value', formatINR(Math.round(a.aov))],
          ['Revenue', formatINR(Math.round(a.revenue))],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-[13px] text-zinc-600">{label}</dt>
            <dd className="mt-1 text-[24px] font-light leading-none tracking-[-0.02em] tabular-nums">
              {value}
              <SimChip show={sim} />
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** The sample-ratio check: a red notice when the split is broken, a quiet line when it is fine. */
function SplitCheck({ report }: { report: ExperimentReport }) {
  const line = splitCheckText(report.sampleRatio);
  if (!line) return null;
  return line.tone === 'alarm' ? (
    <div role="alert" className="rounded-2xl bg-clay-50 px-5 py-4 text-sm text-clay-800">
      <Status tone="bad">{line.text}</Status>
    </div>
  ) : (
    <Status tone="good" className="text-zinc-600">
      {line.text}
    </Status>
  );
}

function LiftRow({ label, lift, format }: { label: string; lift: LiftEstimate; format: (v: number) => string }) {
  const lo = lift.seqLow ?? lift.ciLow;
  const hi = lift.seqHigh ?? lift.ciHigh;
  const g = intervalGeometry({ lo, hi, est: lift.diff });
  return (
    <div className="grid grid-cols-1 items-center gap-3 py-5 lg:grid-cols-[200px_1fr_minmax(0,320px)] lg:gap-6">
      <span className="text-sm">{label}</span>
      <div className="relative h-7" aria-hidden>
        <span className="absolute inset-x-0 top-1/2 h-px bg-ink/15" />
        <span className="absolute bottom-0.5 top-0.5 w-px bg-ink" style={{ left: `${g.zero}%` }} />
        <span
          className="absolute top-[9px] h-2.5 rounded-full transition-[left,width] duration-700"
          style={{ left: `${g.left}%`, width: `${g.width}%`, background: g.clearsZero ? '#1d3a2c' : '#f4cb8d' }}
        />
        <span className="absolute top-[7px] -ml-[7px] h-3.5 w-3.5 rounded-full bg-ink transition-[left] duration-700" style={{ left: `${g.dot}%` }} />
      </div>
      <span className="font-mono text-[12px] leading-relaxed text-zinc-600 lg:text-right">
        <span className="text-[13px] text-ink">{signed(format(lift.diff), lift.diff)}</span>
        {lift.relative !== null && <> ({signed(pct(lift.relative, 1), lift.relative)} relative)</>}
        <br />
        {intervalText(lift, format)}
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
      setMessage(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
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
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10 space-y-3 pb-16">
      <LoadError error={error} />
      <PageHeader
        title="Experiment"
        description="Holdout shoppers never see AI: no bundles, intent summaries, cart suggestions, assistant or recovery links."
        actions={
          <Segmented
            value={includeSimulated ? 'sim' : 'real'}
            onChange={(v) => setIncludeSimulated(v === 'sim')}
            options={[
              { value: 'real', label: 'Real shoppers' },
              { value: 'sim', label: 'With simulated' },
            ]}
          />
        }
      />

      {report && (
        <>
          <Card className="p-6 sm:p-10">
            <div className="text-[13px] text-zinc-600">
              Experiment {report.experiment.id} · started {new Date(report.experiment.startedAt).toLocaleDateString('en-IN')} · holdout{' '}
              {report.experiment.holdoutPercent}%
            </div>
            <p className="mt-4 max-w-4xl text-[24px] font-light leading-snug tracking-[-0.01em] sm:text-[32px]">
              <Headline report={report} />
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px]">
              <Verdict report={report} />
              {report.includeSimulated && <span className="text-honey-700">Includes simulated shoppers. These are not real results.</span>}
            </div>

            <div className="mt-8 rounded-2xl bg-stone px-6 py-1 divide-y divide-ink/10">
              <LiftRow label="Conversion rate (points)" lift={report.conversionLift} format={(v) => `${(v * 100).toFixed(2)} pp`} />
              <LiftRow label="Average order value" lift={report.aovLift} format={(v) => formatINR(Math.round(v))} />
              <LiftRow label="Revenue per session" lift={report.rpsLift} format={(v) => formatINR(Math.round(v))} />
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px] text-zinc-600">
              <SplitCheck report={report} />
              <span className="inline-flex items-center gap-2"><span className="h-2 w-4 rounded-full bg-forest" aria-hidden /> clears zero</span>
              <span className="inline-flex items-center gap-2"><span className="h-2 w-4 rounded-full bg-honey" aria-hidden /> includes zero</span>
            </div>
            <p className="mt-6 max-w-3xl text-[13px] leading-relaxed text-zinc-500">{METHOD_TEXT}</p>
          </Card>

          <div className="grid gap-3 md:grid-cols-2">
            <ArmCard arm="treatment" report={report} />
            <ArmCard arm="holdout" report={report} />
          </div>

          {!isViewer && (
            <Card className="p-6 sm:p-8 space-y-5">
              <h2 className="text-lg font-normal tracking-[-0.01em]">Merchant controls</h2>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-3 text-[13px] text-zinc-600">
                  Holdout %
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={holdout ?? report.experiment.holdoutPercent}
                    onChange={(e) => setHoldout(Math.max(0, Math.min(50, Math.round(Number(e.target.value) || 0))))}
                    className="h-10 w-20 rounded-xl border border-ink/10 bg-paper px-3 font-mono text-ink"
                  />
                </label>
                <Button variant="ink" onClick={restart} disabled={busy}>
                  <RotateCcw className="h-4 w-4" strokeWidth={1.5} /> Restart experiment
                </Button>
                <Button variant="line" onClick={simulate} disabled={busy}>
                  <Users className="h-4 w-4" strokeWidth={1.5} /> Simulate 200 shoppers
                </Button>
              </div>
              <p className="max-w-3xl text-[13px] leading-relaxed text-zinc-500">
                Restarting reshuffles every shopper into new groups and starts the numbers from zero. Simulated shoppers use assumed
                rates (4.5% vs 3.5% conversion) and are always labelled.
              </p>
              {message && <p className="text-[13px] text-forest-700">{message}</p>}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
