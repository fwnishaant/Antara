import 'server-only';
import { repo } from '@/server/repo';
import type { CommerceEvent } from '@/types';

/*
 * Server-sent events for the live dashboard. Vercel functions cannot hold a connection open for
 * long, so each stream polls the events table by seq for `lifeMs` and then closes; the browser's
 * EventSource reconnects (after `retry`) with Last-Event-ID and picks up where it stopped.
 */

const BATCH = 100;

/*
 * seq is taken at insert but rows become visible at commit, so a lower seq can appear after a
 * higher one. A seq skipped over is held for up to GAP_WAIT_MS (a rolled-back insert never fills
 * its gap) and the browser's resume point stays before it, so a late event is pushed, not lost.
 */
export const GAP_WAIT_MS = 10_000;
/** Bigger holes are not late commits (e.g. a demo reset): don't wait on them. */
const MAX_GAP = 50;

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
      /** Skipped seqs → when first noticed. */
      const gaps = new Map<number, number>();
      /** Where a reconnect must resume: before the oldest gap still awaited. */
      const resumeId = () => (gaps.size ? Math.min(...gaps.keys()) - 1 : cursor);

      const push = (e: CommerceEvent) => {
        // Exposures are experiment bookkeeping (one per shopper visit) and simulated shoppers
        // exist only for the experiment report: neither is activity.
        if (e.type === 'EXPERIMENT_EXPOSED' || e.metadata?.simulated === true) return;
        sentId = resumeId();
        send(`id: ${sentId}\nevent: commerce\ndata: ${JSON.stringify(e)}\n\n`);
      };

      const tick = async () => {
        if (closed) return;
        try {
          const now = Date.now();
          if (gaps.size) {
            const filled = await repo.getEventsAfter(Math.min(...gaps.keys()) - 1, BATCH);
            if (closed) return;
            for (const e of filled) {
              if (e.seq !== undefined && gaps.delete(e.seq)) push(e);
            }
            for (const [seq, since] of gaps) if (now - since >= GAP_WAIT_MS) gaps.delete(seq);
          }
          const events = await repo.getEventsAfter(cursor, BATCH);
          if (closed) return;
          for (const e of events) {
            const seq = e.seq ?? cursor + 1;
            if (seq <= cursor) continue;
            if (seq - cursor - 1 <= MAX_GAP) for (let missing = cursor + 1; missing < seq; missing++) gaps.set(missing, now);
            cursor = seq;
            push(e);
          }
          if (resumeId() !== sentId) {
            sentId = resumeId();
            send(`id: ${sentId}\n\n`);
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
