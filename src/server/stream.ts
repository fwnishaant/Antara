import 'server-only';
import { repo } from '@/server/repo';

/*
 * Server-sent events for the live dashboard. Vercel functions cannot hold a connection open for
 * long, so each stream polls the events table by seq for `lifeMs` and then closes; the browser's
 * EventSource reconnects (after `retry`) with Last-Event-ID and picks up where it stopped.
 */

const BATCH = 100;
const enc = new TextEncoder();

export interface StreamOptions {
  cursor: number;
  signal: AbortSignal;
  pollMs?: number;
  lifeMs?: number;
  heartbeatMs?: number;
}

export function streamEvents({ cursor, signal, pollMs = 2000, lifeMs = 50_000, heartbeatMs = 15_000 }: StreamOptions): ReadableStream<Uint8Array> {
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let close = () => {};

  return new ReadableStream<Uint8Array>({
    start(controller) {
      close = () => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', close);
        try {
          controller.close();
        } catch {
          // already closed by the reader
        }
      };
      if (signal.aborted) return close();
      signal.addEventListener('abort', close);

      const send = (text: string) => controller.enqueue(enc.encode(text));
      send('retry: 3000\n\n');
      // An id-only message moves the browser's Last-Event-ID without dispatching an event, so a
      // reconnect after a quiet stream resumes here instead of at "now" (which would skip events).
      let sentId = cursor;
      send(`id: ${cursor}\n\n`);
      const started = Date.now();
      let lastBeat = started;

      const tick = async () => {
        if (closed) return;
        try {
          const events = await repo.getEventsAfter(cursor, BATCH);
          if (closed) return;
          for (const e of events) {
            cursor = e.seq ?? cursor;
            // Exposures are experiment bookkeeping (one per shopper visit), not activity.
            if (e.type === 'EXPERIMENT_EXPOSED') continue;
            send(`id: ${e.seq}\nevent: commerce\ndata: ${JSON.stringify(e)}\n\n`);
            sentId = cursor;
          }
          if (cursor !== sentId) {
            send(`id: ${cursor}\n\n`);
            sentId = cursor;
          }
        } catch (err) {
          // A failed poll is retried on the next tick; the stream stays open.
          console.error('[stream] poll failed', err);
        }
        if (closed) return;
        const now = Date.now();
        if (now - lastBeat >= heartbeatMs) {
          send(': ping\n\n');
          lastBeat = now;
        }
        if (now - started >= lifeMs) return close();
        timer = setTimeout(tick, pollMs);
      };
      void tick();
    },
    cancel() {
      close();
    },
  });
}
