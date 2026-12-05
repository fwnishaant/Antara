'use client';

import useSWR from 'swr';
import { apiGet } from './client';

export type Role = 'merchant' | 'viewer';

interface Me {
  role: Role | null;
  authEnabled: boolean;
}

/**
 * Who is viewing the dashboard. The UI uses it only to show the read-only badge and to
 * disable controls; the server enforces the same rules on every API call.
 */
export function useRole(): { role: Role | null; authEnabled: boolean; loading: boolean; isViewer: boolean; refresh: () => void } {
  const { data, isLoading, mutate } = useSWR<Me>('/api/auth/me', (p: string) => apiGet<Me>(p), {
    revalidateOnFocus: true,
  });
  return {
    role: data?.role ?? null,
    authEnabled: data?.authEnabled ?? false,
    loading: isLoading,
    isViewer: data?.role === 'viewer',
    refresh: () => void mutate(),
  };
}
