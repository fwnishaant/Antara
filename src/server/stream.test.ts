import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { auth } from '@/server/auth';
import { GAP_WAIT_MS, streamEvents } from '@/server/stream';
import type { CommerceEvent } from '@/types';
import { GET as streamRoute } from '@/app/api/stream/route';
import type { NewEvent } from '@/server/repo/types';

const view = (n: number): NewEvent => ({ type: 'PRODUCT_VIEWED', customerId: 'guest', sessionId: 'sess_stream_1', metadata: { n } });

/** Reads a stream in the background and keeps everything it emitted as one string. */
function collect(stream: ReadableStream<Uint8Array>) {
  const out = { text: '', done: false };
  const reader = stream.getReader();
  const dec = new TextDecoder();
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      out.text += dec.decode(value);
    }
    out.done = true;
  })();
  return out;
}
const ids = (text: string) => [...text.matchAll(/^id: (\d+)\nevent: commerce$/gm)].map((m) => Number(m[1]));
/** The last id the browser would remember (EventSource keeps it even from an id-only message). */
const lastId = (text: string) => Number([...text.matchAll(/^id: (\d+)$/gm)].pop()?.[1]);
const payloads = (text: string) => [...text.matchAll(/^data: (.+)$/gm)].map((m) => JSON.parse(m[1]));

beforeEach(async () => {
  vi.useFakeTimers();
  await repo.resetDemoData();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('streamEvents', () => {
  it('starts with a retry line', async () => {
    const out = collect(streamEvents({ cursor: await repo.latestEventSeq(), signal: new AbortController().signal }));
    await vi.advanceTimersByTimeAsync(10);
    expect(out.text.startsWith('retry: 3000\n\n')).toBe(true);
  });

  it('emits events recorded after the cursor with their seq as id', async () => {
    const out = collect(streamEvents({ cursor: await repo.latestEventSeq(), signal: new AbortController().signal, pollMs: 1000 }));
    const e = await repo.recordEvent(view(1));
    await vi.advanceTimersByTimeAsync(1100);
    expect(ids(out.text)).toEqual([e.seq]);
    expect(out.text).toContain(`id: ${e.seq}\nevent: commerce\ndata: `);
    expect(payloads(out.text)[0]).toMatchObject({ id: e.id, type: 'PRODUCT_VIEWED' });
  });

  it('resumes after Last-Event-ID', async () => {
    const e1 = await repo.recordEvent(view(1));
    const e2 = await repo.recordEvent(view(2));
    const out = collect(streamEvents({ cursor: e1.seq!, signal: new AbortController().signal, pollMs: 1000 }));
    await vi.advanceTimersByTimeAsync(100);
    const e3 = await repo.recordEvent(view(3));
    await vi.advanceTimersByTimeAsync(2100);
    expect(ids(out.text)).toEqual([e2.seq, e3.seq]);
  });

  it('does not push experiment exposures (bookkeeping, not activity)', async () => {
    const out = collect(streamEvents({ cursor: await repo.latestEventSeq(), signal: new AbortController().signal, pollMs: 1000 }));
    await repo.recordEvent({ type: 'EXPERIMENT_EXPOSED', customerId: 'guest', sessionId: 'sess_x_1', metadata: { experimentId: 'exp_1', arm: 'treatment' } });
    const e = await repo.recordEvent(view(1));
    await vi.advanceTimersByTimeAsync(1100);
    expect(ids(out.text)).toEqual([e.seq]);
  });

  it('tells the browser its position even when nothing is pushed', async () => {
    const start = await repo.latestEventSeq();
    const out = collect(streamEvents({ cursor: start, signal: new AbortController().signal, pollMs: 1000 }));
    await vi.advanceTimersByTimeAsync(100);
    expect(lastId(out.text)).toBe(start);
    const exposure = await repo.recordEvent({ type: 'EXPERIMENT_EXPOSED', customerId: 'guest', sessionId: 'sess_q_1', metadata: { experimentId: 'exp_1', arm: 'treatment' } });
    await vi.advanceTimersByTimeAsync(1100);
    expect(ids(out.text)).toEqual([]);
    expect(lastId(out.text)).toBe(exposure.seq);
  });

  it('sends a heartbeat every 15 s', async () => {
    const out = collect(streamEvents({ cursor: await repo.latestEventSeq(), signal: new AbortController().signal, pollMs: 1000 }));
    await vi.advanceTimersByTimeAsync(14_000);
    expect(out.text).not.toContain(': ping');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(out.text.match(/: ping\n\n/g)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(out.text.match(/: ping\n\n/g)).toHaveLength(2);
  });

  it('closes after lifeMs', async () => {
    const out = collect(streamEvents({ cursor: 0, signal: new AbortController().signal, pollMs: 1000, lifeMs: 5000 }));
    await vi.advanceTimersByTimeAsync(4000);
    expect(out.done).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(out.done).toBe(true);
  });

  it('stops when the request is aborted', async () => {
    const ctl = new AbortController();
    const spy = vi.spyOn(repo, 'getEventsAfter');
    const out = collect(streamEvents({ cursor: 0, signal: ctl.signal, pollMs: 1000 }));
    await vi.advanceTimersByTimeAsync(2500);
    ctl.abort();
    await vi.advanceTimersByTimeAsync(10);
    const calls = spy.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(spy.mock.calls.length).toBe(calls);
    expect(out.done).toBe(true);
  });
});

describe('GET /api/stream', () => {
  const open = (init: { headers?: Record<string, string>; signal?: AbortSignal; query?: string } = {}) =>
    streamRoute(new Request(`http://localhost/api/stream${init.query ?? ''}`, { headers: init.headers, signal: init.signal }));

  it('stream needs a viewer', async () => {
    vi.spyOn(auth, 'currentRole').mockResolvedValue(null);
    expect((await open()).status).toBe(401);
  });

  it('starts at the latest seq when no cursor is given', async () => {
    vi.spyOn(auth, 'currentRole').mockResolvedValue('viewer');
    await repo.recordEvent(view(1));
    const ctl = new AbortController();
    const res = await open({ signal: ctl.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    expect(res.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
    const out = collect(res.body!);
    const fresh = await repo.recordEvent(view(2));
    await vi.advanceTimersByTimeAsync(2500);
    expect(ids(out.text)).toEqual([fresh.seq]);
    ctl.abort();
  });

  it('resumes from the Last-Event-ID header, else ?cursor=', async () => {
    vi.spyOn(auth, 'currentRole').mockResolvedValue('viewer');
    const e1 = await repo.recordEvent(view(1));
    const e2 = await repo.recordEvent(view(2));
    for (const init of [{ headers: { 'Last-Event-ID': String(e1.seq) } }, { query: `?cursor=${e1.seq}` }]) {
      const ctl = new AbortController();
      const out = collect((await open({ ...init, signal: ctl.signal })).body!);
      await vi.advanceTimersByTimeAsync(100);
      expect(ids(out.text)).toEqual([e2.seq]);
      ctl.abort();
    }
  });
});

describe('deferred minor #10: late-committed events', () => {
  const ev = (seq: number) => ({ id: `evt_${seq}`, seq, type: 'PRODUCT_VIEWED', customerId: 'guest', sessionId: 's', metadata: { seq }, timestamp: new Date().toISOString() }) as CommerceEvent;

  /** A fake events table where a lower seq can appear after a higher one (commit order ≠ seq order). */
  function fakeTable(initial: number[]) {
    const rows = new Map<number, CommerceEvent>(initial.map((s) => [s, ev(s)]));
    vi.spyOn(repo, 'getEventsAfter').mockImplementation(async (cursor: number, limit: number) =>
      [...rows.values()].filter((e) => e.seq! > cursor).sort((a, b) => a.seq! - b.seq!).slice(0, limit),
    );
    return { commit: (seq: number) => rows.set(seq, ev(seq)) };
  }

  it('still pushes an event whose seq was skipped because it committed late', async () => {
    const table = fakeTable([11]);
    const out = collect(streamEvents({ cursor: 9, signal: new AbortController().signal, pollMs: 1000 }));
    await vi.advanceTimersByTimeAsync(100);
    expect(payloads(out.text).map((e) => e.seq)).toEqual([11]);
    // Until 10 shows up, a reconnect must resume before it.
    expect(lastId(out.text)).toBe(9);
    table.commit(10);
    await vi.advanceTimersByTimeAsync(1000);
    expect(payloads(out.text).map((e) => e.seq).sort()).toEqual([10, 11]);
    expect(lastId(out.text)).toBe(11);
  });

  it('gives up on a seq that never commits (a rolled-back insert) and moves the cursor on', async () => {
    fakeTable([11, 12]);
    const out = collect(streamEvents({ cursor: 9, signal: new AbortController().signal, pollMs: 1000, lifeMs: 60_000 }));
    await vi.advanceTimersByTimeAsync(100);
    expect(lastId(out.text)).toBe(9);
    await vi.advanceTimersByTimeAsync(GAP_WAIT_MS + 1000);
    expect(lastId(out.text)).toBe(12);
    expect(payloads(out.text).map((e) => e.seq)).toEqual([11, 12]);
  });

  it('does not push simulated shoppers (deferred minor #5)', async () => {
    const rows = [{ ...ev(1), metadata: { simulated: true } }, ev(2)];
    vi.spyOn(repo, 'getEventsAfter').mockImplementation(async (cursor: number) => rows.filter((e) => e.seq! > cursor));
    const out = collect(streamEvents({ cursor: 0, signal: new AbortController().signal }));
    await vi.advanceTimersByTimeAsync(100);
    expect(payloads(out.text).map((e) => e.seq)).toEqual([2]);
  });
});
