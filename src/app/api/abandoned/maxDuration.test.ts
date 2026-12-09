import { describe, expect, it } from 'vitest';
import * as cronSweep from '@/app/api/cron/abandoned/route';
import * as buttonSweep from '@/app/api/abandoned/sweep/route';

// A batch of up to 20 payment-link calls can outlast the platform's default function timeout.
describe('abandoned-checkout sweep routes', () => {
  it.each([
    ['cron', cronSweep],
    ['button', buttonSweep],
  ])('%s route sets maxDuration to 60 s', (_name, mod) => {
    expect((mod as { maxDuration?: number }).maxDuration).toBe(60);
  });
});
