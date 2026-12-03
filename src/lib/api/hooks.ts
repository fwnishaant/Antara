'use client';

import useSWR from 'swr';
import { ApiError, apiGet } from './client';

/**
 * Reads an `/api` resource and keeps it fresh by polling (default every 4 s).
 * Pass `null` as the path to skip fetching until a value is available.
 */
export function useApi<T>(path: string | null, opts?: { refreshMs?: number }) {
  const { data, error, isLoading, mutate } = useSWR<T, ApiError>(path, (p: string) => apiGet<T>(p), {
    refreshInterval: opts?.refreshMs ?? 4000,
  });
  return { data, error, isLoading, mutate };
}
