export type LiveStatus = 'live' | 'reconnecting' | 'off';

/**
 * The server ends each stream after ~50 s and EventSource reconnects 3 s later (`retry: 3000`).
 * That planned gap is not an outage, so "reconnecting" shows only if the stream stays down longer
 * than this. Status stays 'live' in the gap, so SWR keeps its slow poll too.
 */
export const RECONNECT_GRACE_MS = 6_000;

export function createLiveStatusGate(set: (status: LiveStatus) => void, graceMs = RECONNECT_GRACE_MS) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  return {
    opened() {
      cancel();
      set('live');
    },
    dropped() {
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        set('reconnecting');
      }, graceMs);
    },
    closed() {
      cancel();
      set('off');
    },
  };
}
