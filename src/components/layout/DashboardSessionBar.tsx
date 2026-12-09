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
      className={`inline-flex items-center gap-1.5 text-xs font-semibold ${live ? 'text-emerald-700' : 'text-amber-700'}`}
      title={live ? 'New activity appears as it happens' : 'Connection dropped; reconnecting. Pages still refresh every few seconds.'}
    >
      <span className={`w-2 h-2 rounded-full ${live ? 'bg-emerald-500' : 'bg-amber-500'}`} />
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
    <div className="border-b border-zinc-200/80 bg-white/80 backdrop-blur-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-11 flex items-center justify-end gap-3 font-sans">
        <LiveDot />
        {signedIn &&
          (isViewer ? (
            <span
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold"
              title="You are viewing a read-only demo. Changes are disabled."
            >
              <Eye className="w-3.5 h-3.5" />
              Demo · read-only
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700">
              <ShieldCheck className="w-3.5 h-3.5" />
              Merchant
            </span>
          ))}
        {signedIn && (
          <button
            type="button"
            onClick={signOut}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        )}
      </div>
    </div>
  );
}
