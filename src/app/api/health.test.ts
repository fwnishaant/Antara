import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '@/server/repo';
import { GET } from '@/app/api/health/route';

const get = () => GET(new Request('http://localhost/api/health', { headers: { 'x-forwarded-for': '10.9.0.1' } }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-09T10:00:00.000Z'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('GET /api/health (Phase 3 minor #8)', () => {
  it('health is cached for 10 s', async () => {
    const spy = vi.spyOn(repo, 'getAnalytics');
    expect((await get()).status).toBe(200);
    vi.setSystemTime(new Date('2026-12-09T10:00:09.000Z'));
    expect((await get()).status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-12-09T10:00:11.000Z'));
    await get();
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
