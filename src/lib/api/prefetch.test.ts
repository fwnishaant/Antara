import { describe, expect, it } from 'vitest';
import { prefetchPaths } from './prefetch';

describe('prefetchPaths', () => {
  it('lists the API reads a dashboard page makes first', () => {
    expect(prefetchPaths('/dashboard')).toEqual(['/api/analytics/overview', '/api/agents/activity', '/api/opportunities']);
    expect(prefetchPaths('/dashboard/agents')).toEqual(['/api/agents', '/api/settings']);
    expect(prefetchPaths('/dashboard/experiment')).toEqual(['/api/experiment?includeSimulated=false']);
  });

  it('returns nothing for pages it does not know', () => {
    expect(prefetchPaths('/shop')).toEqual([]);
    expect(prefetchPaths('/dashboard/unknown')).toEqual([]);
  });
});
