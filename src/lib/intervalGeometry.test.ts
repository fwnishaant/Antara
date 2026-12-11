import { describe, expect, it } from 'vitest';
import { intervalGeometry } from './intervalGeometry';

const inRange = (g: ReturnType<typeof intervalGeometry>) =>
  [g.zero, g.left, g.width, g.dot, g.left + g.width].every((v) => Number.isFinite(v) && v >= 0 && v <= 100);

describe('intervalGeometry', () => {
  it('places an interval that clears zero to the right of the zero line', () => {
    const g = intervalGeometry({ lo: 0.4, hi: 3.8, est: 2.1 });
    expect(g.clearsZero).toBe(true);
    expect(g.left).toBeGreaterThan(g.zero);
    expect(g.dot).toBeGreaterThanOrEqual(g.left);
    expect(g.dot).toBeLessThanOrEqual(g.left + g.width);
    expect(inRange(g)).toBe(true);
  });

  it('straddles the zero line when the interval includes zero', () => {
    const g = intervalGeometry({ lo: -61, hi: 229, est: 84 });
    expect(g.clearsZero).toBe(false);
    expect(g.zero).toBeGreaterThan(g.left);
    expect(g.zero).toBeLessThan(g.left + g.width);
    expect(inRange(g)).toBe(true);
  });

  it('places a fully negative interval left of zero', () => {
    const g = intervalGeometry({ lo: -5, hi: -1, est: -3 });
    expect(g.clearsZero).toBe(true);
    expect(g.left + g.width).toBeLessThan(g.zero);
    expect(inRange(g)).toBe(true);
  });

  it('returns finite numbers for an empty experiment', () => {
    const g = intervalGeometry({ lo: 0, hi: 0, est: 0 });
    expect(inRange(g)).toBe(true);
    expect(g.clearsZero).toBe(false);
  });
});
