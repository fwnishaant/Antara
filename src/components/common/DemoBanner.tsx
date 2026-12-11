'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Play, RotateCcw, AlertTriangle } from 'lucide-react';
import { resetDemoData, runDemoScenario } from '@/lib/demo/client';
import { useRole } from '@/lib/api/useRole';

export const DemoBanner: React.FC = () => {
  const [isRunningDemo, setIsRunningDemo] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const finish = (message: string) => {
    setStatusMsg(message);
    setTimeout(() => {
      setIsRunningDemo(false);
      setStatusMsg('');
    }, 4000);
  };

  // Resetting wipes everyone's demo data, so only the merchant (or a local zero-keys run) may do it.
  const { role, authEnabled, loading } = useRole();
  const canReset = !loading && (role === 'merchant' || !authEnabled);

  const runScenario = async (scenario: 'growth' | 'recovery') => {
    setIsRunningDemo(true);
    setStatusMsg(scenario === 'growth' ? 'Running the growth scenario…' : 'Failing a payment, then recovering it…');
    try {
      await runDemoScenario(scenario, (step) => {
        setStatusMsg(`Step ${step.stepIndex}/${step.totalSteps}: ${step.title}${step.agentName ? ` (${step.agentName})` : ''}`);
      });
      finish(scenario === 'growth' ? 'Growth run finished. The dashboard is updated.' : 'Recovery run finished. Recovered revenue is updated.');
    } catch (err) {
      finish(`Demo failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
  };

  const handleResetData = async () => {
    try {
      await resetDemoData();
      setStatusMsg('Demo data is back to the starting seed');
    } catch (err) {
      setStatusMsg(`Reset failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
    setTimeout(() => setStatusMsg(''), 3000);
  };

  const btn =
    'inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12px] text-zinc-300 transition-colors hover:bg-ink-2 hover:text-cream disabled:opacity-50';
  return (
    <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-1 bg-ink px-4 py-1.5 text-[12px] text-zinc-400 sm:px-6 lg:px-8">
      <span className="inline-flex items-center gap-2">
        <span className="h-1.5 w-1.5 rounded-full bg-honey" aria-hidden />
        <span className="text-cream">Demo store</span>
        <span className="hidden sm:inline">· simulated payments and shoppers</span>
      </span>

      {statusMsg && (
        <span role="status" className="font-mono text-honey">
          {statusMsg}
        </span>
      )}

      <div className="flex items-center gap-1">
        <button onClick={() => runScenario('growth')} disabled={isRunningDemo} className={btn}>
          <Play className="h-3 w-3" strokeWidth={1.5} />
          Run the growth demo
        </button>
        <button onClick={() => runScenario('recovery')} disabled={isRunningDemo} className={btn}>
          <AlertTriangle className="h-3 w-3" strokeWidth={1.5} />
          Fail a payment
        </button>
        {canReset && (
          <button
            onClick={handleResetData}
            disabled={isRunningDemo}
            title="Reset demo data"
            aria-label="Reset demo data"
            className="grid h-7 w-7 place-items-center rounded-full text-zinc-400 transition-colors hover:bg-ink-2 hover:text-cream"
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        )}
        <Link href="/demo" className="ml-2 text-zinc-400 underline decoration-cream/20 underline-offset-4 transition-colors hover:text-cream">
          Control panel
        </Link>
      </div>
    </div>
  );
};
