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
 * scenarios, demo reset): demo must be enabled AND no real-money (rzp_live_) keys may be
 * configured. Razorpay TEST keys are fine: simulated orders are tagged `simulated` and the
 * simulator refuses to touch any order it did not create.
 */
export function assertSimulatorAvailable(): void {
  assertDemoEnabled();
  if (RazorpayService.isRealMoney()) {
    throw new HttpError(403, 'SIMULATOR_DISABLED', 'Demo tools are disabled when real-money Razorpay keys are configured');
  }
}
