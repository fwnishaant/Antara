'use client';

import React, { useState } from 'react';
import { Settings, ShieldCheck, Sliders, Key, CreditCard, RefreshCw } from 'lucide-react';
import { useApi } from '@/lib/api/hooks';
import { apiSend } from '@/lib/api/client';
import { useRole } from '@/lib/api/useRole';
import { LoadError } from '@/components/common/LoadError';
import { SystemSettings } from '@/types';

export default function SettingsDashboardPage() {
  const { data: settings, error, mutate } = useApi<SystemSettings>('/api/settings');
  const [savedMsg, setSavedMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const { isViewer } = useRole();

  const saveSettings = async (updates: Partial<SystemSettings>, successMsg: string) => {
    setSaving(true);
    try {
      const updated = await apiSend<SystemSettings>('/api/settings', 'PATCH', updates);
      await mutate(updated, { revalidate: false });
      setSavedMsg(successMsg);
    } catch (err) {
      setSavedMsg(`Save failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    } finally {
      setSaving(false);
      setTimeout(() => setSavedMsg(''), 3000);
    }
  };

  const handleToggleMode = () => {
    if (!settings) return;
    const newMode = settings.aiMode === 'demo' ? 'live' : 'demo';
    void saveSettings({ aiMode: newMode }, newMode === 'live' ? 'Live AI switched on' : 'Switched to rules only');
  };

  const handleAutonomyChange = (level: 1 | 2 | 3) => {
    void saveSettings({ autonomyLevel: level }, `Autonomy set to Level ${level}`);
  };

  return (
    <div className="max-w-4xl px-4 sm:px-6 lg:px-8 py-6 lg:py-10 space-y-6 pb-12">
      <LoadError error={error} />
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4">
        <div>
          <h1 className="text-[28px] sm:text-4xl font-light leading-tight tracking-[-0.02em] text-ink">Settings</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-600">
            How much the agents may do on their own, and how payments connect.
          </p>
        </div>

        {savedMsg && (
          <span
            className={`text-xs font-mono font-normal px-3 py-1 rounded-lg border ${
              savedMsg.startsWith('Save failed')
                ? 'text-red-700 bg-red-50 border-red-200'
                : 'text-teal-600 bg-teal-50 border-teal-200'
            }`}
          >
            {savedMsg}
          </span>
        )}
      </div>

      {/* AI Operating Mode */}
      <div className="p-6 rounded-2xl bg-white border border-ink/[0.08] space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-normal text-zinc-900 flex items-center gap-2">
              AI agent execution mode
            </h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              Live AI asks Gemini for each agent decision and falls back to the built-in rules if it is slow or
              unavailable. Rules only never calls Gemini. Live AI needs GEMINI_API_KEY in .env.local.
            </p>
          </div>

          <button
            onClick={handleToggleMode}
            disabled={!settings || saving || isViewer}
            title={isViewer ? 'Read-only demo' : undefined}
            className={`px-4 py-2 rounded-xl text-xs font-normal font-mono transition-colors flex items-center gap-2 ${
              settings?.aiMode === 'demo'
                ? 'bg-amber-500 text-white'
                : 'bg-teal-700 text-white'
            }`}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {settings ? (settings.aiMode === 'live' ? 'Live AI (Gemini)' : 'Rules only') : '…'}
          </button>
        </div>
      </div>

      {/* Integration Credentials Status */}
      <div className="p-6 rounded-2xl bg-white border border-ink/[0.08] space-y-4">
        <h3 className="text-base font-normal text-zinc-900 flex items-center gap-2">
          <Key className="w-4 h-4 text-teal-600" />
          Integration credentials & health status
        </h3>

        <div className="space-y-3 text-xs">
          <div className="p-4 rounded-xl border border-zinc-200 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <CreditCard className="w-5 h-5 text-teal-600" />
              <div>
                <span className="font-normal text-zinc-900 block">
                  Razorpay integration (Test mode)
                </span>
                <span className="text-zinc-500 font-mono text-[12px]">
                  Key ID: rzp_test_antara_demo_key
                </span>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 font-mono font-normal text-[12px] border border-emerald-200">
              ● Connected (Test Simulator Active)
            </span>
          </div>

          <div className="p-4 rounded-xl border border-zinc-200 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div>
                <span className="font-normal text-zinc-900 block">
                  LLM provider credentials
                </span>
                <span className="text-zinc-500 font-mono text-[12px]">
                  Gemini / openAI API key status
                </span>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 font-mono font-normal text-[12px] border border-amber-200">
              ● Demo Fallback Active (Zero Config)
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
