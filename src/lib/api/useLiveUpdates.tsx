'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { useSWRConfig } from 'swr';
import type { CommerceEvent } from '@/types';

/*
 * One EventSource per dashboard tab on /api/stream. Pushed events are kept (newest first, max 50)
 * for the activity feed, and every /api/ SWR key is revalidated, debounced, so the other widgets
 * catch up at once instead of waiting for their slow fallback poll.
 */

export type LiveStatus = 'live' | 'reconnecting' | 'off';

const MAX_EVENTS = 50;
const REVALIDATE_DEBOUNCE_MS = 500;

const LiveContext = createContext<{ status: LiveStatus; events: CommerceEvent[] }>({ status: 'off', events: [] });

export function LiveUpdatesProvider({ children }: { children: React.ReactNode }) {
  const { mutate } = useSWRConfig();
  const [status, setStatus] = useState<LiveStatus>('off');
  const [events, setEvents] = useState<CommerceEvent[]>([]);

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const source = new EventSource('/api/stream');
    let debounce: ReturnType<typeof setTimeout> | undefined;

    source.onopen = () => setStatus('live');
    source.onerror = () => setStatus('reconnecting');
    source.addEventListener('commerce', (msg) => {
      let event: CommerceEvent;
      try {
        event = JSON.parse((msg as MessageEvent<string>).data) as CommerceEvent;
      } catch {
        return;
      }
      setEvents((prev) => (prev.some((e) => e.id === event.id) ? prev : [event, ...prev].slice(0, MAX_EVENTS)));
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        void mutate((key) => typeof key === 'string' && key.startsWith('/api/'));
      }, REVALIDATE_DEBOUNCE_MS);
    });

    return () => {
      clearTimeout(debounce);
      source.close();
      setStatus('off');
    };
  }, [mutate]);

  return <LiveContext.Provider value={{ status, events }}>{children}</LiveContext.Provider>;
}

/** 'live' while the stream is connected, 'reconnecting' after a drop, 'off' outside the dashboard. */
export function useLiveStatus(): LiveStatus {
  return useContext(LiveContext).status;
}

/** Events pushed since this page opened, newest first (at most 50). */
export function useLiveEvents(): CommerceEvent[] {
  return useContext(LiveContext).events;
}
