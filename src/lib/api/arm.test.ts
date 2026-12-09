import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { knownArm, lookUpArm, recordExposure } from './arm';

/* Deferred minor #9: the AI bubble waits for the arm, which lookUpArm finds without recording an exposure. */

let store: Map<string, string>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  store = new Map();
  fetchMock = vi.fn();
  vi.stubGlobal('window', {
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    },
    dispatchEvent: vi.fn(),
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const answer = (arm: string) => ({ ok: true, json: async () => ({ data: { arm, experimentId: 'exp_x' } }) });

describe('lookUpArm', () => {
  it('asks the arm endpoint when the arm is unknown, and remembers it', async () => {
    fetchMock.mockResolvedValue(answer('holdout'));
    expect(await lookUpArm('sess_lookup_1')).toBe('holdout');
    expect(fetchMock).toHaveBeenCalledWith('/api/experiment/arm', expect.objectContaining({ method: 'POST' }));
    expect(knownArm()).toBe('holdout');
  });

  it('does not ask again once the arm is known', async () => {
    fetchMock.mockResolvedValue(answer('treatment'));
    await lookUpArm('sess_lookup_2');
    await lookUpArm('sess_lookup_2');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('leaves the exposure to be recorded: a looked-up arm does not suppress recordExposure', async () => {
    fetchMock.mockResolvedValue(answer('treatment'));
    await lookUpArm('sess_lookup_3');
    await recordExposure('sess_lookup_3');
    expect(fetchMock).toHaveBeenLastCalledWith('/api/experiment/exposure', expect.anything());
  });

  it('returns null when the lookup fails', async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) });
    expect(await lookUpArm('sess_lookup_4')).toBeNull();
    fetchMock.mockRejectedValue(new Error('offline'));
    expect(await lookUpArm('sess_lookup_5')).toBeNull();
  });
});
