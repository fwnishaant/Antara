'use client';

import useSWR from 'swr';
import { ApiError, apiGet } from './client';
import { useLiveStatus } from './useLiveUpdates';

/** Fallback poll while the live stream is connected: pushed events revalidate sooner. */
const LIVE_REFRESH_MS = 60_000;
const POLL_REFRESH_MS = 4000;

/**
 * Reads an `/api` resource and keeps it fresh: every 60 s while the dashboard's live stream is
 * connected (pushed events revalidate immediately), every 4 s otherwise. An explicit `refreshMs`
 * always wins. Pass `null` as the path to skip fetching until a value is available.
 */
export function useApi<T>(path: string | null, opts?: { refreshMs?: number }) {
  const live = useLiveStatus() === 'live';
  const { data, error, isLoading, mutate } = useSWR<T, ApiError>(path, (p: string) => apiGet<T>(p), {
    refreshInterval: opts?.refreshMs ?? (live ? LIVE_REFRESH_MS : POLL_REFRESH_MS),
  });
  return { data, error, isLoading, mutate };
}
