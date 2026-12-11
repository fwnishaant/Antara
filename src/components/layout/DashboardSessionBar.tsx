'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import { Eye, LogOut, ShieldCheck } from 'lucide-react';
import { apiSend } from '@/lib/api/client';
import { useRole } from '@/lib/api/useRole';
import { useLiveStatus } from '@/lib/api/useLiveUpdates';

function LiveDot() {
  const status = useLiveStatus();
  if (status === 'off') return null;
  const live = status === 'live';
  return (
    <span
      className="inline-flex items-center gap-2 text-[13px] text-ink"
      title={live ? 'New activity appears as it happens' : 'Connection dropped; reconnecting. Pages still refresh every few seconds.'}
    >
      <span className={`h-2 w-2 rounded-full ${live ? 'bg-forest-500' : 'bg-honey-500'}`} />
      {live ? 'Live' : 'Reconnecting…'}
    </span>
  );
}

/**
 * Thin bar on every dashboard page: live-updates status, who is signed in (merchant or read-only
 * demo) and Sign out. With login off (local zero-keys demo) only the live status shows.
 */
export function DashboardSessionBar() {
  const router = useRouter();
  const { role, authEnabled, isViewer } = useRole();
  const signedIn = authEnabled && !!role;

  const signOut = async () => {
    await apiSend('/api/auth/signout', 'POST').catch(() => undefined);
    router.replace('/login');
    router.refresh();
  };

  return (
    <div className="border-b border-ink/[0.08] bg-paper">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-end gap-5">
        <LiveDot />
        {signedIn &&
          (isViewer ? (
            <span
              className="inline-flex items-center gap-2 text-[13px] text-zinc-600"
              title="You are viewing a read-only demo. Changes are disabled."
            >
              <Eye className="h-4 w-4" strokeWidth={1.5} />
              Read-only demo
            </span>
          ) : (
            <span className="inline-flex items-center gap-2 text-[13px] text-zinc-600">
              <ShieldCheck className="h-4 w-4" strokeWidth={1.5} />
              Merchant
            </span>
          ))}
        {signedIn && (
          <button
            type="button"
            onClick={signOut}
            className="inline-flex h-9 items-center gap-2 rounded-full px-4 text-[13px] text-zinc-600 transition-colors hover:bg-stone hover:text-ink"
          >
            <LogOut className="h-4 w-4" strokeWidth={1.5} />
            Sign out
          </button>
        )}
      </div>
    </div>
  );
}
