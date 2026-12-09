import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLiveStatusGate, RECONNECT_GRACE_MS, type LiveStatus } from './liveStatus';

let seen: LiveStatus[];
beforeEach(() => {
  vi.useFakeTimers();
  seen = [];
});
afterEach(() => vi.useRealTimers());

const gate = () => createLiveStatusGate((s) => seen.push(s));

describe('createLiveStatusGate', () => {
  it('keeps "live" through the planned 50 s stream recycle (reopens within the grace)', () => {
    const g = gate();
    g.opened();
    g.dropped();
    vi.advanceTimersByTime(3_000); // EventSource retry: 3000
    g.opened();
    vi.advanceTimersByTime(RECONNECT_GRACE_MS * 2);
    expect(seen).not.toContain('reconnecting');
  });

  it('shows "reconnecting" once the stream stays down past the grace', () => {
    const g = gate();
    g.opened();
    g.dropped();
    vi.advanceTimersByTime(RECONNECT_GRACE_MS - 1);
    expect(seen).toEqual(['live']);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(['live', 'reconnecting']);
  });

  it('repeated errors during one outage do not restart the grace', () => {
    const g = gate();
    g.opened();
    g.dropped();
    vi.advanceTimersByTime(RECONNECT_GRACE_MS - 1_000);
    g.dropped();
    vi.advanceTimersByTime(1_000);
    expect(seen).toEqual(['live', 'reconnecting']);
  });

  it('closing cancels a pending "reconnecting"', () => {
    const g = gate();
    g.opened();
    g.dropped();
    g.closed();
    vi.advanceTimersByTime(RECONNECT_GRACE_MS * 2);
    expect(seen).toEqual(['live', 'off']);
  });

  it('grace outlasts the server retry hint', () => {
    expect(RECONNECT_GRACE_MS).toBeGreaterThan(3_000);
  });
});
