import 'server-only';
import { RazorpayService } from '@/lib/razorpay';
import { isDemoEnabled } from '@/server/env';
import { HttpError } from '@/server/http';

export { isDemoEnabled };

export function assertDemoEnabled(): void {
  if (!isDemoEnabled()) {
    throw new HttpError(403, 'DEMO_DISABLED', 'Demo tools are disabled on this deployment');
  }
}

/**
 * Guard for every tool that fabricates payments or rewrites data (payment simulator, demo
 * scenarios, demo reset): demo must be enabled AND no live Razorpay keys may be configured,
 * so real Razorpay objects and real orders are never touched by demo tooling.
 */
export function assertSimulatorAvailable(): void {
  assertDemoEnabled();
  if (RazorpayService.getMode() === 'live') {
    throw new HttpError(403, 'SIMULATOR_DISABLED', 'Demo tools are disabled when live Razorpay keys are configured');
  }
}
