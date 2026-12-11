'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Terminal, Play, AlertTriangle, RotateCcw, CheckCircle2, LayoutDashboard, ArrowRight } from 'lucide-react';
import { runDemoScenario, resetDemoData } from '@/lib/demo/client';
import { useRole } from '@/lib/api/useRole';
import { Navbar } from '@/components/layout/Navbar';

export default function DemoControlPanelPage() {
  const [logs, setLogs] = useState<string[]>([
    'Antara Demo Control Panel initialized.',
    'System operating mode: AI Demo Mode (Zero-config deterministic fallback + Razorpay Test Mode)',
  ]);
  const [isRunning, setIsRunning] = useState(false);
  const { role, authEnabled, loading } = useRole();
  const canReset = !loading && (role === 'merchant' || !authEnabled);

  const addLog = (msg: string) => {
    setLogs((prev) => [`[${new Date().toLocaleTimeString('en-IN')}] ${msg}`, ...prev]);
  };

  const handleRunGrowthScenario = async () => {
    setIsRunning(true);
    addLog('Starting the 7-step growth scenario…');
    try {
      await runDemoScenario('growth', (step) => {
        addLog(`Step ${step.stepIndex}/${step.totalSteps}: ${step.title} (${step.agentName})`);
      });
      addLog('Growth run finished. The added revenue now shows on the dashboard.');
    } catch (err) {
      addLog(`Growth scenario failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    } finally {
      setIsRunning(false);
    }
  };

  const handleRunRecoveryScenario = async () => {
    setIsRunning(true);
    addLog('Starting the 5-step failed-payment scenario…');
    try {
      await runDemoScenario('recovery', (step) => {
        addLog(`Step ${step.stepIndex}/${step.totalSteps}: ${step.title}`);
      });
      addLog('Recovery run finished. Recovered revenue is updated.');
    } catch (err) {
      addLog(`Recovery scenario failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    } finally {
      setIsRunning(false);
    }
  };

  const handleResetData = async () => {
    setIsRunning(true);
    try {
      await resetDemoData();
      addLog('Demo state reset to initial seed values (30 products, 50 customers, 100+ events).');
    } catch (err) {
      addLog(`Reset failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div className="min-h-screen bg-paper text-ink font-sans pb-16">
      <Navbar />

      <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        <div className="flex items-center justify-between border-b border-zinc-200 pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-normal text-amber-700 mb-1">
              <Terminal className="w-4 h-4" />
              <span>Demo control center</span>
            </div>
            <h1 className="text-2xl text-zinc-900 tracking-tight">
              Guided scenario simulator
            </h1>
            <p className="text-xs text-zinc-500 mt-0.5">
              Run complete agentic commerce workflows from start to finish.
            </p>
          </div>

          <Link
            href="/dashboard"
            className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-normal text-xs flex items-center gap-1.5"
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            Open merchant dashboard
          </Link>
        </div>

        {/* Demo Triggers Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="p-6 sm:p-8 rounded-3xl bg-stone flex flex-col justify-between space-y-6">
            <div>
              <span className="font-mono text-[12px] text-zinc-500">01</span>
              <h3 className="mt-3 text-lg font-normal tracking-[-0.01em] text-ink">
                Run AI growth flow
              </h3>
              <p className="text-xs text-zinc-500 leading-relaxed mt-1">
                Walks through search intent → product recommendation → cart bundle cross-sell → Razorpay checkout → revenue attribution.
              </p>
            </div>

            <button
              onClick={handleRunGrowthScenario}
              disabled={isRunning}
              className="w-full h-11 px-4 rounded-xl bg-ink hover:bg-ink-2 text-cream text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" strokeWidth={1.5} />
              Run growth scenario (60s)
            </button>
          </div>

          <div className="p-6 sm:p-8 rounded-3xl bg-stone flex flex-col justify-between space-y-6">
            <div>
              <span className="font-mono text-[12px] text-zinc-500">02</span>
              <h3 className="mt-3 text-lg font-normal tracking-[-0.01em] text-ink">
                Simulate payment failure & recovery
              </h3>
              <p className="text-xs text-zinc-500 leading-relaxed mt-1">
                Simulates checkout payment failure → Recovery Agent trigger → Razorpay Payment Link generation → payment recovery completion.
              </p>
            </div>

            <button
              onClick={handleRunRecoveryScenario}
              disabled={isRunning}
              className="w-full h-11 px-4 rounded-xl border border-ink/15 hover:bg-paper text-ink text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              Simulate failed payment
            </button>
          </div>

          {canReset && (
          <div className="p-6 sm:p-8 rounded-3xl bg-stone flex flex-col justify-between space-y-6">
            <div>
              <span className="font-mono text-[12px] text-zinc-500">03</span>
              <h3 className="mt-3 text-lg font-normal tracking-[-0.01em] text-ink">
                Reset demo data state
              </h3>
              <p className="text-xs text-zinc-500 leading-relaxed mt-1">
                Restores store data to initial seeded baseline (30 products, 50 customers, 100+ events).
              </p>
            </div>

            <button
              onClick={handleResetData}
              disabled={isRunning}
              className="w-full py-3 px-4 rounded-xl border border-zinc-300 hover:bg-zinc-100 text-zinc-800 text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset all seed data
            </button>
          </div>
          )}
        </div>

        {/* Live Execution Terminal Log */}
        <div className="rounded-2xl bg-zinc-950 text-zinc-100 border border-zinc-800 p-6 space-y-3 font-mono">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-800 text-xs">
            <span className="text-teal-400 font-normal flex items-center gap-2">
              <Terminal className="w-4 h-4" />
              Execution output stream log
            </span>
            <span className="text-zinc-500 text-[12px]">Real-Time diagnostics</span>
          </div>

          <div className="h-48 overflow-y-auto space-y-1.5 text-xs text-zinc-300">
            {logs.map((log, idx) => (
              <div key={idx} className="leading-relaxed">
                {log}
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
