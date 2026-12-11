'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Eye, Loader2, LogIn } from 'lucide-react';
import { ApiError, apiSend } from '@/lib/api/client';
import { prefetchPage } from '@/lib/api/prefetch';

/** Only same-site dashboard paths are allowed as the post-login destination (no open redirect). */
function safeNext(next: string | null): string {
  return next && next.startsWith('/dashboard') ? next : '/dashboard';
}

function LoginForm() {
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'merchant' | 'demo' | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A first visit otherwise pays a serverless cold start for the sign-in and again for each
  // dashboard read. Wake those functions while the visitor reads. (No router.prefetch of the
  // dashboard here: signed out, it caches the middleware's redirect back to /login, and the
  // router then replays that redirect after sign-in, leaving the button spinning.)
  useEffect(() => {
    void fetch('/api/auth/demo', { cache: 'no-store' }).catch(() => undefined);
  }, []);

  const go = async (kind: 'merchant' | 'demo') => {
    setBusy(kind);
    setError(null);
    try {
      if (kind === 'merchant') await apiSend('/api/auth/login', 'POST', { email, password });
      else await apiSend('/api/auth/demo', 'POST');
      prefetchPage(next); // start the dashboard reads now, in parallel with the page change
      router.replace(next);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'RATE_LIMITED') setError('Too many attempts. Please wait a minute.');
      else if (err instanceof ApiError && err.code === 'AUTH_DISABLED') setError('Login is off on this deployment.');
      else if (err instanceof ApiError && err.code === 'AUTH_MISCONFIGURED') setError('Login is not configured correctly on this deployment.');
      else if (err instanceof ApiError && err.code === 'DEMO_LOGIN_UNAVAILABLE') setError('The demo account is not set up yet.');
      else setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
      setBusy(null);
    }
  };

  return (
    <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-6">
      <h1 className="text-lg font-normal text-zinc-900">Merchant sign in</h1>
      <p className="mt-1 text-xs text-zinc-500">The dashboard shows live orders, AI decisions and revenue.</p>

      <form
        className="mt-5 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void go('merchant');
        }}
      >
        <label className="block">
          <span className="text-xs font-normal text-zinc-700">Email</span>
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full rounded-xl border border-zinc-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
          />
        </label>
        <label className="block">
          <span className="text-xs font-normal text-zinc-700">Password</span>
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full rounded-xl border border-zinc-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
          />
        </label>
        <button
          type="submit"
          disabled={busy !== null}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-normal text-white hover:bg-teal-800 disabled:opacity-60"
        >
          {busy === 'merchant' ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
          Sign in
        </button>
      </form>

      <div className="my-5 flex items-center gap-3 text-[12px] font-normal text-zinc-400">
        <span className="h-px flex-1 bg-zinc-200" />
        or
        <span className="h-px flex-1 bg-zinc-200" />
      </div>

      <button
        type="button"
        onClick={() => void go('demo')}
        disabled={busy !== null}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-normal text-amber-900 hover:bg-amber-100 disabled:opacity-60"
      >
        {busy === 'demo' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
        Try the demo (read-only)
      </button>
      <p className="mt-2 text-center text-[12px] text-zinc-500">No password needed. You can look at everything but change nothing.</p>

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

export default function LoginPage() {
  return (
    <main className="flex min-h-[calc(100vh-4rem)] items-center justify-center bg-zinc-50 px-4 py-12">
      <Suspense fallback={null}>
        <LoginForm />
      </Suspense>
    </main>
  );
}
