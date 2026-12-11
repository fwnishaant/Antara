'use client';

import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Status } from '@/components/ui/Status';
import useSWR from 'swr';
import { useApi } from '@/lib/api/hooks';
import { apiSend } from '@/lib/api/client';
import { useRole } from '@/lib/api/useRole';
import { LoadError } from '@/components/common/LoadError';
import { SystemSettings } from '@/types';

const REASON: Record<string, string> = { no_key: 'no Gemini key', switched_off: 'switched to rules only' };

/** The part of /api/health this page reads. */
interface HealthMode {
  mode: { ai: 'live' | 'off'; aiReason?: string | null; aiModel?: string | null; razorpayLive: boolean; llmConnected: boolean; supabaseConnected: boolean };
}

export default function SettingsDashboardPage() {
  const { data: settings, error, mutate } = useApi<SystemSettings>('/api/settings');
  // /api/health is a public status endpoint without the { data } envelope, so it is read directly.
  const { data: mode } = useSWR<HealthMode>('/api/health', (p: string) => fetch(p, { cache: 'no-store' }).then((r) => r.json()), {
    refreshInterval: 60_000,
  });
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

  const health = mode?.mode;
  const failed = savedMsg.startsWith('Save failed');
  const live = settings?.aiMode === 'live';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10 space-y-3 pb-12">
      <LoadError error={error} />
      <PageHeader
        title="Settings"
        description="How the agents decide, and what the store is connected to."
        actions={savedMsg ? <Status tone={failed ? 'bad' : 'good'}>{savedMsg}</Status> : undefined}
      />

      <Card className="p-6 sm:p-8">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-start">
          <div className="max-w-2xl">
            <h2 className="text-lg font-normal tracking-[-0.01em]">How the agents decide</h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-600">
              Live AI asks Gemini for each decision and falls back to the built-in rules when Gemini is slow or unavailable.
              Rules only never calls Gemini. Live AI needs <span className="font-mono text-[13px]">GEMINI_API_KEY</span> on the
              server.
            </p>
            <div className="mt-4">
              <Status tone={settings ? (live ? 'good' : 'idle') : 'idle'}>
                {settings ? (live ? 'Live AI (Gemini)' : 'Rules only') : 'Loading…'}
              </Status>
            </div>
          </div>
          <Button
            variant="line"
            onClick={handleToggleMode}
            disabled={!settings || saving || isViewer}
            title={isViewer ? 'Read-only demo' : undefined}
            className="shrink-0"
          >
            <RefreshCw className="h-4 w-4" strokeWidth={1.5} />
            {live ? 'Switch to rules only' : 'Switch to live AI'}
          </Button>
        </div>
      </Card>

      <Card className="p-6 sm:p-8">
        <h2 className="text-lg font-normal tracking-[-0.01em]">Connections</h2>
        <p className="mt-2 text-sm text-zinc-600">Read from the server just now.</p>
        <dl className="mt-6 divide-y divide-ink/[0.06]">
          {[
            {
              name: 'Payments',
              detail: 'Razorpay',
              tone: health ? (health.razorpayLive ? 'good' : 'warn') : 'idle',
              value: health ? (health.razorpayLive ? 'Live keys' : 'Test simulator') : '…',
            },
            {
              name: 'Gemini key',
              detail: 'Used by live AI',
              tone: health ? (health.llmConnected ? 'good' : 'idle') : 'idle',
              value: health ? (health.llmConnected ? 'Set' : 'Not set, rules only') : '…',
            },
            {
              name: 'AI right now',
              detail: health?.aiModel ?? 'Model in use',
              tone: health ? (health.ai === 'live' ? 'good' : 'idle') : 'idle',
              value: health ? (health.ai === 'live' ? 'Live' : `Off, ${REASON[health.aiReason ?? ''] ?? 'rules only'}`) : '…',
            },
            {
              name: 'Database',
              detail: 'Where orders and events are stored',
              tone: health ? (health.supabaseConnected ? 'good' : 'warn') : 'idle',
              value: health ? (health.supabaseConnected ? 'Supabase' : 'In memory, resets on restart') : '…',
            },
          ].map((row) => (
            <div key={row.name} className="flex flex-col justify-between gap-2 py-4 sm:flex-row sm:items-center">
              <dt>
                <span className="block text-sm text-ink">{row.name}</span>
                <span className="text-[13px] text-zinc-500">{row.detail}</span>
              </dt>
              <dd>
                <Status tone={row.tone as 'good' | 'warn' | 'idle'}>{row.value}</Status>
              </dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  );
}
