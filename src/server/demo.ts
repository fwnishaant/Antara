import 'server-only';
import { HttpError } from '@/server/http';

/** Demo tooling is on unless DEMO_MODE is explicitly "false" (zero-config demos must work). */
export function isDemoEnabled(): boolean {
  return process.env.DEMO_MODE !== 'false';
}

export function assertDemoEnabled(): void {
  if (!isDemoEnabled()) {
    throw new HttpError(403, 'DEMO_DISABLED', 'Demo tools are disabled on this deployment');
  }
}
